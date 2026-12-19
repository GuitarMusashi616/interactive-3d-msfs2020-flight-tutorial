import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { currentStep, useTrainer } from '../store';
import { controlBox, registry } from './registry';
import { PICK_LAYER } from './staticBatch';
import { DATA } from '../data/schema';
import { checkExpect, getSimState, useSim } from '../sim/sim';
import { entryHint, parseKeys } from '../sim/flow';
import { useConfig } from '../config';

/**
 * Dev-only helper on `window.__trainer` (alias `__cj4`) for debugging / automated checks:
 * `__trainer.project('ap.hdg')` → screen coordinates (CSS px, relative to the page) of a control.
 */
export function DevHook() {
  const { camera, gl, scene } = useThree();
  const controls = useThree((s) => s.controls) as unknown as { setLookAt: (...a: (number | boolean)[]) => Promise<void> } | null;
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const api = {
      store: useTrainer,
      sim: useSim,
      simState: getSimState,
      DATA,
      checkExpect,
      parseKeys,
      entryHint,
      currentStep: () => currentStep(useTrainer.getState()),
      registry,
      config: useConfig,
      /** The renderer, scene and camera (for performance checks: scripts/perf.mjs). */
      three: { gl, scene, camera },
      /** Names of the cockpit meshes under a screen pixel (nearest first). */
      pick(x: number, y: number) {
        const r = gl.domElement.getBoundingClientRect();
        const rc = new THREE.Raycaster();
        rc.layers.enable(PICK_LAYER);
        rc.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera);
        return rc.intersectObject(scene, true).slice(0, 6).map((i) => `${i.object.name}${i.object.visible ? '' : '(H)'} ${i.distance.toFixed(2)}`);
      },
      /** Jump the camera (orbit mode) to look from `pos` at `target`. */
      lookAt(pos: [number, number, number], target: [number, number, number]) {
        useTrainer.getState().setCameraMode('orbit');
        controls?.setLookAt(...pos, ...target, false);
      },
      /** Camera forward direction (to check look-around). */
      camDir() {
        const d = camera.getWorldDirection(new THREE.Vector3());
        return [d.x, d.y, d.z].map((v) => Math.round(v * 1000) / 1000);
      },
      /** First cockpit-model hits along a ray (to map the cabin: floor, walls, seats). */
      ray(origin: [number, number, number], dir: [number, number, number]) {
        const rc = new THREE.Raycaster(new THREE.Vector3(...origin), new THREE.Vector3(...dir).normalize());
        rc.layers.enable(PICK_LAYER);
        return rc
          .intersectObject(registry.root ?? scene, true)
          .filter((i) => i.object.visible)
          .slice(0, 3)
          .map((i) => `${i.object.name} @${i.distance.toFixed(2)}`);
      },
      /** Camera position (to check walking). */
      camPos() {
        return camera.position.toArray().map((v) => Math.round(v * 1000) / 1000);
      },
      /** Screen position of any glTF node's visible meshes. */
      projectNode(name: string) {
        let o = registry.byName.get(name) as THREE.Object3D | undefined;
        if (!o) registry.root?.traverse((m) => { if (!o && m.name === name) o = m; });
        if (!o) return null;
        const box = new THREE.Box3();
        o.updateWorldMatrix(true, true);
        o.traverse((m) => {
          if ((m as THREE.Mesh).isMesh && m.visible) box.expandByObject(m);
        });
        if (box.isEmpty()) box.setFromObject(o);
        const p = box.getCenter(new THREE.Vector3()).project(camera);
        const r = gl.domElement.getBoundingClientRect();
        return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
      },
      project(controlId: string) {
        const box = controlBox(controlId);
        if (!box) return null;
        const p = box.getCenter(new THREE.Vector3()).project(camera);
        const r = gl.domElement.getBoundingClientRect();
        return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height, onScreen: Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && p.z < 1 };
      },
    };
    const w = window as unknown as { __cj4: typeof api; __trainer: typeof api };
    w.__trainer = api;
    w.__cj4 = api;
  }, [camera, gl, scene, controls]);
  return null;
}
