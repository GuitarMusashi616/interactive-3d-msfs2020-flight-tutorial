// Publish immutable files first. Only switch the Pages catalog after the upload succeeds.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { resolveConfig } from 'vite';

process.env.PREPARE_ASSETS = process.env.VITE_HOSTED = '1';
await resolveConfig({}, 'build');
const catalog = JSON.parse(fs.readFileSync('.cache/aircraft.json', 'utf8'));
const objects = new Map();
for (const [id, entries] of Object.entries(catalog.manifests)) {
  for (const entry of entries) objects.set(entry.hash, 'assets-local/' + id + '/' + entry.path);
}
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const bucket = process.env.R2_BUCKET;
if (!account || !bucket) throw Error('Set CLOUDFLARE_ACCOUNT_ID and R2_BUCKET for the dedicated aircraft bucket');
const token = process.env.CLOUDFLARE_API_TOKEN || JSON.parse(execFileSync('npx',
  ['--yes', 'wrangler@4', 'auth', 'token', '--json'], { encoding: 'utf8', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } })).token;
const api = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/r2/buckets/' + bucket;
async function request(path, method = 'GET', data, type = 'application/json') {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(api + path, {
      method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': type },
      body: Buffer.isBuffer(data) ? data : JSON.stringify(data),
    });
    if (response.ok) return method === 'PUT' ? response.text() : response.json();
    if (attempt >= 5 || (response.status !== 429 && response.status < 500))
      throw Error(path + ' ' + response.status + ' ' + await response.text());
    await sleep(1000 * Number(response.headers.get('retry-after') || 2 ** (attempt + 1)));
  }
}
const domain = (await request('/domains/managed')).result;
if (!domain.enabled) throw Error('Enable public access on the dedicated R2 bucket first');
catalog.base = 'https://' + domain.domain + '/objects/';
const existing = new Set();
let cursor;
do {
  const query = new URLSearchParams({ prefix: 'objects/', per_page: '1000' });
  if (cursor) query.set('cursor', cursor);
  const page = await request('/objects?' + query);
  for (const object of page.result) existing.add(object.key);
  cursor = page.result_info?.cursor;
} while (cursor);
const pending = [...objects].filter(([hash]) => !existing.has('objects/' + hash));
console.log('Uploading', pending.length, 'of', objects.size, 'unique files');
const types = { gltf: 'model/gltf+json', json: 'application/json', ktx2: 'image/ktx2', txt: 'text/plain' };
let next = 0;
let done = 0;
let slot = Date.now();
async function worker() {
  while (next < pending.length) {
    const [hash, file] = pending[next++];
    // Pace requests across workers to stay below Cloudflare's management API quota.
    slot = Math.max(Date.now(), slot) + 275;
    await sleep(slot - Date.now());
    const data = fs.readFileSync(file);
    if (createHash('sha256').update(data).digest('hex') !== hash) throw Error('File changed during upload: ' + file);
    await request('/objects/objects/' + hash, 'PUT', data, types[file.split('.').pop()] || 'application/octet-stream');
    if (++done % 100 === 0) console.log(done, '/', pending.length);
  }
}
await Promise.all(Array.from({ length: 5 }, worker));
const origin = 'https://guitarmusashi616.github.io';
for (const entries of Object.values(catalog.manifests)) {
  const { hash } = entries.find(e => e.path === 'meta.json');
  const response = await fetch(catalog.base + hash, { headers: { Origin: origin } });
  if (!response.ok || !['*', origin].includes(response.headers.get('access-control-allow-origin')) ||
    createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex') !== hash)
    throw Error('Public download or CORS failed for ' + hash);
}
fs.writeFileSync('aircraft-catalog.json', JSON.stringify(catalog, null, 2) + '\n');
console.log('Verified metadata. Commit aircraft-catalog.json before deploying Pages.');
