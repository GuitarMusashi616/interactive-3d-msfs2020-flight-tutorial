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
 *      normals, half-float UVs) and repacks every accessor that is still used into compact .bin files,
 *      compressed with meshoptimizer (EXT_meshopt_compression, KHR_mesh_quantization).
 *   4. Decodes every texture still referenced (BC1/BC3/BC5-signed/BC7 DDS), resolving the source
 *      format's texture.cfg fallback folders, and encodes it as KTX2 / Basis Universal in each texture
 *      set: tex-1k/, tex-2k/, tex-4k/ (KHR_texture_basisu; scripts/assets/textures.mjs). Needs the
 *      KTX-Software `ktx` tool: `npm run setup-ktx` fetches it.
 *   5. Writes meta.json (pilot eye from cameras.cfg, texture report), node-names.txt and anim-names.txt.
 *   6. Optional parts, which the app loads only on demand:
 *      - cabin: the passenger cabin behind the cockpit door (A320, A380), as cabin.gltf. Textures only the
 *        cabin uses go to cabin/tex-*\/; the menu's "Cabin interior" option loads it.
 *      - liveries: every livery installed for the aircraft (Community add-ons, official livery packages,
 *        the package's own texture.* folders) whose textures replace some of the model's. They are written
 *        to liveries/ with liveries.json listing them: the textures (shared ones once) and, for liveries
 *        that add a model of their own (decal layers), that model.
 *
 * The game folder is treated as strictly read-only.
 *
 * Usage:
 *   npm run setup-assets -- [--aircraft cj4|a320|a380|all] [--source "/path/to/installation"] [--lod 0]
 *                           [--ext-lod N] [--texture-sets 1k,2k,4k] [--uastc-data] [--no-exterior]
 *                           [--parts cockpit,exterior,cabin,liveries] [--livery-source "/path/to/Community"]
 * `--parts` rebuilds only those parts (default: all) and leaves the others in place. `--livery-source` adds
 * a folder of livery packages (repeatable); the sim's Community folders are always searched.
 * Environment: SIMULATOR_ROOT can be used instead of --source; KTX for another `ktx` binary.
 * Encoded textures are cached in .cache/ktx2/: a re-run only re-encodes what changed.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptEncoder } from 'meshoptimizer';
import { findKtx } from './assets/get-ktx.mjs';
import { SET_SIZES, setDir, textureEncoder } from './assets/textures.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');

// ---------------------------------------------------------------- args
const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
/** The sim folder: --source, SIMULATOR_ROOT, or the first usual install location there is. */
const SIMULATOR_ROOT = arg('source', process.env.SIMULATOR_ROOT || ['/mnt/d/Flight Simulator', '/mnt/d/MSFS 2020', '/mnt/c/MSFS 2020'].find((d) => fs.existsSync(d)) || '/mnt/d/Flight Simulator');
const PARTS = new Set(arg('parts', 'cockpit,exterior,cabin,liveries').split(','));
for (const p of PARTS) if (!['cockpit', 'exterior', 'cabin', 'liveries'].includes(p)) {
  console.error(`Unknown part "${p}" (known: cockpit, exterior, cabin, liveries).`);
  process.exit(1);
}
/** Every `--livery-source <dir>`. */
const LIVERY_SOURCES = args.flatMap((a, i) => (a === '--livery-source' && args[i + 1] ? [args[i + 1]] : []));
/** Texture sets to build (see scripts/assets/textures.mjs); the first is the one the glTF names. */
const TEXTURE_SETS = arg('texture-sets', '1k,2k,4k').split(',').sort((a, b) => SET_SIZES[a] - SET_SIZES[b]);
for (const set of TEXTURE_SETS) if (!SET_SIZES[set]) {
  console.error(`Unknown texture set "${set}" (known: ${Object.keys(SET_SIZES).join(', ')}).`);
  process.exit(1);
}
const KTX = findKtx();
if (!KTX) {
  console.error('The KTX-Software `ktx` tool is needed for the textures: run `npm run setup-ktx` (Linux x86-64 / WSL), or install KTX-Software 4.4 and set KTX to its ktx binary.');
  process.exit(1);
}
await MeshoptEncoder.ready;
const encoder = textureEncoder({ ktx: KTX, sets: TEXTURE_SETS, cacheDir: path.join(REPO, '.cache/ktx2'), uastcData: args.includes('--uastc-data') });
const WANT = arg('aircraft', 'all');
const PKG_ROOT = path.join(SIMULATOR_ROOT, 'Updates/Official/Steam');
/** Package roots searched for an aircraft's `dirs`: official packages, then Community add-ons. */
const PKG_ROOTS = [PKG_ROOT, path.join(SIMULATOR_ROOT, 'Updates/Community'), path.join(SIMULATOR_ROOT, 'Community')];
/** Where livery packages are looked for: the Community folders, the official packages, and --livery-source. */
const LIVERY_ROOTS = [...LIVERY_SOURCES, path.join(SIMULATOR_ROOT, 'Updates/Community'), path.join(SIMULATOR_ROOT, 'Community'), PKG_ROOT];
const lodArg = args.includes('--lod') ? String(arg('lod', '0')).padStart(2, '0') : null;
const extLodArg = args.includes('--ext-lod') ? String(arg('ext-lod', '0')).padStart(2, '0') : null;

/**
 * Aircraft profiles. `dirs` are package folders, most specific first (overlays win). Model and
 * texture lookups search them in order, case-insensitively.
 */
const AIRCRAFT = {
  c172: {
    title: 'Cessna 172 Skyhawk G1000',
    dirs: ['asobo-aircraft-c172sp-as1000/SimObjects/Airplanes/Asobo_C172sp_AS1000'],
    cockpit: { folder: 'model', file: (lod) => `Cessna172SP_AS1000_interior_LOD${lod}.gltf`, lod: '00' },
    exterior: { folder: 'model', file: (lod) => `Cessna172SP_LOD${lod}.gltf`, lod: '00' },
    textureFolders: ['TEXTURE'],
  },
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
    /** The cabin (optional part): LOD01 of the interior, aft of the cockpit (4 M triangles instead of 11). */
    cabin: { folder: 'model.Interior', file: () => 'A320NEO_INT_LOD01.gltf', keepAftOfZ: 10.6 },
    /** Livery texture folders of the package itself that are not liveries. */
    notLiveries: /^texture\.(interior|exterior|gse)$/i,
  },
  tbm930: {
    title: 'Daher TBM 930',
    dirs: [
      'workingtitle-aircraft-tbm930-enhanced/SimObjects/Airplanes/Asobo_TBM930',
      'asobo-aircraft-tbm930/SimObjects/Airplanes/Asobo_TBM930',
    ],
    cockpit: { folder: 'model', file: (lod) => `TBM930_interior_LOD${lod}.gltf`, lod: '00' },
    exterior: { folder: 'model', file: (lod) => `TBM930_LOD${lod}.gltf`, lod: '00' },
    textureFolders: ['TEXTURE'],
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
    /** The cabin (optional part): both decks, from the same model, aft of the cockpit wall. */
    cabin: { folder: 'model', file: () => 'a380_cockpit.gltf', keepAftOfZ: 30.0 },
    /** The sidesticks are skinned meshes whose vertices are already in aircraft space. */
    keepSkins: /^(x0_YOKE_(LEFT|RIGHT)|YOKE_(LEFT|RIGHT)_LEATHER|Plane\.08[3-6]|Plane\.102)$/,
    /**
     * Both models are ~3 M triangles: keep them small enough to download (and under the 100 MB per
     * file limit of git hosts) by dropping tangents (three.js derives them in the shader) and the
     * unused second UV set, and storing normals as 8-bit (KHR_mesh_quantization).
     */
    lean: true,
  },
  a310: {
    title: 'Airbus A310-300 (iniBuilds)',
    dirs: ['microsoft-aircraft-a310-300/SimObjects/Airplanes/microsoft_a310_300'],
    // Interior LODs start at 01 (two digits); the exterior lives only in livery folders, with
    // one-digit LODs. model.Pax is the Airbus house livery's model (texture.Airbus, falling back to
    // texture/).
    cockpit: { folder: 'model.Interior', file: (lod) => `A310_INTERIOR_LOD${lod === '00' ? '01' : lod}.gltf`, lod: '01' },
    exterior: { folder: 'model.Pax', file: (lod) => `A310_EXTERIOR_LOD${Math.max(1, Number(lod))}.gltf`, lod: '01' },
    textureFolders: ['texture.Airbus', 'texture'],
  },
  b747: {
    title: 'Boeing 747-8 Intercontinental',
    dirs: ['asobo-aircraft-b7478i/SimObjects/Airplanes/Asobo_B747_8i'],
    cockpit: { folder: 'model', file: (lod) => `747_8I_INTERIOR_LOD${lod}.gltf`, lod: '00' },
    exterior: { folder: 'model', file: (lod) => `747_8I_LOD${lod}.gltf`, lod: '01', keepSkins: /^(WING_(LEFT|RIGHT)_1|REACTOR_(INER|OUTER).*|FLAPS_(OUTER|FAIRING).*|WING_FLAP_Casing_.*)$/i },
    textureFolders: ['TEXTURE', 'texture'],
    lean: true,
  },
  kingair: {
    title: 'Beechcraft King Air 350i',
    dirs: ['asobo-aircraft-kingair350/SimObjects/Airplanes/Asobo_KingAir350'],
    // One-digit LODs (LOD0, LOD1…): map the two-digit LOD string.
    cockpit: { folder: 'model', file: (lod) => `KINGAIR_350I_interior_LOD${Number(lod)}.gltf`, lod: '00' },
    exterior: { folder: 'model', file: (lod) => `KINGAIR_350I_LOD${Number(lod)}.gltf`, lod: '00' },
    textureFolders: ['TEXTURE'],
  },
};

const ids = WANT === 'all' ? Object.keys(AIRCRAFT) : WANT.split(',');
for (const id of ids) if (!AIRCRAFT[id]) {
  console.error(`Unknown aircraft "${id}" (known: ${Object.keys(AIRCRAFT).join(', ')}).`);
  process.exit(1);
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
  // A full run starts from an empty folder; a run of some parts replaces only those parts.
  if (PARTS.size === 4) fs.rmSync(OUT, { recursive: true, force: true });
  else {
    const gone = [...(PARTS.has('cabin') ? ['cabin', 'cabin-node-names.txt'] : []), ...(PARTS.has('liveries') ? ['liveries', 'liveries.json'] : [])];
    for (const f of fs.existsSync(OUT) ? fs.readdirSync(OUT) : [])
      if (gone.includes(f) || (PARTS.has('cabin') && /^cabin(\.\d+)?\.(gltf|bin)$/.test(f))) fs.rmSync(path.join(OUT, f), { recursive: true, force: true });
  }
  fs.mkdirSync(OUT, { recursive: true });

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
  /** Folder (relative to OUT, '' = OUT) each written texture went to. */
  const textureDirs = new Map();
  /** Textures already in OUT/tex-*\/ from an earlier run (a run without the cockpit reuses them). */
  const firstSet = path.join(OUT, setDir(TEXTURE_SETS[0]));
  const rootTextures = new Set(!PARTS.has('cockpit') && fs.existsSync(firstSet) ? fs.readdirSync(firstSet).map((f) => f.replace(/\.ktx2$/, '')) : []);

  /**
   * Converts one aircraft model into `<name>.gltf` + `<name>.bin` in assets-local/<id>/, decoding its
   * textures into textures/.
   */
  async function convertModel(srcGltf, name, { keepForwardOfZ, keepAftOfZ, keepSkins = null, lean = false, outDir = OUT, subdir = '', textures = null } = {}) {
    // `subdir`: where textures this model is the first to use go (relative to outDir). `textures`: another
    // texture index and written-texture map (a livery's own model).
    const idx = textures?.index ?? texIndex;
    const written = textures?.written ?? writtenTextures;
    const texDirOf = textures?.dirs ?? textureDirs;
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
    if (keepForwardOfZ !== undefined || keepAftOfZ !== undefined) {
      const world = worldMatrices(gltf);
      gltf.nodes.forEach((n, i) => {
        if (n.mesh === undefined) return;
        const tris = gltf.meshes[n.mesh].primitives.reduce((t, p) => t + (p.extras?.ASOBO_primitive?.PrimitiveCount ?? 0), 0);
        const acc = gltf.accessors[gltf.meshes[n.mesh].primitives[0].attributes.POSITION];
        const m = world[i];
        if (!m || !acc?.min) return;
        const c = [0, 1, 2].map((k) => (acc.min[k] + acc.max[k]) / 2);
        const wz = m[2] * c[0] + m[6] * c[1] + m[10] * c[2] + m[14];
        if (wz < (keepForwardOfZ ?? -Infinity) || wz >= (keepAftOfZ ?? Infinity)) {
          delete n.mesh;
          prunedTris += tris;
        } else keptTris += tris;
      });
      console.log(`${name}: kept ${(keptTris / 1e6).toFixed(2)} M triangles ${keepAftOfZ !== undefined ? `aft of z=${keepAftOfZ}` : `forward of z=${keepForwardOfZ}`} m, dropped ${(prunedTris / 1e6).toFixed(2)} M.`);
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
      let max = 0;
      for (let i = 0; i < count; i++) if (out[i] > max) max = out[i];
      prim.indices = max < 65536 ? newAccessor(Uint16Array.from(out), 5123, 'SCALAR', count) : newAccessor(out, 5125, 'SCALAR', count);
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
    // Every buffer view is compressed with meshoptimizer (EXT_meshopt_compression): positions and UVs
    // through the exponential filter (still floats once decoded, with 20 / 16 bits of mantissa: no node
    // transforms change), normals and tangents as 8-bit octahedral directions (KHR_mesh_quantization),
    // indices with the triangle codec, animation data losslessly. The `.bin` files hold only the
    // compressed bytes; the views' nominal buffer is a fallback buffer with no data.
    const floatsOf = (ai) => {
      const acc = gltf.accessors[ai];
      const nc = NC[acc.type];
      const rep = replaced.get(ai);
      if (rep?.array instanceof Float32Array) return rep.array;
      const out = new Float32Array(acc.count * nc);
      if (rep) {
        // Lean 8-bit normals, padded to 4 bytes.
        for (let i = 0; i < acc.count; i++) for (let c = 0; c < nc; c++) out[i * nc + c] = rep.array[i * (rep.stride ?? nc) + c] / 127;
        return out;
      }
      const bv = gltf.bufferViews[acc.bufferView];
      const cs = CS[acc.componentType];
      const stride = bv.byteStride || nc * cs;
      const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
      for (let i = 0; i < acc.count; i++)
        for (let c = 0; c < nc; c++) {
          const p = base + i * stride + c * cs;
          out[i * nc + c] = acc.componentType === 5126 ? bin.readFloatLE(p)
            : cs === 1 ? (acc.componentType === 5120 ? Math.max(-1, bin.readInt8(p) / 127) : bin.readUInt8(p) / 255)
            : acc.componentType === 5122 ? Math.max(-1, bin.readInt16LE(p) / 32767) : bin.readUInt16LE(p) / 65535;
        }
      return out;
    };
    const rawBytesOf = (ai) => {
      const acc = gltf.accessors[ai];
      const rep = replaced.get(ai);
      if (rep) return Buffer.from(rep.array.buffer, rep.array.byteOffset, rep.array.byteLength);
      const bv = gltf.bufferViews[acc.bufferView];
      const elem = NC[acc.type] * CS[acc.componentType];
      const stride = bv.byteStride || elem;
      const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
      if (stride === elem) return bin.subarray(base, base + elem * acc.count);
      const bytes = Buffer.alloc(elem * acc.count);
      for (let i = 0; i < acc.count; i++) bin.copy(bytes, i * elem, base + i * stride, base + i * stride + elem);
      return bytes;
    };
    /** The compressed form of accessor `ai` used as `role`: { data, stride, mode, filter?, accessor changes }. */
    const compress = (ai, role) => {
      const acc = gltf.accessors[ai];
      const nc = NC[acc.type];
      const n = acc.count;
      const rep = replaced.get(ai);
      const isFloat = acc.componentType === 5126 && !(rep && !(rep.array instanceof Float32Array));
      if (role === 'index') {
        const raw = rawBytesOf(ai);
        const size = CS[acc.componentType];
        return { data: MeshoptEncoder.encodeGltfBuffer(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength), n, size, 'TRIANGLES'), stride: size, mode: 'TRIANGLES', raw: raw.length };
      }
      if (role === 'NORMAL' || role === 'TANGENT') {
        const f = floatsOf(ai);
        const four = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) {
          let [x, y, z] = [f[i * nc], f[i * nc + 1], f[i * nc + 2]];
          const len = Math.hypot(x, y, z) || 1;
          four[i * 4] = x / len;
          four[i * 4 + 1] = y / len;
          four[i * 4 + 2] = z / len;
          four[i * 4 + 3] = role === 'TANGENT' ? (f[i * nc + 3] < 0 ? -1 : 1) : 0;
        }
        const filtered = MeshoptEncoder.encodeFilterOct(four, n, 4, 8);
        return { data: MeshoptEncoder.encodeGltfBuffer(filtered, n, 4, 'ATTRIBUTES'), stride: 4, mode: 'ATTRIBUTES', filter: 'OCTAHEDRAL',
          accessor: { componentType: 5120, normalized: true }, raw: n * 4 };
      }
      if ((role === 'POSITION' || role === 'TEXCOORD') && isFloat) {
        const f = floatsOf(ai);
        const filtered = MeshoptEncoder.encodeFilterExp(f, n, nc * 4, role === 'POSITION' ? 20 : 16, 'Separate');
        return { data: MeshoptEncoder.encodeGltfBuffer(filtered, n, nc * 4, 'ATTRIBUTES'), stride: nc * 4, mode: 'ATTRIBUTES', filter: 'EXPONENTIAL', raw: n * nc * 4 };
      }
      const raw = rawBytesOf(ai);
      const elem = raw.length / n;
      if (elem % 4 || elem > 256) return { data: raw, stride: elem, plain: true, raw: raw.length };
      return { data: MeshoptEncoder.encodeGltfBuffer(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength), n, elem, 'ATTRIBUTES'), stride: elem, mode: 'ATTRIBUTES', raw: raw.length };
    };
    let fallbackLen = 0;
    let rawTotal = 0;
    const take = (ai, target, role) => {
      if (accRemap.has(ai)) return accRemap.get(ai);
      const acc = gltf.accessors[ai];
      const c = compress(ai, role);
      rawTotal += c.raw;
      const bytes = c.data;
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
      const vertexStride = target === 34962 ? { byteStride: c.stride } : {};
      if (c.plain) bufferViews.push({ buffer: bins.length - 1, byteOffset: byteLen, byteLength: bytes.length, ...vertexStride, ...(target ? { target } : {}) });
      else {
        const length = c.stride * acc.count;
        bufferViews.push({ buffer: -1, byteOffset: fallbackLen, byteLength: length, ...vertexStride, ...(target ? { target } : {}),
          extensions: { EXT_meshopt_compression: { buffer: bins.length - 1, byteOffset: byteLen, byteLength: bytes.length, byteStride: c.stride,
            mode: c.mode, ...(c.filter ? { filter: c.filter } : {}), count: acc.count } } });
        fallbackLen += length + ((4 - (length % 4)) % 4);
      }
      chunks.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      byteLen += bytes.length;
      const out = { ...acc, ...(c.accessor ?? {}), bufferView: bufferViews.length - 1 };
      if (c.accessor) {
        delete out.min;
        delete out.max;
      }
      delete out.byteOffset;
      delete out.name;
      delete out.sparse;
      accessors.push(out);
      accRemap.set(ai, accessors.length - 1);
      return accessors.length - 1;
    };
    const roleOf = (attr) => (attr === 'POSITION' || attr === 'NORMAL' || attr === 'TANGENT' ? attr : attr.startsWith('TEXCOORD_') ? 'TEXCOORD' : 'other');
    for (const m of gltf.meshes)
      for (const p of m.primitives) {
        if (p.indices !== undefined) p.indices = take(p.indices, 34963, 'index');
        for (const k of Object.keys(p.attributes)) p.attributes[k] = take(p.attributes[k], 34962, roleOf(k));
      }
    for (const a of gltf.animations || [])
      for (const s of a.samplers) {
        s.input = take(s.input, undefined, 'anim');
        s.output = take(s.output, undefined, 'anim');
      }
    gltf.accessors = accessors;
    gltf.bufferViews = bufferViews;
    bins[bins.length - 1].len = byteLen;
    gltf.buffers = bins.map((b, i) => ({ uri: i ? `${name}.${i}.bin` : `${name}.bin`, byteLength: b.len }));
    gltf.buffers.push({ byteLength: fallbackLen, extensions: { EXT_meshopt_compression: { fallback: true } } });
    for (const bv of bufferViews) if (bv.buffer === -1) bv.buffer = gltf.buffers.length - 1;
    fs.mkdirSync(outDir, { recursive: true });
    bins.forEach((b, i) => fs.writeFileSync(path.join(outDir, gltf.buffers[i].uri), Buffer.concat(b.chunks, b.len)));
    const total = bins.reduce((t, b) => t + b.len, 0);
    console.log(`${name}: ${accessors.length} accessors, ${(rawTotal / 1e6).toFixed(1)} MB → ${(total / 1e6).toFixed(1)} MB with meshopt (${gltf.buffers.slice(0, -1).map((b) => b.uri).join(', ')}).`);
    gltf.extensionsUsed = [...new Set([...(gltf.extensionsUsed || []), 'KHR_mesh_quantization', 'EXT_meshopt_compression'])];
    gltf.extensionsRequired = [...new Set([...(gltf.extensionsRequired || []), 'KHR_mesh_quantization', 'EXT_meshopt_compression'])];

    // 5. Images still used by a material that a kept mesh uses.
    const usedMaterials = new Set();
    for (const m of gltf.meshes) for (const p of m.primitives) if (p.material !== undefined) usedMaterials.add(p.material);
    // Texture slot → kind: base colour and emissive are sRGB colour; the rest are linear data. Textures
    // only an ASOBO_* material extension uses are left out (those extensions are dropped below).
    const textureKind = new Map();
    const collectTex = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      for (const [k, v] of Object.entries(obj)) {
        if (k === 'extensions') continue;
        if (v && typeof v === 'object' && typeof v.index === 'number' && k.endsWith('Texture')) {
          const kind = k === 'baseColorTexture' || k === 'emissiveTexture' ? 'color' : k === 'normalTexture' ? 'normal' : 'data';
          if (!textureKind.has(v.index)) textureKind.set(v.index, kind);
        } else collectTex(v);
      }
    };
    for (const mi of usedMaterials) collectTex(gltf.materials[mi]);
    for (const tex of gltf.textures || []) {
      const ext = tex.extensions?.MSFT_texture_dds;
      if (ext && tex.source === undefined) tex.source = ext.source;
      delete tex.extensions;
    }
    const imageKind = new Map();
    for (const [t, kind] of textureKind) {
      const src = gltf.textures[t]?.source;
      if (src === undefined) continue;
      if (imageKind.has(src) && imageKind.get(src) !== kind) console.warn(`${name}: image ${src} used as ${imageKind.get(src)} and ${kind}`);
      if (!imageKind.has(src)) imageKind.set(src, kind);
    }
    const usedImages = new Set(imageKind.keys());

    // KTX2 files, one per texture set (see scripts/assets/textures.mjs), encoded in parallel.
    const failedImages = new Set();
    let done = 0;
    const jobs = [];
    for (const [i, img] of (gltf.images || []).entries()) {
      const base = img.uri.split(/[\\/]/).pop();
      const outName = base.replace(/\.(PNG|TIF|TGA|JPG)?\.?DDS$/i, '').toLowerCase();
      delete img.extras;
      img.mimeType = 'image/ktx2';
      if (!written.has(outName) && !textures && rootTextures.has(outName)) {
        written.set(outName, Promise.resolve({ image: base, status: 'ok', existing: true, bytes: {} }));
        texDirOf.set(outName, '');
      }
      if (usedImages.has(i) && !written.has(outName)) texDirOf.set(outName, subdir);
      const dir = texDirOf.get(outName) ?? subdir;
      img.uri = `${dir ? dir + '/' : ''}${setDir(TEXTURE_SETS[0])}/${outName}.ktx2`;
      if (!usedImages.has(i)) continue;
      if (!written.has(outName)) {
        const src = idx.get(base.toUpperCase());
        written.set(outName, !src
          ? Promise.resolve({ image: base, status: 'missing' })
          : encoder.encode(src, path.join(outDir, dir), outName, imageKind.get(i)).then(
            (r) => ({ image: base, status: 'ok', ...r, from: path.relative(PKG_ROOT, src) }),
            (e) => ({ image: base, status: 'failed', error: String(e.message || e) }),
          ).finally(() => {
            if (process.stdout.isTTY) process.stdout.write(`\r${name} textures: ${++done} encoded`);
          }));
      }
      jobs.push(written.get(outName).then((r) => {
        if (r.status !== 'ok') failedImages.add(i);
        return r;
      }));
    }
    const report = await Promise.all(jobs);
    if (process.stdout.isTTY) process.stdout.write('\n');
    for (const tex of gltf.textures || []) {
      if (tex.source === undefined) continue;
      tex.extensions = { KHR_texture_basisu: { source: tex.source } };
      delete tex.source;
    }

    // Textures whose image failed or was never written: drop references (flat material fallback).
    const badTextures = new Set(
      (gltf.textures || []).map((t, i) => { const src = t.extensions?.KHR_texture_basisu?.source; return failedImages.has(src) || !usedImages.has(src) ? i : -1; }).filter((i) => i >= 0),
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
    const keep = (e) => e.startsWith('KHR_') || e === 'EXT_meshopt_compression';
    gltf.extensionsUsed = [...new Set([...(gltf.extensionsUsed || []).filter(keep), 'KHR_texture_basisu'])];
    gltf.extensionsRequired = [...new Set([...(gltf.extensionsRequired || []).filter(keep), 'KHR_texture_basisu'])];
    if (!gltf.extensionsUsed.length) delete gltf.extensionsUsed;
    if (!gltf.extensionsRequired.length) delete gltf.extensionsRequired;

    fs.writeFileSync(path.join(outDir, `${name}.gltf`), JSON.stringify(gltf));
    return { gltf, report, materialHints };
  }

  let cockpit = null;
  let exterior = null;
  if (PARTS.has('cockpit')) {
    const cockpitLod = lodArg ?? ac.cockpit.lod;
    const srcCockpit = findFile(ac.cockpit.folder, ac.cockpit.file(cockpitLod));
    if (!srcCockpit) {
      console.error(`Missing ${ac.cockpit.folder}/${ac.cockpit.file(cockpitLod)}: skipped ${ac.title}.`);
      continue;
    }
    cockpit = await convertModel(srcCockpit, 'cockpit', { keepForwardOfZ: ac.keepForwardOfZ, keepSkins: ac.keepSkins, lean: ac.lean });
    cockpit.source = srcCockpit;
    cockpit.lod = cockpitLod;
  }

  // Exterior (fuselage, wings, engines, gear, control surfaces): the simulator shows it around the interior
  // too (model.cfg withInterior_showExterior), so it shares the cockpit's coordinate frame.
  let srcExterior = null;
  if (!PARTS.has('exterior')) { /* kept as it is */ }
  else if (args.includes('--no-exterior')) console.log('Exterior skipped (--no-exterior).');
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

  // Passenger cabin (optional, loaded only when the menu's "Cabin interior" is on): the part of the
  // interior model aft of the cockpit wall. Textures the cockpit does not use go to cabin/tex-*/.
  let cabin = null;
  if (PARTS.has('cabin') && ac.cabin) {
    const src = findFile(ac.cabin.folder, ac.cabin.file());
    if (!src) console.warn(`Cabin model ${ac.cabin.folder}/${ac.cabin.file()} not found: skipped.`);
    else {
      cabin = await convertModel(src, 'cabin', { keepAftOfZ: ac.cabin.keepAftOfZ, lean: ac.lean, subdir: 'cabin' });
      const names = cabin.gltf.nodes.map((n) => n.name).filter(Boolean).sort();
      fs.writeFileSync(path.join(OUT, 'cabin-node-names.txt'), names.join('\n'));
      fs.writeFileSync(path.join(OUT, 'cabin-anim-names.txt'), (cabin.gltf.animations || []).map((a) => a.name).sort().join('\n'));
    }
  }

  if (PARTS.has('liveries')) await buildLiveries();

  // ---------------------------------------------------------------- liveries
  /**
   * Every installed livery of this aircraft whose textures replace some of the converted models' textures
   * (matched by file name). Shared texture files (a fleet's "Common Textures") are encoded once.
   */
  async function buildLiveries() {
    const simObject = path.basename(ac.dirs[ac.dirs.length - 1]).toLowerCase();
    const ciFind = (dir, name) => {
      if (!fs.existsSync(dir)) return null;
      const hit = fs.readdirSync(dir).find((f) => f.toLowerCase() === name.toLowerCase());
      return hit ? path.join(dir, hit) : null;
    };
    const cfgValue = (block, key) => {
      for (const m of block.matchAll(new RegExp(`^\\s*${key}\\s*=\\s*([^;\\n\\r]*)`, 'gim'))) {
        const v = m[1].trim().replace(/^"(.*)"$/, '$1').trim();
        if (v && !v.startsWith('TT:') && !v.startsWith('$$:')) return v;
      }
      return '';
    };
    /** [FLTSIM.n] sections of an aircraft.cfg. */
    const fltsims = (cfgPath) => {
      const text = fs.readFileSync(cfgPath, 'latin1');
      return text.split(/^\s*\[fltsim\.\d+\]/im).slice(1).map((b) => b.split(/^\s*\[/m)[0])
        .map((b) => ({ texture: cfgValue(b, 'texture'), model: cfgValue(b, 'model'), name: cfgValue(b, 'ui_variation') || cfgValue(b, 'title'),
          atcId: cfgValue(b, 'atc_id'), by: cfgValue(b, 'ui_createdby') }));
    };

    // 1. Candidates: { key, name, by, atcId, pkg, texDir, modelDir }.
    const found = [];
    const own = new Set(ac.textureFolders.map((f) => f.toLowerCase()));
    const ownNames = new Map();
    for (const d of dirs) {
      const cfg = ciFind(d, 'aircraft.cfg');
      if (cfg) for (const f of fltsims(cfg)) if (f.texture) ownNames.set(`texture.${f.texture}`.toLowerCase(), f);
    }
    for (const d of dirs)
      for (const f of fs.readdirSync(d)) {
        const lower = f.toLowerCase();
        if (!lower.startsWith('texture.') || own.has(lower) || ac.notLiveries?.test(f) || !fs.statSync(path.join(d, f)).isDirectory()) continue;
        if (found.some((c) => c.key === lower)) continue;
        const info = ownNames.get(lower);
        found.push({ key: lower, own: true, name: info?.name || f.slice(8), by: info?.by || '', atcId: info?.atcId || '', pkg: path.basename(path.dirname(path.dirname(path.dirname(d)))), pkgRoot: d, texDir: path.join(d, f), modelDir: null });
      }
    for (const root of LIVERY_ROOTS) {
      if (!fs.existsSync(root)) continue;
      for (const pkg of fs.readdirSync(root)) {
        const so = ciFind(path.join(root, pkg), 'SimObjects');
        if (!so) continue;
        for (const kind of fs.readdirSync(so)) {
          const kindDir = path.join(so, kind);
          if (!fs.statSync(kindDir).isDirectory()) continue;
          for (const obj of fs.readdirSync(kindDir)) {
            const cfg = ciFind(path.join(kindDir, obj), 'aircraft.cfg');
            if (!cfg) continue;
            const text = fs.readFileSync(cfg, 'latin1');
            const base = /^\s*base_container\s*=\s*"?([^";\r\n]+)/im.exec(text)?.[1].trim();
            if (!base || path.basename(base.replace(/\\/g, '/')).toLowerCase() !== simObject) continue;
            for (const f of fltsims(cfg)) {
              if (!f.texture) continue;
              const texDir = ciFind(path.join(kindDir, obj), `texture.${f.texture}`);
              if (!texDir) continue;
              const key = `${pkg}/${obj}/${f.texture}`.toLowerCase();
              if (found.some((c) => c.key === key || c.texDir === texDir)) continue;
              found.push({ key, name: f.name || f.texture, by: f.by, atcId: f.atcId, pkg, pkgRoot: path.join(root, pkg), texDir,
                modelDir: f.model ? ciFind(path.join(kindDir, obj), `model.${f.model}`) : null });
            }
          }
        }
      }
    }
    if (!found.length) {
      console.log('Liveries: none installed.');
      return;
    }

    // 2. The images the models use (by output name) and how (colour / normal / data).
    const kindsOf = (g) => {
      const out = new Map();
      const slot = (obj) => {
        if (!obj || typeof obj !== 'object') return;
        for (const [k, v] of Object.entries(obj)) {
          if (v && typeof v === 'object' && typeof v.index === 'number' && k.endsWith('Texture')) {
            const src = g.textures?.[v.index]?.extensions?.KHR_texture_basisu?.source;
            const uri = src === undefined ? null : g.images[src].uri;
            if (uri) out.set(path.basename(uri, '.ktx2'), k === 'baseColorTexture' || k === 'emissiveTexture' ? 'color' : k === 'normalTexture' ? 'normal' : 'data');
          } else slot(v);
        }
      };
      for (const m of g.materials || []) slot(m);
      return out;
    };
    // Only what is seen from outside or in the cabin: many livery folders are whole copies of the
    // aircraft's textures, and the flight deck looks the same in every livery.
    const kinds = new Map();
    const usedBy = {};
    for (const m of ['cockpit', 'exterior', 'cabin']) {
      const file = path.join(OUT, `${m}.gltf`);
      usedBy[m] = new Set();
      if (fs.existsSync(file)) for (const [k, v] of kindsOf(JSON.parse(fs.readFileSync(file, 'utf8')))) {
        usedBy[m].add(k);
        if (m !== 'cockpit') kinds.set(k, v);
      }
    }
    const outNameOf = (file) => file.replace(/\.(PNG|TIF|TGA|JPG)?\.?DDS$/i, '').toLowerCase();

    // 3. A livery's own textures: its texture folder, then the texture.cfg fallbacks inside its package.
    const liveryFiles = (c) => {
      const order = [c.texDir];
      try {
        const cfg = fs.readFileSync(ciFind(c.texDir, 'texture.cfg'), 'utf8');
        for (const m of cfg.matchAll(/fallback\.\d+\s*=\s*(.+)/gi)) {
          const dir = path.resolve(c.texDir, ...m[1].trim().split(/[\\/]/).filter(Boolean));
          if (dir.startsWith(c.pkgRoot + path.sep) && fs.existsSync(dir)) order.push(dir);
        }
      } catch { /* no texture.cfg */ }
      const files = new Map();
      for (const dir of order)
        for (const f of fs.readdirSync(dir))
          if (/\.dds$/i.test(f) && !files.has(outNameOf(f))) files.set(outNameOf(f), path.join(dir, f));
      return files;
    };

    // 4. Liveries that add a model (decal layers): converted once per distinct source model.
    const extraModels = new Map();
    const baseModelNames = new Set();
    for (const d of dirs) for (const f of fs.readdirSync(d)) {
      if (!/^model/i.test(f) || !fs.statSync(path.join(d, f)).isDirectory()) continue;
      for (const m of fs.readdirSync(path.join(d, f))) baseModelNames.add(m.toLowerCase());
    }
    const outLiv = path.join(OUT, 'liveries');
    const pool = new Map(); // source file → pool name
    const encodes = [];
    const list = [];
    for (const c of found) {
      const files = liveryFiles(c);
      const models = [];
      if (c.modelDir && !dirs.some((d) => c.modelDir.startsWith(d)))
        for (const f of fs.readdirSync(c.modelDir)) {
          if (!/\.gltf$/i.test(f) || baseModelNames.has(f.toLowerCase()) || /_LOD0*[1-9]\d*\.gltf$/i.test(f)) continue;
          const src = path.join(c.modelDir, f);
          const bin = ciFind(c.modelDir, f.replace(/\.gltf$/i, '.bin'));
          if (!bin) continue;
          const sig = `${f.toLowerCase()}:${fs.statSync(src).size}:${fs.statSync(bin).size}`;
          if (!extraModels.has(sig)) {
            const name = f.replace(/\.gltf$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
            const index = new Map(texIndex);
            for (const [k, v] of files) index.set(path.basename(v).toUpperCase(), v);
            const conv = await convertModel(src, name, { outDir: path.join(outLiv, 'models'), lean: ac.lean, textures: { index, written: new Map(), dirs: new Map() } });
            for (const [mk, mv] of kindsOf(conv.gltf)) {
              kinds.set(mk, mv);
              usedBy.exterior.add(mk);
            }
            extraModels.set(sig, `models/${name}.gltf`);
          }
          models.push(extraModels.get(sig));
        }
      const textures = {};
      for (const [outName, src] of files) {
        const kind = kinds.get(outName);
        // A texture folder of the aircraft's own package: its exterior textures only.
        if (!kind || (c.own && !usedBy.exterior.has(outName))) continue;
        const stat = fs.statSync(src);
        // Identical files (the same livery shipped twice) are stored once.
        const poolKey = `${outName}:${createHash('sha1').update(fs.readFileSync(src)).digest('hex')}`;
        if (!pool.has(poolKey)) {
          const name = `${outName}-${createHash('sha1').update(poolKey).digest('hex').slice(0, 8)}`;
          pool.set(poolKey, name);
          encodes.push(encoder.encode(src, outLiv, name, kind).then(
            (r) => r,
            (e) => { console.warn(`  livery texture ${path.basename(src)} failed: ${e.message || e}`); pool.set(poolKey, null); }));
        }
        textures[outName] = pool.get(poolKey);
      }
      if (!Object.keys(textures).length && !models.length) {
        console.log(`  ${c.name}: no textures this model uses, skipped.`);
        continue;
      }
      const id = c.key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(-60);
      list.push({ id, name: c.name, by: c.by || undefined, atcId: c.atcId || undefined, package: c.pkg, textures, models: models.length ? models : undefined });
    }
    console.log(`Liveries: encoding ${pool.size} textures for ${list.length} liveries…`);
    await Promise.all(encodes);
    for (const l of list) for (const [k, v] of Object.entries(l.textures)) if ([...pool.values()].indexOf(v) < 0 || v === null) delete l.textures[k];
    list.sort((a, b) => a.name.localeCompare(b.name));
    fs.writeFileSync(path.join(OUT, 'liveries.json'), JSON.stringify(list, null, 1));
    for (const l of list) console.log(`  ${l.name}${l.atcId ? ` (${l.atcId})` : ''}: ${Object.keys(l.textures).length} textures${l.models ? `, ${l.models.length} model(s)` : ''}`);
  }

  if (!cockpit) {
    console.log(`Wrote ${[...PARTS].join(', ')} to ${path.relative(REPO, OUT)}/.`);
    continue;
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
  // The eyepoint is relative to the reference datum, which flight_model.cfg may place away from the
  // model origin (reference_datum_position, feet: longitudinal, lateral, vertical; the TBM 930's is 16.2 ft aft).
  const fmFile = dirs.map((d) => path.join(d, 'flight_model.cfg')).find((f) => fs.existsSync(f));
  const datumMatch = fmFile && fs.readFileSync(fmFile, 'utf8').match(/^\s*reference_datum_position\s*=\s*([^;\n]+)/im);
  const datum = datumMatch ? nums(datumMatch[1]) : [0, 0, 0];
  // The source is left-handed (x = right); the exported glTF mirrors lateral so the captain's seat is +X.
  const eye = [-((eyeFt[1] + datum[1]) * FT + xyz[0]), (eyeFt[2] + datum[2]) * FT + xyz[1], (eyeFt[0] + datum[0]) * FT + xyz[2]];
  const meta = {
    aircraft: id,
    title: ac.title,
    generatedAt: new Date().toISOString(),
    source: path.relative(SIMULATOR_ROOT, cockpit.source),
    exterior: exterior ? { source: path.relative(SIMULATOR_ROOT, srcExterior), textures: exterior.report } : null,
    lod: cockpit.lod,
    textureSets: TEXTURE_SETS,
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

  for (const [label, m] of [['Cockpit', cockpit], ['Exterior', exterior], ['Cabin', cabin]]) {
    if (!m) continue;
    const ok = m.report.filter((r) => r.status === 'ok').length;
    console.log(`${label} textures: ${ok}/${m.report.length} converted`);
    const bad = m.report.filter((r) => r.status !== 'ok');
    for (const r of bad.slice(0, 12)) console.log(`  ${r.status.toUpperCase()}: ${r.image}${r.error ? ' — ' + r.error : ''}`);
    if (bad.length > 12) console.log(`  … and ${bad.length - 12} more (see meta.json)`);
  }
  console.log(`Pilot eye (glTF metres): ${eye.map((v) => v.toFixed(3)).join(', ')}  pitch ${meta.pilotCamera.pitchDeg}°`);
  const setBytes = (set) => [cockpit, exterior].flatMap((m) => m?.report ?? []).filter((r, i, all) => r.status === 'ok' && all.findIndex((x) => x.image === r.image) === i)
    .reduce((t, r) => t + (r.bytes[set] ?? 0), 0);
  console.log(`Texture sets: ${TEXTURE_SETS.map((set) => `${set} ${(setBytes(set) / 1e6).toFixed(1)} MB`).join(', ')}`);
  console.log(`Wrote ${path.relative(REPO, OUT)}/.`);
}
encoder.close();
