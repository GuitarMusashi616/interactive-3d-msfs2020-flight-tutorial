#!/usr/bin/env node
/**
 * Builds `assets-local/` (git-ignored) from a local MSFS 2020 install.
 *
 * PERSONAL USE ONLY. The output is derived from Microsoft/Asobo game assets and must never be
 * committed or redistributed. `assets-local/` is listed in .gitignore.
 *
 * What it does:
 *   1. Copies the CJ4 interior model (CJ4_Cockpit_LODxx.gltf + .bin) and the exterior model
 *      (CJ4_LODxx.gltf + .bin, skip with --no-exterior) out of the game folder.
 *   2. Decodes every referenced DDS texture (BC1/BC3/BC5-signed/BC7) to WebP, resolving MSFS's
 *      texture fallback folders (fs-base/texture/*).
 *   3. Rewrites the glTF so three.js can load it: MSFT_texture_dds → plain `source`, strips the
 *      ASOBO_* extensions (keeping hints like glass/invisible in material `extras`).
 *   4. Writes `assets-local/cj4/meta.json` with the pilot eye position from cameras.cfg and a
 *      texture conversion report.
 *
 * The game folder is treated as strictly read-only.
 *
 * Usage:
 *   npm run setup-assets -- [--msfs "/mnt/d/MSFS 2020"] [--lod 0] [--max-size 1024] [--no-exterior]
 * Environment: MSFS_ROOT can be used instead of --msfs.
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
const MSFS_ROOT = arg('msfs', process.env.MSFS_ROOT || '/mnt/d/MSFS 2020');
const LOD = String(arg('lod', '0')).padStart(2, '0');
const MAX_SIZE = Number(arg('max-size', '1024'));
const PKG_ROOT = path.join(MSFS_ROOT, 'Updates/Official/Steam');
const AIRCRAFT = path.join(PKG_ROOT, 'asobo-aircraft-cj4/SimObjects/Airplanes/Asobo_CJ4');
const OUT = path.join(REPO, 'assets-local/cj4');
const OUT_TEX = path.join(OUT, 'textures');

// Make sure we never write next to game files, and that the output is ignored by git.
if (!fs.readFileSync(path.join(REPO, '.gitignore'), 'utf8').includes('assets-local/')) {
  console.error('Refusing to run: .gitignore must contain "assets-local/" first.');
  process.exit(1);
}
if (!fs.existsSync(AIRCRAFT)) {
  console.error(`CJ4 package not found at:\n  ${AIRCRAFT}\nPass --msfs "<MSFS root>" or set MSFS_ROOT.`);
  process.exit(1);
}

// Texture search path: the aircraft's own TEXTURE folder, then texture.cfg fallbacks (which point at
// fs-base/texture/<name> in the virtual file system).
const texDirs = [path.join(AIRCRAFT, 'TEXTURE')];
try {
  const cfg = fs.readFileSync(path.join(AIRCRAFT, 'TEXTURE/texture.cfg'), 'utf8');
  for (const m of cfg.matchAll(/fallback\.\d+\s*=\s*(.+)/gi)) {
    const sub = m[1].trim().split(/[\\/]/).pop();
    texDirs.push(path.join(PKG_ROOT, 'fs-base/texture', sub));
  }
} catch {
  /* no texture.cfg */
}
// Case-insensitive index of every file in the search path (WSL on NTFS is case-preserving).
const texIndex = new Map();
for (const dir of texDirs) {
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) {
    const k = f.toUpperCase();
    if (!texIndex.has(k)) texIndex.set(k, path.join(dir, f));
  }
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
  let rgba;
  switch (dds.format) {
    case 'BC1': rgba = bgraToRgba(await Texture2DDecoder.decodeBc1(data, w, h)); break;
    case 'BC3': rgba = bgraToRgba(await Texture2DDecoder.decodeBc3(data, w, h)); break;
    case 'BC4': rgba = bgraToRgba(await Texture2DDecoder.decodeBc4(data, w, h)); break;
    case 'BC5': rgba = bgraToRgba(await Texture2DDecoder.decodeBc5(data, w, h)); break;
    case 'BC7': rgba = bgraToRgba(await Texture2DDecoder.decodeBc7(data, w, h)); break;
    case 'BC5S': rgba = decodeBc5Signed(data, w, h); break;
    default: throw new Error(`unsupported DDS format ${dds.format}`);
  }
  return { rgba: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), w, h, dds };
}

// ---------------------------------------------------------------- glTF rewrite
const MODEL_DIR = path.join(AIRCRAFT, 'model');
fs.mkdirSync(OUT_TEX, { recursive: true });
/** Texture files already written in this run (the cockpit and exterior share the folder). */
const writtenTextures = new Map();

/**
 * Converts one MSFS model (`<srcGltf>` + its .bin) into `<name>.gltf`, `<name>.bin` and
 * `<name>-attr.bin` in assets-local/cj4/, decoding its textures into textures/.
 * `dropSkinned`: remove skinned meshes (MSFS ground crew / wires), keeping their nodes.
 */
async function convertModel(srcGltf, name, { dropSkinned = false } = {}) {
  const gltf = JSON.parse(fs.readFileSync(srcGltf, 'utf8'));
  const binName = gltf.buffers[0].uri;
  fs.copyFileSync(path.join(MODEL_DIR, binName), path.join(OUT, `${name}.bin`));
  gltf.buffers[0].uri = `${name}.bin`;
  if (dropSkinned) {
    let dropped = 0;
    for (const n of gltf.nodes) {
      if (n.skin !== undefined) {
        delete n.skin;
        delete n.mesh;
        dropped++;
      }
    }
    delete gltf.skins;
    if (dropped) console.log(`${name}: dropped ${dropped} skinned meshes (ground crew / wires).`);
  }

  // Vertex attributes: ASOBO_asset_optimized stores NORMAL/TANGENT as int8 (÷127), TEXCOORD_n and
  // COLOR_0 as IEEE half floats inside SHORT accessors. Standard glTF readers would take the raw
  // integers, so de-quantize them to float32 in a second buffer. COLOR_0 (MSFS-internal masks) is dropped.
  {
    const bin = fs.readFileSync(path.join(MODEL_DIR, binName));
    const chunks = [];
    let extraLen = 0;
    const converted = new Map();
    const half = (h) => {
      const s = h & 0x8000 ? -1 : 1;
      const e = (h >> 10) & 0x1f;
      const f = h & 0x3ff;
      if (e === 0) return s * 2 ** -14 * (f / 1024);
      if (e === 31) return f ? NaN : s * Infinity;
      return s * 2 ** (e - 15) * (1 + f / 1024);
    };
    const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
    const CS = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5126: 4 };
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
      for (let i = 0; i < acc.count; i++) {
        const o = base + i * stride;
        const v = [];
        for (let c = 0; c < nc; c++) {
          const p = o + c * cs;
          if (kind === 'half') v.push(half(bin.readUInt16LE(p)));
          else v.push((cs === 1 ? bin.readInt8(p) : bin.readInt16LE(p)) / (cs === 1 ? 127 : 32767));
        }
        if (kind === 'normal' || kind === 'tangent') {
          const len = Math.hypot(v[0], v[1], v[2]) || 1;
          v[0] /= len; v[1] /= len; v[2] /= len;
          if (kind === 'tangent') v[3] = v[3] < 0 ? -1 : 1;
        }
        for (let c = 0; c < outNc; c++) out[i * outNc + c] = v[c];
      }
      const bytes = Buffer.from(out.buffer);
      gltf.bufferViews.push({ buffer: 1, byteOffset: extraLen, byteLength: bytes.length });
      chunks.push(bytes);
      extraLen += bytes.length;
      const newAcc = { bufferView: gltf.bufferViews.length - 1, componentType: 5126, count: acc.count, type: outNc === 3 ? 'VEC3' : acc.type };
      gltf.accessors.push(newAcc);
      const idx = gltf.accessors.length - 1;
      converted.set(key, idx);
      return idx;
    };
    // Index sub-ranges: optimized meshes share one big index accessor between primitives; each primitive
    // draws `PrimitiveCount` triangles from `StartIndex`, offset by `BaseVertexIndex` (extras.ASOBO_primitive).
    let rebased = 0;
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
      // MSFS triangles are wound clockwise (D3D); glTF/three.js expect counter-clockwise front faces.
      for (let i = 0; i + 2 < count; i += 3) {
        const t = out[i + 1];
        out[i + 1] = out[i + 2];
        out[i + 2] = t;
      }
      const bytes = Buffer.from(out.buffer);
      gltf.bufferViews.push({ buffer: 1, byteOffset: extraLen, byteLength: bytes.length, target: 34963 });
      chunks.push(bytes);
      extraLen += bytes.length;
      gltf.accessors.push({ bufferView: gltf.bufferViews.length - 1, componentType: 5125, count, type: 'SCALAR' });
      prim.indices = gltf.accessors.length - 1;
      rebased++;
    };
    for (const mesh of gltf.meshes) {
      for (const prim of mesh.primitives) {
        rebaseIndices(prim);
        const at = prim.attributes;
        for (const name of Object.keys(at)) {
          if (name.startsWith('COLOR_')) delete at[name];
          else if (name === 'NORMAL') at[name] = convert(at[name], 'normal');
          else if (name === 'TANGENT') at[name] = convert(at[name], 'tangent');
          else if (name.startsWith('TEXCOORD_')) at[name] = convert(at[name], 'half');
        }
        delete prim.extras;
      }
    }
    fs.writeFileSync(path.join(OUT, `${name}-attr.bin`), Buffer.concat(chunks));
    gltf.buffers.push({ uri: `${name}-attr.bin`, byteLength: extraLen });
    console.log(`${name}: de-quantized ${converted.size} vertex attribute accessors, re-based ${rebased} index ranges (+${(extraLen / 1e6).toFixed(1)} MB).`);
  }

  // Images: decode + rewrite URIs
  const report = [];
  const failedImages = new Set();
  let done = 0;
  for (const [i, img] of gltf.images.entries()) {
    const base = img.uri.split(/[\\/]/).pop();
    const outName = base.replace(/\.(PNG|TIF|TGA|JPG)?\.?DDS$/i, '').toLowerCase() + '.webp';
    delete img.extras;
    img.uri = `textures/${outName}`;
    img.mimeType = 'image/webp';
    const src = texIndex.get(base.toUpperCase());
    const outPath = path.join(OUT_TEX, outName);
    ++done;
    if (writtenTextures.has(outName)) {
      const prev = writtenTextures.get(outName);
      report.push(prev);
      if (prev.status !== 'ok') failedImages.add(i);
      continue;
    }
    if (process.stdout.isTTY) process.stdout.write(`\r[${done}/${gltf.images.length}] ${base.padEnd(48)}`);
    if (!src) {
      report.push({ image: base, status: 'missing' });
      writtenTextures.set(outName, report[report.length - 1]);
      failedImages.add(i);
      continue;
    }
    try {
      const { rgba, w, h, dds } = await decodeDds(src);
      const isNormal = /_NORM\./i.test(base);
      await sharp(rgba, { raw: { width: w, height: h, channels: 4 } })
        .webp({ quality: isNormal ? 95 : 88, alphaQuality: 90 })
        .toFile(outPath);
      report.push({ image: base, status: 'ok', format: dds.format, size: `${dds.width}→${w}`, from: path.relative(PKG_ROOT, src) });
    } catch (e) {
      report.push({ image: base, status: 'failed', error: String(e.message || e) });
      failedImages.add(i);
    }
    writtenTextures.set(outName, report[report.length - 1]);
  }
  if (process.stdout.isTTY) process.stdout.write('\n');

  // Textures: MSFT_texture_dds → source
  for (const tex of gltf.textures) {
    const ext = tex.extensions?.MSFT_texture_dds;
    if (ext && tex.source === undefined) tex.source = ext.source;
    delete tex.extensions;
  }
  // Textures whose image failed: drop references from materials (flat material fallback).
  const badTextures = new Set(gltf.textures.map((t, i) => (failedImages.has(t.source) ? i : -1)).filter((i) => i >= 0));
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
    if (ext.ASOBO_material_glass || ext.ASOBO_material_kitty_glass) hints.glass = true;
    if (ext.ASOBO_material_blend_gbuffer) hints.decal = true;
    if (Object.keys(hints).length) {
      mat.extras = { ...(mat.extras || {}), msfs: hints };
      materialHints[mat.name] = hints;
    }
    delete mat.extensions;
  }
  // Mesh/node-level ASOBO extensions (tags etc.)
  for (const coll of ['meshes', 'nodes']) for (const o of gltf[coll] || []) delete o.extensions;
  delete gltf.asset.extensions;
  gltf.extensionsUsed = (gltf.extensionsUsed || []).filter((e) => e.startsWith('KHR_'));
  gltf.extensionsRequired = (gltf.extensionsRequired || []).filter((e) => e.startsWith('KHR_'));
  if (!gltf.extensionsUsed.length) delete gltf.extensionsUsed;
  if (!gltf.extensionsRequired.length) delete gltf.extensionsRequired;

  fs.writeFileSync(path.join(OUT, `${name}.gltf`), JSON.stringify(gltf));
  return { gltf, report, materialHints };
}

const srcCockpit = path.join(MODEL_DIR, `CJ4_Cockpit_LOD${LOD}.gltf`);
if (!fs.existsSync(srcCockpit)) {
  console.error(`Missing ${srcCockpit}`);
  process.exit(1);
}
const cockpit = await convertModel(srcCockpit, 'cockpit');

// Exterior (fuselage, wings, engines, gear, control surfaces): MSFS shows it around the interior too
// (model.cfg withInterior_showExterior), so it shares the cockpit's coordinate frame.
const srcExterior = path.join(MODEL_DIR, `CJ4_LOD${LOD}.gltf`);
let exterior = null;
if (args.includes('--no-exterior')) console.log('Exterior skipped (--no-exterior).');
else if (!fs.existsSync(srcExterior)) console.warn(`Exterior model not found (${srcExterior}): skipped.`);
else exterior = await convertModel(srcExterior, 'exterior', { dropSkinned: true });
if (!exterior) for (const f of ['exterior.gltf', 'exterior.bin', 'exterior-attr.bin']) fs.rmSync(path.join(OUT, f), { force: true });

// ---------------------------------------------------------------- camera / meta
// cameras.cfg: eyepoint (feet, from datum: longitudinal, lateral, vertical) + Pilot camera InitialXyz
// (metres: lateral, vertical, longitudinal) and InitialPbh (degrees).
const cams = fs.readFileSync(path.join(AIRCRAFT, 'cameras.cfg'), 'utf8');
const nums = (s) => s.split(',').map((v) => parseFloat(v));
const eyeFt = nums(cams.match(/^\s*eyepoint\s*=\s*([^;\n]+)/im)[1]);
const pilotBlock = cams.split(/\[CAMERADEFINITION\.\d+\]/i).find((b) => /Title\s*=\s*"Pilot"/i.test(b)) || '';
const xyz = nums((pilotBlock.match(/InitialXyz\s*=\s*([^\n;]+)/i) || [, '0,0,0'])[1]);
const pbh = nums((pilotBlock.match(/InitialPbh\s*=\s*([^\n;]+)/i) || [, '0,0,0'])[1]);
const FT = 0.3048;
// MSFS is left-handed (x = right); the exported glTF mirrors lateral so the captain's seat is +X.
const eye = [
  -(eyeFt[1] * FT + xyz[0]), // lateral (mirror)
  eyeFt[2] * FT + xyz[1], // vertical
  eyeFt[0] * FT + xyz[2], // longitudinal (+Z = forward)
];
const meta = {
  generatedAt: new Date().toISOString(),
  source: path.relative(MSFS_ROOT, srcCockpit),
  exterior: exterior ? { source: path.relative(MSFS_ROOT, srcExterior), textures: exterior.report } : null,
  lod: LOD,
  maxTextureSize: MAX_SIZE,
  pilotCamera: { eye, pitchDeg: pbh[0], headingDeg: pbh[2] ?? 0, cameraCfg: { eyepointFt: eyeFt, initialXyz: xyz, initialPbh: pbh } },
  materialHints: { ...cockpit.materialHints, ...(exterior?.materialHints ?? {}) },
  textures: cockpit.report,
};
fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 2));

// Node-name index for the control inspector / mapping work (names only).
fs.writeFileSync(path.join(OUT, 'node-names.txt'), cockpit.gltf.nodes.map((n) => n.name).filter(Boolean).sort().join('\n'));

for (const [label, m] of [['Cockpit', cockpit], ['Exterior', exterior]]) {
  if (!m) continue;
  const ok = m.report.filter((r) => r.status === 'ok').length;
  console.log(`\n${label} textures: ${ok}/${m.report.length} converted`);
  for (const r of m.report.filter((r) => r.status !== 'ok')) console.log(`  ${r.status.toUpperCase()}: ${r.image}${r.error ? ' — ' + r.error : ''}`);
}
console.log(`Pilot eye (glTF metres): ${eye.map((v) => v.toFixed(3)).join(', ')}  pitch ${pbh[0]}°`);
console.log(`Wrote ${path.relative(REPO, OUT)}/ (git-ignored, personal use only).`);
