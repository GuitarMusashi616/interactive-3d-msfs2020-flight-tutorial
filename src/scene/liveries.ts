import { createElement, Suspense, useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { PROFILES } from '../aircraft';
import { definitionOf } from '../aircraft/definitions';
import { useConfig, type AircraftId } from '../config';
import { fetchModelMeta } from '../localModels';
import { gltfOf, ktx2Loader, modelUrl, useModel, type ModelName } from './models';
import { prepareExterior } from './Exterior';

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

/** The chosen livery of an aircraft, once its list has loaded (null: the model's own paint). */
export function useChosenLivery(id: AircraftId): Livery | null {
  const chosen = useConfig((s) => s.liveries[id] ?? '');
  const [livery, setLivery] = useState<Livery | null>(null);
  useEffect(() => {
    let live = true;
    if (!chosen) setLivery(null);
    else void liveriesOf(id).then((l) => live && setLivery(l.find((x) => x.id === chosen) ?? null));
    return () => void (live = false);
  }, [id, chosen]);
  return livery;
}

const SLOTS = ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap'] as const;
type Slot = (typeof SLOTS)[number];
type Use = { mat: THREE.MeshStandardMaterial; slot: Slot; original: THREE.Texture };

/** Every texture use in a loaded glTF scene, by its image's name. */
function textureUses(scene: THREE.Object3D, gltf: { parser: { json: GltfJson; associations: Map<unknown, { textures?: number }> } }) {
  const cached = scene.userData.textureUses as Map<string, Use[]> | undefined;
  if (cached) return cached;
  const { json, associations } = gltf.parser;
  const nameOf = (t: THREE.Texture) => {
    const i = associations.get(t)?.textures;
    if (i === undefined) return null;
    const def = json.textures?.[i];
    const src = def?.extensions?.KHR_texture_basisu?.source ?? def?.source;
    const uri = src === undefined ? undefined : json.images?.[src]?.uri;
    return uri ? decodeURIComponent(uri).split('/').pop()!.replace(/\.\w+$/, '').toLowerCase() : null;
  };
  const out = new Map<string, Use[]>();
  const seen = new Set<string>();
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const mat of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[])
      for (const slot of SLOTS) {
        const t = mat[slot];
        const key = `${mat.uuid}:${slot}`;
        if (!t || seen.has(key)) continue;
        seen.add(key);
        const name = nameOf(t);
        if (!name) continue;
        const list = out.get(name) ?? [];
        list.push({ mat, slot, original: t });
        out.set(name, list);
      }
  });
  scene.userData.textureUses = out;
  return out;
}

interface GltfJson {
  textures?: { source?: number; extensions?: { KHR_texture_basisu?: { source?: number } } }[];
  images?: { uri?: string }[];
}

/**
 * Paints a loaded model (cockpit, exterior or cabin) in the aircraft's chosen livery: its textures replace
 * the model's own where the image names match. Choosing another livery (or none) puts the originals back.
 */
export function useLivery(aircraft: AircraftId, scene: THREE.Object3D) {
  const livery = useChosenLivery(aircraft);
  useEffect(() => {
    if (!livery || !Object.keys(livery.textures).length) return;
    const gltf = gltfOf(scene) as Parameters<typeof textureUses>[1] | undefined;
    const loader = ktx2Loader();
    if (!gltf || !loader) return;
    const uses = textureUses(scene, gltf);
    const base = `${import.meta.env.BASE_URL}assets-local/${PROFILES[aircraft].assets}/liveries/tex-1k/`;
    const loaded = new Set<THREE.Texture>();
    const applied: Use[] = [];
    let live = true;
    // Bound concurrent transcodes and uploads when the exterior first appears.
    const pending = Object.entries(livery.textures).filter(([image]) => uses.has(image.toLowerCase()));
    const next = () => {
      const entry = live && pending.pop();
      if (!entry) return;
      const [image, pooled] = entry;
      const targets = uses.get(image.toLowerCase());
      if (!targets?.length) return;
      loader.load(
        base + encodeURIComponent(pooled) + '.ktx2',
        (tex) => {
          if (!live) return void tex.dispose();
          loaded.add(tex);
          for (const u of targets) {
            // One copy per sampler setting (they share the GPU data).
            const t = u.original.channel === tex.channel && u.original.wrapS === tex.wrapS ? tex : tex.clone();
            loaded.add(t);
            // Like the base model, this paint is loaded afresh for a new renderer.
            t.onUpdate = () => { t.mipmaps = []; };
            t.colorSpace = u.original.colorSpace;
            t.wrapS = u.original.wrapS;
            t.wrapT = u.original.wrapT;
            t.channel = u.original.channel;
            t.flipY = u.original.flipY;
            t.anisotropy = u.original.anisotropy;
            t.needsUpdate = true;
            u.mat[u.slot] = t;
            u.mat.needsUpdate = true;
            applied.push(u);
          }
          next();
        },
        undefined,
        () => {
          console.warn(`livery ${livery.id}: no texture ${pooled}`);
          next();
        },
      );
    };
    next();
    next();
    return () => {
      live = false;
      for (const u of applied) {
        u.mat[u.slot] = u.original;
        u.mat.needsUpdate = true;
      }
      for (const t of loaded) t.dispose();
    };
  }, [aircraft, scene, livery]);
}

/** One extra livery model (e.g. a decal layer), in the exterior's frame. */
function LiveryPart({ aircraft, name, parent }: { aircraft: AircraftId; name: ModelName; parent: THREE.Object3D }) {
  const gltf = useModel(aircraft, name);
  const part = useMemo(() => {
    prepareExterior(gltf.scene, definitionOf(aircraft).exterior);
    return gltf.scene;
  }, [gltf.scene, aircraft]);
  useEffect(() => {
    parent.add(part);
    return () => void parent.remove(part);
  }, [parent, part]);
  return null;
}

/** The chosen livery's extra models, added to the exterior. */
export function LiveryParts({ aircraft, parent }: { aircraft: AircraftId; parent: THREE.Object3D }) {
  const livery = useChosenLivery(aircraft);
  const names = (livery?.models ?? []).map((m) => `liveries/${m.replace(/\.gltf$/, '')}` as ModelName);
  useEffect(
    () => () => {
      for (const n of names) useGLTF.clear(modelUrl(aircraft, n));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [aircraft, names.join('|')],
  );
  return createElement(
    Suspense,
    { fallback: null },
    names.map((name) => createElement(LiveryPart, { key: name, aircraft, name, parent })),
  );
}
