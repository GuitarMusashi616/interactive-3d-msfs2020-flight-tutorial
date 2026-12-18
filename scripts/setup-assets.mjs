#!/usr/bin/env node
/**
 * Builds `assets-local/<aircraft>/` from a local flight simulator install, for every supported
 * aircraft that is installed: the Asobo / Working Title CJ4, the iniBuilds A320neo V2 and the FlyByWire
 * A380X (a Community add-on).
 *
 * What it does, per aircraft:
 *   1. Reads the interior (cockpit) and exterior glTF models out of the game folder. Packages are
 *      layered like the sim does it: the A320neo V2 "enhanced" package overrides the base package.
 *   2. Drops what the trainer never shows: skinned meshes (ground crew, wires, rudder-pedal brushes)
 *      and, for the A320, the ~10 M-triangle passenger cabin behind the cockpit door.
 *   3. Un-optimizes the source glTF (optimized asset format: shared index ranges, D3D winding, int8
 *      normals, half-float UVs) and repacks every accessor that is still used into ONE compact .bin.
 *   4. Decodes every texture still referenced (BC1/BC3/BC5-signed/BC7 DDS) to WebP, resolving the source format's
 *      texture.cfg fallback folders.
 *   5. Writes meta.json (pilot eye from cameras.cfg, texture report), node-names.txt and anim-names.txt.
 *
 * The game folder is treated as strictly read-only.
 *
 * Usage:
 *   npm run setup-assets -- [--aircraft cj4|a320|a380|all] [--source "/path/to/installation"] [--lod 0]
 *                           [--ext-lod N] [--max-size 1024] [--no-exterior]
 * Environment: SIMULATOR_ROOT can be used instead of --source.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { Texture2DDecoder } from 'texture2ddecoder.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');

// ---------------------------------------------------------------- args
const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const SIMULATOR_ROOT = arg('source', process.env.SIMULATOR_ROOT || '/mnt/d/Flight Simulator');
const MAX_SIZE = Number(arg('max-size', '1024'));
const WANT = arg('aircraft', 'all');
const PKG_ROOT = path.join(SIMULATOR_ROOT, 'Updates/Official/Steam');
/** Package roots searched for an aircraft's `dirs`: official packages, then Community add-ons. */
const PKG_ROOTS = [PKG_ROOT, path.join(SIMULATOR_ROOT, 'Updates/Community'), path.join(SIMULATOR_ROOT, 'Community')];
const lodArg = args.includes('--lod') ? String(arg('lod', '0')).padStart(2, '0') : null;
const extLodArg = args.includes('--ext-lod') ? String(arg('ext-lod', '0')).padStart(2, '0') : null;

/**
 * Aircraft profiles. `dirs` are package folders, most specific first (overlays win). Model and
 * texture lookups search them in order, case-insensitively.
 */
const AIRCRAFT = {
  cj4: {
    title: 'Cessna Citation CJ4',
    dirs: ['asobo-aircraft-cj4/SimObjects/Airplanes/Asobo_CJ4'],
    cockpit: { folder: 'model', file: (lod) => `CJ4_Cockpit_LOD${lod}.gltf`, lod: '00' },
    exterior: { folder: 'model', file: (lod) => `CJ4_LOD${lod}.gltf`, lod: '00' },
    textureFolders: ['TEXTURE'],
  },
  a320: {
    title: 'Airbus A320neo V2 (iniBuilds)',
    dirs: [
      'microsoft-aircraft-a320neo-enhanced/SimObjects/Airplanes/microsoft-aircraft-a320neo',
      'microsoft-aircraft-a320neo/SimObjects/Airplanes/microsoft-aircraft-a320neo',
    ],
    cockpit: { folder: 'model.Interior', file: (lod) => `A320NEO_INT_LOD${lod}.gltf`, lod: '00' },
    // The exterior is mostly seen from far away (or as wings from the cockpit): LOD02 is plenty.
    // Its wing skin is skinned to wing-flex bones: keep those meshes, baked static (see convertModel).
    exterior: { folder: 'model', file: (lod) => `A320NEO_EXT_LOD${lod}.gltf`, lod: '02', keepSkins: /^(Wing_SKINNED|Wing_Guts_SKINNED|Wing_Bumps_Outer|Wing_Hook_SKINED)_/ },
    textureFolders: ['texture.interior', 'texture', 'texture.exterior'],
    /** Keep only interior meshes forward of this glTF Z (metres): the cockpit, not the 180-seat cabin. */
    keepForwardOfZ: 10.6,
  },
  a380: {
    title: 'Airbus A380X (FlyByWire)',
    dirs: ['flybywire-aircraft-a380-842/SimObjects/AirPlanes/FlyByWire_A380_842'],
    // One full-detail cockpit file (no LOD suffix) and one exterior file.
    cockpit: { folder: 'model', file: (lod) => (lod === '00' ? 'a380_cockpit.gltf' : `a380_cockpit_LOD${lod}.gltf`), lod: '00' },
    exterior: { folder: 'model', file: () => 'a380_exterior.gltf', lod: '00', keepSkins: /^(MAIN FUSELAGE|Cube\.(04[78]|099|10[014]|11[689]|3[67]\d)|BezierCurve\.16[34]|Cylinder\.\d+|SPOILER_MESH3\.2_LH(\.001)?|LIGHT_ASOBO_LandingLeft\.001)$/ },
    textureFolders: ['texture'],
    /** The upper-deck cockpit ends at its back wall (z ≈ 30.3 m); the crew rest and cabin are behind it. */
    keepForwardOfZ: 30.0,
    /** The sidesticks are skinned meshes whose vertices are already in aircraft space. */
    keepSkins: /^(x0_YOKE_(LEFT|RIGHT)|YOKE_(LEFT|RIGHT)_LEATHER|Plane\.08[3-6]|Plane\.102)$/,
    /**
     * Both models are ~3 M triangles: keep them small enough to download (and under the 100 MB per
     * file limit of git hosts) by dropping tangents (three.js derives them in the shader) and the
     * unused second UV set, and storing normals as 8-bit (KHR_mesh_quantization).
     */
    lean: true,
  },
};

const ids = WANT === 'all' ? Object.keys(AIRCRAFT) : WANT.split(',');
for (const id of ids) if (!AIRCRAFT[id]) {
  console.error(`Unknown aircraft "${id}" (known: ${Object.keys(AIRCRAFT).join(', ')}).`);
  process.exit(1);
}

// ---------------------------------------------------------------- DDS decoding
const FOURCC = (s) => s.charCodeAt(0) | (s.charCodeAt(1) << 8) | (s.charCodeAt(2) << 16) | (s.charCodeAt(3) << 24);

function parseDds(buf) {
  if (buf.readUInt32LE(0) !== 0x20534444) throw new Error('not a DDS file');
  const height = buf.readUInt32LE(12);
  const width = buf.readUInt32LE(16);
  const mips = Math.max(1, buf.readUInt32LE(28));
  const fourcc = buf.readUInt32LE(84);
  let offset = 128;
  let format;
  if (fourcc === FOURCC('DX10')) {
    const dxgi = buf.readUInt32LE(128);
    offset = 148;
    format = { 71: 'BC1', 72: 'BC1', 77: 'BC3', 78: 'BC3', 80: 'BC4', 83: 'BC5', 84: 'BC5S', 98: 'BC7', 99: 'BC7' }[dxgi] || `DXGI_${dxgi}`;
  } else {
    format = { [FOURCC('DXT1')]: 'BC1', [FOURCC('DXT5')]: 'BC3', [FOURCC('ATI1')]: 'BC4', [FOURCC('BC4U')]: 'BC4',
      [FOURCC('ATI2')]: 'BC5', [FOURCC('BC5U')]: 'BC5', [FOURCC('BC5S')]: 'BC5S' }[fourcc] ||
      buf.toString('latin1', 84, 88);
  }
  return { width, height, mips, format, offset };
}

const blockBytes = (fmt) => (fmt === 'BC1' || fmt === 'BC4' ? 8 : 16);

/** Pick the largest mip level whose size is ≤ MAX_SIZE and return its compressed bytes. */
function selectMip(buf, dds) {
  const bb = blockBytes(dds.format);
  let off = dds.offset;
  let w = dds.width;
  let h = dds.height;
  for (let level = 0; level < dds.mips; level++) {
    const size = Math.max(1, Math.ceil(w / 4)) * Math.max(1, Math.ceil(h / 4)) * bb;
    if ((w <= MAX_SIZE && h <= MAX_SIZE) || level === dds.mips - 1) {
      return { data: new Uint8Array(buf.buffer, buf.byteOffset + off, size), w, h };
    }
    off += size;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
  throw new Error('no mip');
}

/** Signed BC5 (BC5_SNORM) → tangent-space normal map RGBA, with green flipped (DirectX → OpenGL/glTF). */
function decodeBc5Signed(data, w, h) {
  const out = new Uint8Array(w * h * 4);
  const bw = Math.ceil(w / 4);
  const bh = Math.ceil(h / 4);
  const ch = new Float32Array(16 * 2);
  const pal = new Float32Array(8);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const base = (by * bw + bx) * 16;
      for (let c = 0; c < 2; c++) {
        const o = base + c * 8;
        const r0 = (data[o] << 24) >> 24; // signed int8
        const r1 = (data[o + 1] << 24) >> 24;
        const a = Math.max(-127, r0) / 127;
        const b = Math.max(-127, r1) / 127;
        pal[0] = a;
        pal[1] = b;
        if (r0 > r1) for (let i = 1; i < 7; i++) pal[i + 1] = ((7 - i) * a + i * b) / 7;
        else {
          for (let i = 1; i < 5; i++) pal[i + 1] = ((5 - i) * a + i * b) / 5;
          pal[6] = -1;
          pal[7] = 1;
        }
        // 48 bits of 3-bit indices
        let bits = 0n;
        for (let i = 0; i < 6; i++) bits |= BigInt(data[o + 2 + i]) << BigInt(8 * i);
        for (let p = 0; p < 16; p++) ch[p * 2 + c] = pal[Number((bits >> BigInt(3 * p)) & 7n)];
      }
      for (let p = 0; p < 16; p++) {
        const x = bx * 4 + (p & 3);
        const y = by * 4 + (p >> 2);
        if (x >= w || y >= h) continue;
        const nx = ch[p * 2];
        const ny = -ch[p * 2 + 1];
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
        const i = (y * w + x) * 4;
        out[i] = Math.round((nx * 0.5 + 0.5) * 255);
        out[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        out[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        out[i + 3] = 255;
      }
    }
  }
  return out;
}

const bgraToRgba = (px) => {
  for (let i = 0; i < px.length; i += 4) {
    const b = px[i];
    px[i] = px[i + 2];
    px[i + 2] = b;
  }
  return px;
};

async function decodeDds(file) {
  const buf = fs.readFileSync(file);
  const dds = parseDds(buf);
  const { data, w, h } = selectMip(buf, dds);
  const wasm = { BC1: 'decodeBc1', BC3: 'decodeBc3', BC4: 'decodeBc4', BC5: 'decodeBc5', BC7: 'decodeBc7' }[dds.format];
  let rgba;
  if (dds.format === 'BC5S') rgba = decodeBc5Signed(data, w, h);
  else if (!wasm) throw new Error(`unsupported DDS format ${dds.format}`);
  else {
    // Decode in strips of block rows: a texture without mipmaps (e.g. 4096² with a single level)
    // would need more memory than the decoder's WebAssembly heap has in one go.
    rgba = new Uint8Array(w * h * 4);
    const rowBytes = Math.max(1, Math.ceil(w / 4)) * blockBytes(dds.format);
    const stripRows = Math.max(4, Math.floor(1048576 / Math.max(1, w)) & ~3);
    for (let y = 0; y < h; y += stripRows) {
      const sh = Math.min(stripRows, h - y);
      const part = data.subarray((y / 4) * rowBytes, (y / 4) * rowBytes + Math.ceil(sh / 4) * rowBytes);
      const px = bgraToRgba(await Texture2DDecoder[wasm](part, w, Math.ceil(sh / 4) * 4));
      rgba.set(px.subarray(0, w * sh * 4), y * w * 4);
    }
  }
  return { rgba: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), w, h, dds };
}

// ---------------------------------------------------------------- glTF helpers
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const CS = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const half = (h) => {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const f = h & 0x3ff;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * 2 ** (e - 15) * (1 + f / 1024);
};

/** Column-major 4×4 helpers for node world transforms. */
const mul4 = (a, b) => {
  const o = new Array(16).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k];
  return o;
};
const trs = (n) => {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale || [1, 1, 1];
  const [tx, ty, tz] = n.translation || [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
};

function worldMatrices(gltf) {
  const world = new Array(gltf.nodes.length);
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const walk = (i, p) => {
    world[i] = mul4(p, trs(gltf.nodes[i]));
    for (const c of gltf.nodes[i].children || []) walk(c, world[i]);
  };
  for (const r of gltf.scenes[gltf.scene ?? 0].nodes) walk(r, I);
  return world;
}

// ---------------------------------------------------------------- per-aircraft conversion
for (const id of ids) {
  const ac = AIRCRAFT[id];
  const dirs = ac.dirs.flatMap((d) => PKG_ROOTS.map((r) => path.join(r, d))).filter((d) => fs.existsSync(d));
  if (!dirs.length) {
    console.warn(`\n${ac.title}: not installed (looked for ${ac.dirs[ac.dirs.length - 1]}), skipped.`);
    continue;
  }
  console.log(`\n=== ${ac.title} ===`);
  const OUT = path.join(REPO, 'assets-local', id);
  const OUT_TEX = path.join(OUT, 'textures');
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT_TEX, { recursive: true });

  /** First existing <dir>/<rel> across the package overlays (case-insensitive file name). */
  const findFile = (folder, name) => {
    for (const d of dirs) {
      const dir = path.join(d, folder);
      if (!fs.existsSync(dir)) continue;
      const hit = fs.readdirSync(dir).find((f) => f.toUpperCase() === name.toUpperCase());
      if (hit) return path.join(dir, hit);
    }
    return null;
  };

  // Texture search path: the aircraft's texture folders (every overlay), then texture.cfg fallbacks,
  // then the whole fs-base/texture tree.
  const texDirs = [];
  for (const folder of ac.textureFolders) for (const d of dirs) texDirs.push(path.join(d, folder));
  for (const folder of ac.textureFolders) {
    for (const d of dirs) {
      try {
        const cfg = fs.readFileSync(path.join(d, folder, 'texture.cfg'), 'utf8');
        for (const m of cfg.matchAll(/fallback\.\d+\s*=\s*(.+)/gi)) {
          // `..\..\..\..\texture\Glass` climbs out of the package: the sim's VFS finds it in fs-base.
          // `..\texture.exterior` is a sibling folder of the aircraft.
          const parts = m[1].trim().split(/[\\/]/).filter(Boolean);
          const ups = parts.findIndex((p) => p !== '..');
          if (ups >= 3) texDirs.push(path.join(PKG_ROOT, 'fs-base', ...parts.slice(ups)));
          else for (const dd of dirs) texDirs.push(path.join(dd, parts[parts.length - 1]));
        }
      } catch {
        /* no texture.cfg */
      }
    }
  }
  texDirs.push(path.join(PKG_ROOT, 'fs-base/texture'));
  const texIndex = new Map();
  for (const dir of texDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      const k = f.toUpperCase();
      if (!texIndex.has(k)) texIndex.set(k, path.join(dir, f));
    }
  }
  const writtenTextures = new Map();

  /**
   * Converts one aircraft model into `<name>.gltf` + `<name>.bin` in assets-local/<id>/, decoding its
   * textures into textures/.
   */
  async function convertModel(srcGltf, name, { keepForwardOfZ, keepSkins = null, lean = false } = {}) {
    const gltf = JSON.parse(fs.readFileSync(srcGltf, 'utf8'));
    const binName = gltf.buffers[0].uri;
    const binPath = findFile(path.basename(path.dirname(srcGltf)), binName) ?? path.join(path.dirname(srcGltf), binName);
    const bin = fs.readFileSync(binPath);

    // 1. Drop skinned meshes (ground crew, wires, rudder brushes) and morph targets.
    // `keepSkins` models (the A320, whose wing skin is skinned to wing-flex bones) keep the skinned
    // meshes named by the `keepSkins` pattern, whose raw vertices are already in aircraft space,
    // baked as static meshes at the model root. Standard glTF skinning of this rig (bone world x
    // inverse bind) does not reproduce the sim's placement, so the other skinned parts (ailerons,
    // outboard flaps and slats, whose vertices are in an unknown local frame) are dropped.
    let skinned = 0;
    let baked = 0;
    const rootNodes = gltf.scenes[gltf.scene ?? 0].nodes;
    for (const [i, n] of gltf.nodes.entries()) {
      if (n.skin === undefined) continue;
      delete n.skin;
      if (keepSkins && n.mesh !== undefined && keepSkins.test(n.name)) {
        for (const p of gltf.nodes) if (p.children) p.children = p.children.filter((c) => c !== i);
        if (!rootNodes.includes(i)) rootNodes.push(i);
        for (const k of ['translation', 'rotation', 'scale', 'matrix']) delete n[k];
        for (const prim of gltf.meshes[n.mesh].primitives) {
          delete prim.attributes.JOINTS_0;
          delete prim.attributes.WEIGHTS_0;
        }
        baked++;
      } else {
        delete n.mesh;
        skinned++;
      }
    }
    delete gltf.skins;
    if (baked) console.log(`${name}: baked ${baked} skinned meshes as static (aircraft-space vertices).`);
    for (const m of gltf.meshes) for (const p of m.primitives) delete p.targets;

    // 2. Optional spatial prune: meshes whose centre is behind the cockpit (cabin) lose their mesh.
    let prunedTris = 0;
    let keptTris = 0;
    if (keepForwardOfZ !== undefined) {
      const world = worldMatrices(gltf);
      gltf.nodes.forEach((n, i) => {
        if (n.mesh === undefined) return;
        const tris = gltf.meshes[n.mesh].primitives.reduce((t, p) => t + (p.extras?.ASOBO_primitive?.PrimitiveCount ?? 0), 0);
        const acc = gltf.accessors[gltf.meshes[n.mesh].primitives[0].attributes.POSITION];
        const m = world[i];
        if (!m || !acc?.min) return;
        const c = [0, 1, 2].map((k) => (acc.min[k] + acc.max[k]) / 2);
        const wz = m[2] * c[0] + m[6] * c[1] + m[10] * c[2] + m[14];
        if (wz < keepForwardOfZ) {
          delete n.mesh;
          prunedTris += tris;
        } else keptTris += tris;
      });
      console.log(`${name}: kept ${(keptTris / 1e6).toFixed(2)} M triangles forward of z=${keepForwardOfZ} m, dropped ${(prunedTris / 1e6).toFixed(2)} M (cabin).`);
    }
    if (skinned) console.log(`${name}: dropped ${skinned} skinned meshes.`);

    // 3. Re-base index ranges / de-quantize attributes into in-memory typed arrays.
    /** accessor index → replacement { array, componentType, type, count } */
    const replaced = new Map();
    const newAccessor = (array, componentType, type, count) => {
      gltf.accessors.push({ componentType, count, type });
      const idx = gltf.accessors.length - 1;
      replaced.set(idx, { array });
      return idx;
    };
    const converted = new Map();
    const convert = (ai, kind) => {
      const key = `${ai}:${kind}`;
      if (converted.has(key)) return converted.get(key);
      const acc = gltf.accessors[ai];
      if (acc.componentType === 5126) return ai; // already float
      const bv = gltf.bufferViews[acc.bufferView];
      const nc = NC[acc.type];
      const cs = CS[acc.componentType];
      const stride = bv.byteStride || nc * cs;
      const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
      const outNc = kind === 'normal' ? 3 : nc;
      const out = new Float32Array(acc.count * outNc);
      // Lean normals: 8-bit, padded to 4 bytes per vertex (glTF attribute alignment).
      const q = lean && kind === 'normal' ? new Int8Array(acc.count * 4) : null;
      const v = new Array(nc);
      for (let i = 0; i < acc.count; i++) {
        const o = base + i * stride;
        for (let c = 0; c < nc; c++) {
          const p = o + c * cs;
          if (kind === 'half') v[c] = half(bin.readUInt16LE(p));
          else v[c] = (cs === 1 ? bin.readInt8(p) : bin.readInt16LE(p)) / (cs === 1 ? 127 : 32767);
        }
        if (kind === 'normal' || kind === 'tangent') {
          const len = Math.hypot(v[0], v[1], v[2]) || 1;
          v[0] /= len; v[1] /= len; v[2] /= len;
          if (kind === 'tangent') v[3] = v[3] < 0 ? -1 : 1;
        }
        if (q) for (let c = 0; c < 3; c++) q[i * 4 + c] = Math.round(v[c] * 127);
        else for (let c = 0; c < outNc; c++) out[i * outNc + c] = v[c];
      }
      if (q) {
        gltf.accessors.push({ componentType: 5120, normalized: true, count: acc.count, type: 'VEC3' });
        const qi = gltf.accessors.length - 1;
        replaced.set(qi, { array: q, stride: 4 });
        converted.set(key, qi);
        return qi;
      }
      const idx = newAccessor(out, 5126, outNc === 3 ? 'VEC3' : acc.type, acc.count);
      converted.set(key, idx);
      return idx;
    };
    // Optimized meshes share one big index accessor; each primitive draws `PrimitiveCount` triangles
    // from `StartIndex`, offset by `BaseVertexIndex` (extras.ASOBO_primitive).
    const rebaseIndices = (prim) => {
      const info = prim.extras?.ASOBO_primitive;
      if (!info || prim.indices === undefined) return;
      const acc = gltf.accessors[prim.indices];
      const bv = gltf.bufferViews[acc.bufferView];
      const cs = CS[acc.componentType];
      const start = info.StartIndex || 0;
      const count = (info.PrimitiveCount ?? acc.count / 3) * 3;
      const baseVertex = info.BaseVertexIndex || 0;
      const base = (bv.byteOffset || 0) + (acc.byteOffset || 0) + start * cs;
      const out = new Uint32Array(count);
      for (let i = 0; i < count; i++) {
        const p = base + i * cs;
        out[i] = (cs === 2 ? bin.readUInt16LE(p) : cs === 1 ? bin.readUInt8(p) : bin.readUInt32LE(p)) + baseVertex;
      }
    // Source triangles are wound clockwise (D3D); glTF/three.js expect counter-clockwise front faces.
      for (let i = 0; i + 2 < count; i += 3) {
        const t = out[i + 1];
        out[i + 1] = out[i + 2];
        out[i + 2] = t;
      }
      prim.indices = newAccessor(out, 5125, 'SCALAR', count);
    };
    const usedMeshes = new Set(gltf.nodes.filter((n) => n.mesh !== undefined).map((n) => n.mesh));
    for (const mi of usedMeshes) {
      for (const prim of gltf.meshes[mi].primitives) {
        rebaseIndices(prim);
        const at = prim.attributes;
        for (const nm of Object.keys(at)) {
          if (nm.startsWith('COLOR_')) delete at[nm];
          else if (lean && (nm === 'TANGENT' || (nm.startsWith('TEXCOORD_') && nm !== 'TEXCOORD_0'))) delete at[nm];
          else if (nm === 'NORMAL') at[nm] = convert(at[nm], 'normal');
          else if (nm === 'TANGENT') at[nm] = convert(at[nm], 'tangent');
          else if (nm.startsWith('TEXCOORD_')) at[nm] = convert(at[nm], 'half');
        }
        delete prim.extras;
      }
    }

    // 4. Repack: keep only meshes used by nodes and the accessors they / the animations reference,
    // each tightly packed into one new buffer.
    const meshRemap = new Map();
    const meshes = [];
    for (const mi of [...usedMeshes].sort((a, b) => a - b)) {
      meshRemap.set(mi, meshes.length);
      meshes.push(gltf.meshes[mi]);
    }
    for (const n of gltf.nodes) if (n.mesh !== undefined) n.mesh = meshRemap.get(n.mesh);
    gltf.meshes = meshes;

    const accRemap = new Map();
    const accessors = [];
    const bufferViews = [];
    // Several .bin files of at most SPLIT bytes each (git hosts refuse files over 100 MB).
    const SPLIT = 64 * 1024 * 1024;
    const bins = [{ chunks: [], len: 0 }];
    let chunks = bins[0].chunks;
    let byteLen = 0;
    const take = (ai, target) => {
      if (accRemap.has(ai)) return accRemap.get(ai);
      const acc = gltf.accessors[ai];
      let bytes;
      const rep = replaced.get(ai);
      if (rep) bytes = Buffer.from(rep.array.buffer, rep.array.byteOffset, rep.array.byteLength);
      else {
        const bv = gltf.bufferViews[acc.bufferView];
        const elem = NC[acc.type] * CS[acc.componentType];
        const stride = bv.byteStride || elem;
        const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
        if (stride === elem) bytes = bin.subarray(base, base + elem * acc.count);
        else {
          bytes = Buffer.alloc(elem * acc.count);
          for (let i = 0; i < acc.count; i++) bin.copy(bytes, i * elem, base + i * stride, base + i * stride + elem);
        }
      }
      if (byteLen > 0 && byteLen + bytes.length > SPLIT) {
        bins[bins.length - 1].len = byteLen;
        bins.push({ chunks: [], len: 0 });
        chunks = bins[bins.length - 1].chunks;
        byteLen = 0;
      }
      const pad = (4 - (byteLen % 4)) % 4;
      if (pad) {
        chunks.push(Buffer.alloc(pad));
        byteLen += pad;
      }
      const stride = rep?.stride;
      bufferViews.push({ buffer: bins.length - 1, byteOffset: byteLen, byteLength: bytes.length, ...(stride ? { byteStride: stride } : {}), ...(target ? { target } : {}) });
      chunks.push(bytes);
      byteLen += bytes.length;
      const out = { ...acc, bufferView: bufferViews.length - 1 };
      delete out.byteOffset;
      delete out.name;
      delete out.sparse;
      accessors.push(out);
      accRemap.set(ai, accessors.length - 1);
      return accessors.length - 1;
    };
    for (const m of gltf.meshes)
      for (const p of m.primitives) {
        if (p.indices !== undefined) p.indices = take(p.indices, 34963);
        for (const k of Object.keys(p.attributes)) p.attributes[k] = take(p.attributes[k], 34962);
      }
    for (const a of gltf.animations || [])
      for (const s of a.samplers) {
        s.input = take(s.input);
        s.output = take(s.output);
      }
    gltf.accessors = accessors;
    gltf.bufferViews = bufferViews;
    bins[bins.length - 1].len = byteLen;
    gltf.buffers = bins.map((b, i) => ({ uri: i ? `${name}.${i}.bin` : `${name}.bin`, byteLength: b.len }));
    bins.forEach((b, i) => fs.writeFileSync(path.join(OUT, gltf.buffers[i].uri), Buffer.concat(b.chunks, b.len)));
    const total = bins.reduce((t, b) => t + b.len, 0);
    console.log(`${name}: repacked ${accessors.length} accessors into ${gltf.buffers.map((b) => b.uri).join(', ')} (${(total / 1e6).toFixed(1)} MB).`);
    if (lean) {
      gltf.extensionsUsed = [...new Set([...(gltf.extensionsUsed || []), 'KHR_mesh_quantization'])];
      gltf.extensionsRequired = [...new Set([...(gltf.extensionsRequired || []), 'KHR_mesh_quantization'])];
    }

    // 5. Images still used by a material that a kept mesh uses.
    const usedMaterials = new Set();
    for (const m of gltf.meshes) for (const p of m.primitives) if (p.material !== undefined) usedMaterials.add(p.material);
    const usedTextures = new Set();
    const collectTex = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      for (const [k, v] of Object.entries(obj)) {
        if (v && typeof v === 'object' && typeof v.index === 'number' && k.endsWith('Texture')) usedTextures.add(v.index);
        else collectTex(v);
      }
    };
    for (const mi of usedMaterials) collectTex(gltf.materials[mi]);
    for (const tex of gltf.textures || []) {
      const ext = tex.extensions?.MSFT_texture_dds;
      if (ext && tex.source === undefined) tex.source = ext.source;
      delete tex.extensions;
    }
    const usedImages = new Set([...usedTextures].map((t) => gltf.textures[t]?.source).filter((s) => s !== undefined));

    const report = [];
    const failedImages = new Set();
    let done = 0;
    for (const [i, img] of (gltf.images || []).entries()) {
      const base = img.uri.split(/[\\/]/).pop();
      const outName = base.replace(/\.(PNG|TIF|TGA|JPG)?\.?DDS$/i, '').toLowerCase() + '.webp';
      delete img.extras;
      img.uri = `textures/${outName}`;
      img.mimeType = 'image/webp';
      if (!usedImages.has(i)) continue;
      const src = texIndex.get(base.toUpperCase());
      const outPath = path.join(OUT_TEX, outName);
      ++done;
      if (writtenTextures.has(outName)) {
        const prev = writtenTextures.get(outName);
        report.push(prev);
        if (prev.status !== 'ok') failedImages.add(i);
        continue;
      }
      if (process.stdout.isTTY) process.stdout.write(`\r[${done}/${usedImages.size}] ${base.slice(0, 60).padEnd(60)}`);
      if (!src) {
        report.push({ image: base, status: 'missing' });
        writtenTextures.set(outName, report[report.length - 1]);
        failedImages.add(i);
        continue;
      }
      try {
        const { rgba, w, h, dds } = await decodeDds(src);
        const isNormal = /_NORM\./i.test(base);
        let img = sharp(rgba, { raw: { width: w, height: h, channels: 4 } });
        // A texture without a small enough mipmap is scaled down here.
        if (w > MAX_SIZE || h > MAX_SIZE) img = img.resize({ width: Math.min(w, MAX_SIZE), height: Math.min(h, MAX_SIZE), fit: 'fill' });
        await img
          .webp({ quality: isNormal ? 95 : 88, alphaQuality: 90 })
          .toFile(outPath);
        report.push({ image: base, status: 'ok', format: dds.format, size: `${dds.width}→${Math.min(w, MAX_SIZE)}`, from: path.relative(PKG_ROOT, src) });
      } catch (e) {
        report.push({ image: base, status: 'failed', error: String(e.message || e) });
        failedImages.add(i);
      }
      writtenTextures.set(outName, report[report.length - 1]);
    }
    if (process.stdout.isTTY) process.stdout.write('\n');

    // Textures whose image failed or was never written: drop references (flat material fallback).
    const badTextures = new Set(
      (gltf.textures || []).map((t, i) => (failedImages.has(t.source) || !usedImages.has(t.source) ? i : -1)).filter((i) => i >= 0),
    );
    const stripBadTex = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      for (const k of Object.keys(obj)) {
        const v = obj[k];
        if (v && typeof v === 'object' && typeof v.index === 'number' && k.endsWith('Texture') && badTextures.has(v.index)) delete obj[k];
        else stripBadTex(v);
      }
    };

    // Materials: strip ASOBO_* extensions but keep useful hints in extras.
    const materialHints = {};
    for (const mat of gltf.materials) {
      stripBadTex(mat);
      const ext = mat.extensions || {};
      const hints = {};
      if (ext.ASOBO_material_invisible || ext.ASOBO_material_environment_occluder) hints.invisible = true;
      if (ext.ASOBO_material_glass || ext.ASOBO_material_kitty_glass || ext.ASOBO_material_windshield) hints.glass = true;
      if (ext.ASOBO_material_blend_gbuffer) hints.decal = true;
      if (Object.keys(hints).length) {
        mat.extras = { ...(mat.extras || {}), hints };
        materialHints[mat.name] = hints;
      }
      delete mat.extensions;
    }
    for (const coll of ['meshes', 'nodes']) for (const o of gltf[coll] || []) delete o.extensions;
    delete gltf.asset.extensions;
    gltf.extensionsUsed = (gltf.extensionsUsed || []).filter((e) => e.startsWith('KHR_'));
    gltf.extensionsRequired = (gltf.extensionsRequired || []).filter((e) => e.startsWith('KHR_'));
    if (!gltf.extensionsUsed.length) delete gltf.extensionsUsed;
    if (!gltf.extensionsRequired.length) delete gltf.extensionsRequired;

    fs.writeFileSync(path.join(OUT, `${name}.gltf`), JSON.stringify(gltf));
    return { gltf, report, materialHints };
  }

  const cockpitLod = lodArg ?? ac.cockpit.lod;
  const srcCockpit = findFile(ac.cockpit.folder, ac.cockpit.file(cockpitLod));
  if (!srcCockpit) {
    console.error(`Missing ${ac.cockpit.folder}/${ac.cockpit.file(cockpitLod)}: skipped ${ac.title}.`);
    continue;
  }
  const cockpit = await convertModel(srcCockpit, 'cockpit', { keepForwardOfZ: ac.keepForwardOfZ, keepSkins: ac.keepSkins, lean: ac.lean });

  // Exterior (fuselage, wings, engines, gear, control surfaces): the simulator shows it around the interior
  // too (model.cfg withInterior_showExterior), so it shares the cockpit's coordinate frame.
  let exterior = null;
  let srcExterior = null;
  if (args.includes('--no-exterior')) console.log('Exterior skipped (--no-exterior).');
  else {
    const want = [extLodArg ?? lodArg ?? ac.exterior.lod, '00', '01', '02', '03'];
    for (const lod of want) {
      srcExterior = findFile(ac.exterior.folder, ac.exterior.file(lod));
      if (srcExterior && findFile(ac.exterior.folder, ac.exterior.file(lod).replace(/\.gltf$/i, '.bin'))) break;
      srcExterior = null;
    }
    if (!srcExterior) console.warn('Exterior model not found: skipped.');
    else exterior = await convertModel(srcExterior, 'exterior', { keepSkins: ac.exterior.keepSkins, lean: ac.lean });
  }

  // ---------------------------------------------------------------- camera / meta
  // cameras.cfg: eyepoint (feet, from datum: longitudinal, lateral, vertical) + Pilot camera
  // InitialXyz (metres: lateral, vertical, longitudinal) and InitialPbh (degrees).
  const camFile = dirs.map((d) => path.join(d, 'cameras.cfg')).find((f) => fs.existsSync(f));
  const cams = fs.readFileSync(camFile, 'utf8');
  const nums = (s) => s.split(',').map((v) => parseFloat(v));
  const eyeFt = nums(cams.match(/^\s*eyepoint\s*=\s*([^;\n]+)/im)[1]);
  const pilotBlock = cams.split(/\[CAMERADEFINITION\.\d+\]/i).find((b) => /Title\s*=\s*"Pilot"/i.test(b)) || '';
  const xyz = nums((pilotBlock.match(/InitialXyz\s*=\s*([^\n;]+)/i) || [, '0,0,0'])[1]);
  const pbh = nums((pilotBlock.match(/InitialPbh\s*=\s*([^\n;]+)/i) || [, '0,0,0'])[1]);
  const FT = 0.3048;
  // The source is left-handed (x = right); the exported glTF mirrors lateral so the captain's seat is +X.
  const eye = [-(eyeFt[1] * FT + xyz[0]), eyeFt[2] * FT + xyz[1], eyeFt[0] * FT + xyz[2]];
  const meta = {
    aircraft: id,
    title: ac.title,
    generatedAt: new Date().toISOString(),
    source: path.relative(SIMULATOR_ROOT, srcCockpit),
    exterior: exterior ? { source: path.relative(SIMULATOR_ROOT, srcExterior), textures: exterior.report } : null,
    lod: cockpitLod,
    maxTextureSize: MAX_SIZE,
    pilotCamera: { eye, pitchDeg: pbh[0], headingDeg: pbh[1] ?? 0, cameraCfg: { eyepointFt: eyeFt, initialXyz: xyz, initialPbh: pbh } },
    materialHints: { ...cockpit.materialHints, ...(exterior?.materialHints ?? {}) },
    textures: cockpit.report,
  };
  fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 2));

  // Node / animation name indexes for the control inspector and mapping work (names only).
  const names = (g) => g.nodes.map((n) => n.name).filter(Boolean).sort();
  fs.writeFileSync(path.join(OUT, 'node-names.txt'), names(cockpit.gltf).join('\n'));
  fs.writeFileSync(path.join(OUT, 'anim-names.txt'), (cockpit.gltf.animations || []).map((a) => a.name).sort().join('\n'));
  if (exterior) fs.writeFileSync(path.join(OUT, 'exterior-anim-names.txt'), (exterior.gltf.animations || []).map((a) => a.name).sort().join('\n'));

  for (const [label, m] of [['Cockpit', cockpit], ['Exterior', exterior]]) {
    if (!m) continue;
    const ok = m.report.filter((r) => r.status === 'ok').length;
    console.log(`${label} textures: ${ok}/${m.report.length} converted`);
    const bad = m.report.filter((r) => r.status !== 'ok');
    for (const r of bad.slice(0, 12)) console.log(`  ${r.status.toUpperCase()}: ${r.image}${r.error ? ' — ' + r.error : ''}`);
    if (bad.length > 12) console.log(`  … and ${bad.length - 12} more (see meta.json)`);
  }
  console.log(`Pilot eye (glTF metres): ${eye.map((v) => v.toFixed(3)).join(', ')}  pitch ${meta.pilotCamera.pitchDeg}°`);
  console.log(`Wrote ${path.relative(REPO, OUT)}/.`);
}
