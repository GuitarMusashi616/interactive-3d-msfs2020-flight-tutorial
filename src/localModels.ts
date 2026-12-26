import { paintedPath } from './scene/liveryModel';
import * as THREE from 'three';
import { create } from 'zustand';
import { AIRCRAFT_IDS } from './aircraft';
import { useConfig, type AircraftId } from './config';
import { TEXTURE_SETS, useGraphics, type TextureSet } from './graphics';

type Entry = { path: string; size: number; hash: string };
declare const __AIRCRAFT_FILES__: Record<AircraftId, Entry[]>;
/** Texture sets (tex-1k/, tex-2k/, tex-4k/) the server has for each aircraft. */
declare const __TEXTURE_SETS__: Record<AircraftId, TextureSet[]>;
const base = `${import.meta.env.BASE_URL}assets-local/`;
// Keep logical paths for glTF relative references and existing browser cache entries.
declare const __R2_BASE__: string;
const remote = new Map<string, string>();
if (__R2_BASE__) {
  for (const id of AIRCRAFT_IDS) {
    for (const entry of __AIRCRAFT_FILES__[id]) remote.set(id + '/' + entry.path, __R2_BASE__ + entry.hash);
  }
}
const files = new Map<string, Blob>();
const urls = new Map<string, string>();
const hosted = !!__R2_BASE__ || import.meta.env.VITE_HOSTED === '1';
const storage = async () => {
  try { return await caches.open('aircraft-models-v1'); }
  catch { return undefined; }
};

type Status = 'checking' | 'idle' | 'downloading' | 'cached' | 'local' | 'session' | 'error';
type Model = { status: Status; progress: number };
const initial: Model = { status: 'checking', progress: 0 };
export const useModels = create<Record<AircraftId, Model>>(() => ({ cj4: initial, a320: initial, a380: initial, a310: initial, kingair: initial, tbm930: initial, b747: initial, c172: initial }));
function update(id: AircraftId, status: Status, progress = 0) {
  useModels.setState({ [id]: { status, progress } });
}

/**
 * Liveries made by setup-assets from the simulator's livery packages (the aircraft's own texture folders
 * and community packages): `assets-local/<id>/liveries.json` lists them, each with the textures it
 * replaces (by the model's image name) and, for some, extra parts (a decal model). The textures are in a
 * shared pool, liveries/tex-<set>/, in the same texture sets as the models.
 */
export interface Livery {
  id: string;
  name: string;
  by?: string;
  atcId?: string;
  package: string;
  /** Image name in the models (no extension) → pool texture name. */
  textures: Record<string, string>;
  /** Extra models, relative to liveries/ ("models/x.gltf"). */
  models?: string[];
}

const lists = new Map<AircraftId, Promise<Livery[]>>();
/** The liveries there are for an aircraft (none if it was built without them). */
export function liveriesOf(id: AircraftId): Promise<Livery[]> {
  let p = lists.get(id);
  if (!p) {
    p = fetchModelMeta<Livery[]>(id, 'liveries.json').then((l) => (Array.isArray(l) ? l : []), () => []);
    lists.set(id, p);
  }
  return p;
}

const paint = new Map<AircraftId, Livery>();
export const activeLivery = (id: AircraftId) => paint.get(id);

async function selectedLivery(id: AircraftId) {
  const chosen = useConfig.getState().liveries[id];
  return chosen ? (await liveriesOf(id)).find(l => l.id === chosen) : undefined;
}

export async function preparePaint(id: AircraftId) {
  const selected = await selectedLivery(id);
  if (selected) paint.set(id, selected);
  else paint.delete(id);
}

const setOf = (path: string) => /(?:^|\/)tex-(\w+)\//.exec(path)?.[1] as TextureSet | undefined;
/**
 * Parts loaded only when asked for (the cabin interior, liveries): not in an aircraft's download. On the
 * hosted site they are fetched when first used (the browser's cache keeps them).
 */
export const optionalPart = (path: string) => /^(cabin|liveries)[./-]|^liveries\.json$/.test(path);
/** Texture sets there are for an aircraft: in the folder picked on this computer, else on the server. */
export function textureSets(id: AircraftId): TextureSet[] {
  const local = new Set<TextureSet>();
  for (const key of files.keys()) if (key.startsWith(id + '/')) {
    const rel = key.slice(id.length + 1);
    const set = /^tex-(\w+)\//.exec(rel)?.[1] as TextureSet | undefined;
    if (set) local.add(set);
  }
  const sets = local.size && useModels.getState()[id].status === 'local' ? [...local] : __TEXTURE_SETS__[id] ?? [];
  return TEXTURE_SETS.filter((s) => sets.includes(s));
}
/** The texture set an aircraft loads: the graphics setting, or the nearest smaller (else larger) one there is. */
export function textureSetFor(id: AircraftId, wanted = useGraphics.getState().settings.textureSet): TextureSet {
  const sets = textureSets(id);
  const i = TEXTURE_SETS.indexOf(wanted);
  return [...sets].reverse().find((s) => TEXTURE_SETS.indexOf(s) <= i) ?? sets[0] ?? '1k';
}
/** The hosted files an aircraft needs: the models plus one texture set. */
const entriesFor = (id: AircraftId) => {
  const set = textureSetFor(id);
  return __AIRCRAFT_FILES__[id].filter((e) => { const s = setOf(e.path); return !optionalPart(e.path) && (!s || s === set); });
};
export const sizeMB = (id: AircraftId) => Math.ceil(entriesFor(id).reduce((n, e) => n + e.size, 0) / 1e6);

// Resolve replacements before both the hosted download and GLTFLoader's first transcode.
async function downloadEntries(id: AircraftId) {
  const selected = await selectedLivery(id);
  const paths = new Set(entriesFor(id).map(e => paintedPath(e.path, selected)));
  return __AIRCRAFT_FILES__[id].filter(e => paths.has(e.path));
}

THREE.DefaultLoadingManager.setURLModifier((url) => {
  if (!url.startsWith(base)) return url;
  const [path, query] = url.slice(base.length).split('?');
  const asked = decodeURIComponent(path);
  // The glTF files name the 1k textures: load the chosen set instead.
  const id = asked.split('/')[0] as AircraftId;
  const texture = paintedPath(asked.slice(id.length + 1), activeLivery(id));
  const rel = (id + '/' + texture).replace(/^([^/]+\/(?:[^/]+\/)*?)tex-\w+\//, `$1tex-${textureSetFor(id)}/`);
  const file = files.get(rel);
  if (!file && remote.has(rel)) return remote.get(rel)!;
  if (!file) return rel === asked ? url : base + rel.split('/').map(encodeURIComponent).join('/') + (query === undefined ? '' : '?' + query);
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
  if (status === 'cached') {
    try { localStorage.setItem(base + id + ':installed', '1'); } catch { /* optional */ }
  }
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
      lists.delete(id);
      install(id, folder, 'local');
      found.push(id);
    } catch { /* Skip incomplete aircraft in an otherwise usable folder. */ }
  }
  return found;
}

export async function fetchModelMeta<T>(id: AircraftId, name = 'meta.json'): Promise<T> {
  const file = files.get(id + '/' + name);
  if (file) return JSON.parse(await file.text());
  const response = await fetch(remote.get(id + '/' + name) ?? base + id + '/' + name);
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
    for (const entry of await downloadEntries(id)) {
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
    if (useModels.getState()[id].status === 'checking') {
      update(id, 'idle');
      try {
        if (localStorage.getItem(base + id + ':installed')) void download(id);
      } catch { /* The saved flight can still request its own missing files. */ }
    }
  }
}
for (const id of AIRCRAFT_IDS) void inspect(id);

export async function download(id: AircraftId) {
  if (!['idle', 'error'].includes(useModels.getState()[id].status)) return;
  update(id, 'downloading');
  // Request eviction protection where the browser can grant it without interrupting a flight.
  if (navigator.permissions && navigator.storage?.persist) {
    void navigator.permissions.query({ name: 'persistent-storage' as PermissionName })
      .then(p => p.state === 'granted' ? navigator.storage.persist() : false).catch(() => {});
  }
  const entries = await downloadEntries(id);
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
      const response = await fetch(remote.get(id + '/' + entry.path) ?? url, { signal: controller.signal });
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
      const current = new Set(__AIRCRAFT_FILES__[id].map(entry => new URL(key(id, entry), location.href).href));
      for (const request of await cache.keys())
        if (request.url.includes('/assets-local/' + id + '/') && !current.has(request.url)) await cache.delete(request);
    } catch { /* Cleanup is best effort. */ }
  } catch {
    controller.abort();
    update(id, 'error');
  }
}
