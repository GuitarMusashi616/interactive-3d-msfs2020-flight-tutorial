#!/usr/bin/env node
/**
 * Downloads the Khronos KTX-Software command line tools (the `ktx` encoder that setup-assets uses for
 * KTX2 / Basis Universal textures) into .tools/ktx/, for Linux x86-64 (WSL included). The release is
 * pinned and its SHA-256 checked. Elsewhere install KTX-Software 4.4 yourself and set KTX=/path/to/ktx.
 *   npm run setup-ktx
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const VERSION = '4.4.2';
const URL = `https://github.com/KhronosGroup/KTX-Software/releases/download/v${VERSION}/KTX-Software-${VERSION}-Linux-x86_64.deb`;
const SHA256 = 'ca635ed489d8bf54fac8d7687056c651193de0740830a7738cc034adc63e3027';
export const KTX_DIR = path.resolve(import.meta.dirname, '../../.tools/ktx');
export const KTX_BIN = path.join(KTX_DIR, 'usr/bin/ktx');

/** The `ktx` tool to use: $KTX, then .tools/ktx, then `ktx` on the PATH (null if none works). */
export function findKtx() {
  for (const bin of [process.env.KTX, KTX_BIN, 'ktx'].filter(Boolean)) {
    try {
      const v = execFileSync(bin, ['--version'], { encoding: 'utf8', env: ktxEnv(bin) });
      if (/v4\./.test(v)) return bin;
    } catch {
      /* not there */
    }
  }
  return null;
}

/** The environment to run `bin` in (the downloaded copy keeps its library next to it). */
export function ktxEnv(bin) {
  if (bin !== KTX_BIN) return process.env;
  const lib = path.join(KTX_DIR, 'usr/lib');
  return { ...process.env, LD_LIBRARY_PATH: [lib, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') };
}

async function main() {
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    console.error(`No download for ${process.platform}-${process.arch}: install KTX-Software ${VERSION} (https://github.com/KhronosGroup/KTX-Software/releases) and set KTX to its ktx binary.`);
    process.exit(1);
  }
  console.log(`Downloading KTX-Software ${VERSION}…`);
  const res = await fetch(URL);
  if (!res.ok) throw new Error(`${res.status} ${URL}`);
  const deb = Buffer.from(await res.arrayBuffer());
  const hash = createHash('sha256').update(deb).digest('hex');
  if (hash !== SHA256) throw new Error(`SHA-256 mismatch: got ${hash}, expected ${SHA256}`);
  // A .deb is an `ar` archive; the files are in data.tar.gz.
  let data = null;
  for (let i = 8; i < deb.length; ) {
    const name = deb.toString('latin1', i, i + 16).trim();
    const size = Number(deb.toString('latin1', i + 48, i + 58).trim());
    if (name.startsWith('data.tar.gz')) data = deb.subarray(i + 60, i + 60 + size);
    i += 60 + size + (size & 1);
  }
  if (!data) throw new Error('data.tar.gz not found in the package');
  fs.rmSync(KTX_DIR, { recursive: true, force: true });
  fs.mkdirSync(KTX_DIR, { recursive: true });
  execFileSync('tar', ['-x', '-C', KTX_DIR], { input: zlib.gunzipSync(data) });
  const bin = findKtx();
  if (bin !== KTX_BIN) throw new Error('The downloaded ktx does not run.');
  console.log(`Installed ${execFileSync(KTX_BIN, ['--version'], { encoding: 'utf8', env: ktxEnv(KTX_BIN) }).trim()} in ${path.relative(process.cwd(), KTX_DIR)}/.`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
