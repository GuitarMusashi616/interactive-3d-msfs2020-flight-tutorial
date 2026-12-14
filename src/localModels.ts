/**
 * Models picked from the visitor's own disk ("Load my models"), for copies of the trainer that don't serve
 * `assets-local/` (the hosted one). The browser reads the files in place: nothing is uploaded. They last
 * until the page is reloaded.
 */
import * as THREE from 'three';
import { create } from 'zustand';
import { AIRCRAFT_IDS, PROFILES } from './aircraft';
import type { AircraftId } from './config';

const ASSETS_URL = `${import.meta.env.BASE_URL}assets-local/`;

/** Picked files by their path under assets-local/ ("cj4/textures/x.webp"). */
const files = new Map<string, File>();
const urls = new Map<string, string>();

/** `rev` changes on every successful pick, so availability is checked again. */
export const useLocalModels = create<{ rev: number }>(() => ({ rev: 0 }));

// three.js loaders (glTF, its .bin and textures) get a blob: URL for any file that was picked.
THREE.DefaultLoadingManager.setURLModifier((url) => {
  if (!url.startsWith(ASSETS_URL)) return url;
  const rel = decodeURIComponent(url.slice(ASSETS_URL.length).split('?')[0]);
  const file = files.get(rel);
  if (!file) return url;
  let blob = urls.get(rel);
  if (!blob) urls.set(rel, (blob = URL.createObjectURL(file)));
  return blob;
});

/**
 * Takes the files of a picked folder: `assets-local`, one aircraft folder inside it, or a folder above.
 * Returns the aircraft found.
 */
export function addLocalModels(picked: File[]): AircraftId[] {
  const paths = picked.map((f) => [f.webkitRelativePath || f.name, f] as const);
  const has = new Set(paths.map(([p]) => p));
  const found = AIRCRAFT_IDS.filter((id) => {
    const name = PROFILES[id].assets;
    const meta = paths.find(([p]) => {
      const dir = p.slice(0, -'/meta.json'.length);
      return p.endsWith('/meta.json') && dir.split('/').pop() === name && has.has(`${dir}/cockpit.gltf`);
    });
    if (!meta) return false;
    const prefix = meta[0].slice(0, -'meta.json'.length);
    for (const [rel, url] of urls) if (rel.startsWith(`${name}/`)) {
      URL.revokeObjectURL(url);
      urls.delete(rel);
    }
    for (const rel of files.keys()) if (rel.startsWith(`${name}/`)) files.delete(rel);
    for (const [p, file] of paths) if (p.startsWith(prefix)) files.set(`${name}/${p.slice(prefix.length)}`, file);
    return true;
  });
  if (found.length) useLocalModels.setState((s) => ({ rev: s.rev + 1 }));
  return found;
}

/** An aircraft's meta.json, from the picked folder or else the server. Rejects if there is neither. */
export async function fetchModelMeta<T>(id: AircraftId): Promise<T> {
  const rel = `${PROFILES[id].assets}/meta.json`;
  const file = files.get(rel);
  if (file) return JSON.parse(await file.text()) as T;
  const r = await fetch(ASSETS_URL + rel, { cache: 'no-store' });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as T;
}
