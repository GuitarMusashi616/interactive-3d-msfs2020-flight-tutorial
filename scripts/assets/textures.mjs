/**
 * GPU-compressed textures for setup-assets: each DDS source becomes one KTX2 (Basis Universal) file per
 * texture set, `tex-1k/`, `tex-2k/`, `tex-4k/` (at most 1024 / 2048 / 4096 pixels a side, never more than
 * the source has). The browser transcodes them to whatever the GPU reads directly (BC7 on desktops,
 * ASTC / ETC2 on phones), so a texture takes 1 byte a pixel in graphics memory instead of 4, and the
 * mipmaps come ready-made.
 *
 * Codec: Basis ETC1S everywhere (small files, close to the WebP sizes it replaces). Colour maps at
 * quality 192 in sRGB; normal and occlusion / roughness / metal maps linear, at quality 255 without
 * rate-distortion optimisation (ETC1S is weakest on independent channels). `--uastc-data` encodes the
 * linear maps as UASTC instead: much better quality, about 5× the size.
 *
 * Encoded files are cached in .cache/ktx2/ by source file, kind, size and codec, so a re-run (or another
 * set of the same texture at the same size) only copies.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { ddsInfo, decodeDds } from './dds.mjs';
import { ktxEnv } from './get-ktx.mjs';

export const SET_SIZES = { '1k': 1024, '2k': 2048, '4k': 4096 };
export const setDir = (set) => `tex-${set}`;

const ETC1S_COLOR = ['--encode', 'basis-lz', '--clevel', '2', '--qlevel', '192'];
const ETC1S_LINEAR = ['--encode', 'basis-lz', '--clevel', '2', '--qlevel', '255', '--no-endpoint-rdo', '--no-selector-rdo'];
const UASTC_LINEAR = ['--encode', 'uastc', '--uastc-quality', '1', '--uastc-rdo', '--uastc-rdo-l', '2', '--zstd', '18'];

/**
 * @param {{ ktx: string, sets: string[], cacheDir: string, uastcData?: boolean, jobs?: number }} o
 */
export function textureEncoder({ ktx, sets, cacheDir, uastcData = false, jobs = Math.max(2, Math.floor(os.cpus().length / 5)) }) {
  const threads = Math.max(1, Math.floor(os.cpus().length / jobs));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-assets-'));
  fs.mkdirSync(cacheDir, { recursive: true });
  const options = (kind) => (kind === 'color' ? ETC1S_COLOR : uastcData ? UASTC_LINEAR : ETC1S_LINEAR);
  let running = 0;
  const waiting = [];
  const slot = async () => {
    if (running >= jobs) await new Promise((r) => waiting.push(r));
    running++;
  };
  const release = () => {
    running--;
    waiting.shift()?.();
  };
  const run = (args) =>
    new Promise((resolve, reject) =>
      execFile(ktx, args, { env: ktxEnv(ktx), maxBuffer: 1 << 24 }, (err, _out, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve())),
    );
  let seq = 0;

  /**
   * Encodes one source image into every set under `outDir`. `kind`: color (sRGB base colour / emissive),
   * normal, or data (linear). Returns the report entry.
   */
  async function encode(src, outDir, name, kind) {
    const info = ddsInfo(src);
    const longest = Math.max(info.width, info.height);
    const stat = fs.statSync(src);
    const sizes = Object.fromEntries(sets.map((set) => [set, Math.min(SET_SIZES[set], longest)]));
    const key = (size) =>
      createHash('sha1').update(JSON.stringify([src, stat.size, stat.mtimeMs, kind, size, options(kind), 'v1'])).digest('hex');
    const cached = (size) => path.join(cacheDir, `${key(size)}.ktx2`);
    const missing = [...new Set(Object.values(sizes))].filter((size) => !fs.existsSync(cached(size)));
    if (missing.length) {
      await slot();
      try {
        const { rgba, w, h } = await decodeDds(src, Math.max(...missing));
        let alpha = false;
        if (kind === 'color') for (let i = 3; i < rgba.length && !alpha; i += 4) alpha = rgba[i] < 255;
        for (const size of missing) {
          const scale = Math.min(1, size / Math.max(w, h));
          let img = sharp(rgba, { raw: { width: w, height: h, channels: 4 } });
          if (scale < 1) img = img.resize(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), { kernel: 'lanczos3', fit: 'fill' });
          if (!alpha) img = img.removeAlpha();
          const png = path.join(tmp, `${seq++}.png`);
          await img.png({ compressionLevel: 0 }).toFile(png);
          const format = `R8G8B8${alpha ? 'A8' : ''}_${kind === 'color' ? 'SRGB' : 'UNORM'}`;
          const out = `${cached(size)}.${process.pid}.tmp`;
          await run(['create', '--format', format, '--assign-tf', kind === 'color' ? 'srgb' : 'linear', '--generate-mipmap',
            '--threads', String(threads), ...options(kind), png, out]);
          fs.renameSync(out, cached(size));
          fs.rmSync(png, { force: true });
        }
      } finally {
        release();
      }
    }
    const bytes = {};
    for (const set of sets) {
      const dest = path.join(outDir, setDir(set), `${name}.ktx2`);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(cached(sizes[set]), dest);
      bytes[set] = fs.statSync(dest).size;
    }
    return { format: info.format, source: `${info.width}x${info.height}`, kind, sizes, bytes };
  }

  return { encode, close: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}
