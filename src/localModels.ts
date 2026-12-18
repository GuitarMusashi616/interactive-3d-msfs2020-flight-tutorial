import * as THREE from 'three';
import { create } from 'zustand';
import { AIRCRAFT_IDS } from './aircraft';
import type { AircraftId } from './config';

type Entry = { path: string; size: number; hash: string };
declare const __AIRCRAFT_FILES__: Record<AircraftId, Entry[]>;
const base = `${import.meta.env.BASE_URL}assets-local/`;
const files = new Map<string, Blob>();
const urls = new Map<string, string>();
const hosted = import.meta.env.VITE_HOSTED === '1';
const storage = async () => {
  try { return await caches.open('aircraft-models-v1'); }
  catch { return undefined; }
};

type Status = 'checking' | 'idle' | 'downloading' | 'cached' | 'local' | 'session' | 'error';
type Model = { status: Status; progress: number };
const initial: Model = { status: 'checking', progress: 0 };
export const useModels = create<Record<AircraftId, Model>>(() => ({ cj4: initial, a320: initial, a380: initial }));
function update(id: AircraftId, status: Status, progress = 0) {
  useModels.setState({ [id]: { status, progress } });
}
export const sizeMB = (id: AircraftId) => Math.ceil(__AIRCRAFT_FILES__[id].reduce((n, e) => n + e.size, 0) / 1e6);

THREE.DefaultLoadingManager.setURLModifier((url) => {
  if (!url.startsWith(base)) return url;
  const rel = decodeURIComponent(url.slice(base.length).split('?')[0]);
  const file = files.get(rel);
  if (!file) return url;
  let blob = urls.get(rel);
  if (!blob) urls.set(rel, (blob = URL.createObjectURL(file)));
  return blob;
});

function install(id: AircraftId, folder: Map<string, Blob>, status: Status) {
  for (const key of files.keys()) if (key.startsWith(id + '/')) {
    const url = urls.get(key);
    if (url) URL.revokeObjectURL(url);
    urls.delete(key);
    files.delete(key);
  }
  for (const [path, file] of folder) files.set(id + '/' + path, file);
  update(id, status, 100);
}

export async function addLocalModels(picked: File[]) {
  const found: AircraftId[] = [];
  for (const id of AIRCRAFT_IDS) {
    const meta = picked.find(f => f.webkitRelativePath.endsWith(id + '/meta.json') &&
      f.webkitRelativePath.split('/').at(-2) === id);
    if (!meta) continue;
    const prefix = meta.webkitRelativePath.slice(0, -'meta.json'.length);
    const folder = new Map(picked.filter(f => f.webkitRelativePath.startsWith(prefix))
      .map(f => [f.webkitRelativePath.slice(prefix.length), f]));
    try {
      const info = JSON.parse(await meta.text());
      if (info.pilotCamera.eye.length !== 3) continue;
      for (const name of info.exterior ? ['cockpit', 'exterior'] : ['cockpit']) {
        const gltf = JSON.parse(await folder.get(name + '.gltf')!.text());
        for (const { uri } of gltf.buffers)
          if (uri && !uri.startsWith('data:') && !folder.has(decodeURIComponent(uri))) throw Error(uri);
      }
      install(id, folder, 'local');
      found.push(id);
    } catch { /* Skip incomplete aircraft in an otherwise usable folder. */ }
  }
  return found;
}

export async function fetchModelMeta<T>(id: AircraftId): Promise<T> {
  const file = files.get(id + '/meta.json');
  if (file) return JSON.parse(await file.text());
  const response = await fetch(base + id + '/meta.json');
  if (!response.ok) throw Error(String(response.status));
  return response.json();
}

const key = (id: AircraftId, entry: Entry) => base + id + '/' + entry.path + '?v=' + entry.hash;

// Restore complete folders only. Older deployments used plain paths as cache keys.
async function inspect(id: AircraftId) {
  try {
    if (!hosted) {
      await fetchModelMeta(id);
      if (useModels.getState()[id].status === 'checking') update(id, 'local', 100);
      return;
    }
    const cache = await storage();
    if (!cache) return;
    const folder = new Map<string, Blob>();
    for (const entry of __AIRCRAFT_FILES__[id]) {
      const url = key(id, entry);
      const current = await cache.match(url);
      const old = url.split('?')[0];
      const response = current ?? await cache.match(old);
      if (!response) return;
      const blob = await response.blob();
      if (blob.size !== entry.size) return;
      if (!current) {
        const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
        if (Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') !== entry.hash) return;
        await cache.put(url, new Response(blob));
        await cache.delete(old);
      }
      folder.set(entry.path, blob);
    }
    if (useModels.getState()[id].status === 'checking') install(id, folder, 'cached');
  } catch { /* Cache access may be restricted by browser settings. */ }
  finally {
    if (useModels.getState()[id].status === 'checking') update(id, 'idle');
  }
}
for (const id of AIRCRAFT_IDS) void inspect(id);

export async function download(id: AircraftId) {
  if (!['idle', 'error'].includes(useModels.getState()[id].status)) return;
  update(id, 'downloading');
  const entries = __AIRCRAFT_FILES__[id];
  const total = entries.reduce((sum, entry) => sum + entry.size, 0);
  const folder = new Map<string, Blob>();
  const cache = await storage();
  let persistent = !!cache;
  let next = 0;
  let bytes = 0;
  const controller = new AbortController();
  function advance(count: number) {
    bytes += count;
    const percent = Math.min(99, Math.floor(bytes * 100 / total));
    if (!controller.signal.aborted && useModels.getState()[id].progress !== percent)
      update(id, 'downloading', percent);
  }
  async function worker() {
    while (next < entries.length && !controller.signal.aborted) {
      const entry = entries[next++];
      const url = key(id, entry);
      const cached = await cache?.match(url);
      if (cached) {
        const blob = await cached.blob();
        if (blob.size === entry.size) {
          folder.set(entry.path, blob);
          advance(blob.size);
          continue;
        }
      }
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok || !response.body) throw Error(entry.path);
      const reader = response.body.getReader();
      const chunks: BlobPart[] = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        advance(value.length);
      }
      const blob = new Blob(chunks, { type: response.headers.get('content-type') ?? '' });
      if (blob.size !== entry.size) throw Error(entry.path);
      folder.set(entry.path, blob);
      if (persistent) {
        try { await cache!.put(url, new Response(blob)); }
        catch { persistent = false; }
      }
    }
  }
  try {
    if (!total) throw Error('No hosted assets');
    await Promise.all(Array.from({ length: 5 }, worker));
    install(id, folder, persistent ? 'cached' : 'session');
    // Drop copies left over from earlier deployments of this aircraft.
    if (cache) try {
      const current = new Set(entries.map(entry => new URL(key(id, entry), location.href).href));
      for (const request of await cache.keys())
        if (request.url.includes('/assets-local/' + id + '/') && !current.has(request.url)) await cache.delete(request);
    } catch { /* Cleanup is best effort. */ }
  } catch {
    controller.abort();
    update(id, 'error');
  }
}
