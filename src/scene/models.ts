import { exteriorDecals } from './liveryModel';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { PROFILES } from '../aircraft';
import type { AircraftId } from '../config';
import { textureSetFor } from '../localModels';
import { registry } from './registry';

/**
 * Loading the aircraft models made by setup-assets: meshes compressed with meshoptimizer and KTX2
 * (Basis Universal) textures, transcoded in a worker to the GPU's own compressed format. The glTF names
 * the 1k textures; the loading manager's URL modifier (localModels.ts) loads the chosen texture set.
 */
let ktx2: KTX2Loader | null = null;
const loaded = new Set<string>();

/** A texture's data is dropped from main memory once it is on the GPU (it is never uploaded again). */
function freeAfterUpload(scene: THREE.Object3D) {
  scene.traverse((o) => {
    const mats = (o as THREE.Mesh).material;
    if (!mats) return;
    for (const m of Array.isArray(mats) ? mats : [mats])
      for (const v of Object.values(m)) {
        const t = v as THREE.CompressedTexture | null;
        if (t?.isCompressedTexture && !t.userData.freeing) {
          t.userData.freeing = true;
          t.onUpdate = () => void (t.mipmaps = []);
        }
      }
  });
}

/**
 * The 8-bit normals (octahedral, KHR_mesh_quantization) come as 3 components in 4 bytes. That is not a
 * vertex format Direct3D has (ANGLE converts such buffers, which cost 5–8 % of the frame rate), so they
 * are handed to WebGL as 4 components of the same bytes (the shader reads 3).
 */
function nativeNormals(scene: THREE.Object3D) {
  const done = new Map<THREE.InterleavedBuffer, THREE.BufferAttribute>();
  scene.traverse((o) => {
    const g = (o as THREE.Mesh).geometry;
    const n = g?.attributes.normal as THREE.InterleavedBufferAttribute | undefined;
    if (!n?.isInterleavedBufferAttribute || n.itemSize !== 3 || n.offset !== 0 || n.data.stride !== 4 || !(n.data.array instanceof Int8Array)) return;
    let flat = done.get(n.data);
    if (!flat) done.set(n.data, (flat = new THREE.BufferAttribute(n.data.array, 4, true)));
    g.setAttribute('normal', flat);
  });
}

/** A model file of an aircraft (without .gltf): cockpit, exterior, the optional cabin, or a livery's extra parts. */
export type ModelName = 'cockpit' | 'exterior' | 'cabin' | `liveries/models/${string}`;

/** The URL of an aircraft's model: the texture set is part of it, so another set is another cache entry. */
export function modelUrl(aircraft: AircraftId, name: ModelName): string {
  const set = textureSetFor(aircraft);
  return `${import.meta.env.BASE_URL}assets-local/${PROFILES[aircraft].assets}/${name}.gltf?v=${encodeURIComponent(registry.version)}&tex=${set}`;
}

/** The renderer each cached model was drawn with (its texture data was dropped after the upload to that one). */
const drawnWith = new Map<string, THREE.WebGLRenderer>();

/** useGLTF for an aircraft model. */
export function useModel(aircraft: AircraftId, name: ModelName) {
  const gl = useThree((s) => s.gl);
  const url = modelUrl(aircraft, name);
  // A new 3D view (Start new flight, a lost WebGL context, an aircraft flown before) has a renderer of its own,
  // which cannot upload textures whose data is gone: that model is loaded again.
  const owner = drawnWith.get(url);
  if (owner && owner !== gl) {
    useGLTF.clear(url);
    drawnWith.delete(url);
  }
  loaded.add(url);
  const gltf = useGLTF(url, false, false, (loader) => {
    if (!ktx2) {
      // Transcoding and mesh decoding run in workers, several at once (the A380 has ~320 textures).
      const cores = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
      ktx2 = new KTX2Loader().setWorkerLimit(cores).detectSupport(gl);
      MeshoptDecoder.useWorkers?.(Math.min(4, cores));
    }
    if (name.startsWith('liveries/models/')) loader.register(exteriorDecals);
    loader.setKTX2Loader(ktx2 as never);
    loader.setMeshoptDecoder(MeshoptDecoder);
  });
  drawnWith.set(url, gl);
  gltfs.set(gltf.scene, gltf);
  if (!gltf.scene.userData.freeing) {
    gltf.scene.userData.freeing = true;
    freeAfterUpload(gltf.scene);
    nativeNormals(gltf.scene);
  }
  return gltf;
}

const gltfs = new WeakMap<THREE.Object3D, ReturnType<typeof useGLTF>>();
/** The glTF a model's scene came from (its parser maps textures to image names). */
export const gltfOf = (scene: THREE.Object3D) => gltfs.get(scene) as unknown as { parser: { json: unknown; associations: Map<unknown, { textures?: number }> } } | undefined;

/** The shared KTX2 loader (made by the first model load). */
export const ktx2Loader = () => ktx2;

/** Forget the loaded models except those of `keep` (another texture set was chosen: free their memory). */
export function forgetModels(keep: (url: string) => boolean) {
  for (const url of loaded)
    if (!keep(url)) {
      useGLTF.clear(url);
      loaded.delete(url);
      drawnWith.delete(url);
    }
}
