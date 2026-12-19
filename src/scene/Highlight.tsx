import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useTrainer } from '../store';
import { registry } from './registry';
import { drawnAgain } from './staticBatch';

/**
 * Adds a glow "skin" to each mesh: a child mesh that shares the geometry and draws with an additive
 * material. The original (shared) materials are never touched, so highlights can't leak.
 */
function useGlowOverlay(meshes: THREE.Mesh[], color: string, pulse: boolean, baseOpacity = 0.55) {
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: baseOpacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: false,
      }),
    [color, baseOpacity],
  );
  useEffect(() => {
    const overlays = meshes.map((m) => {
      const o = new THREE.Mesh(m.geometry, material);
      o.name = '__glow';
      o.raycast = () => {};
      o.renderOrder = 10;
      m.add(o);
      drawnAgain(m);
      o.updateMatrixWorld(true);
      return o;
    });
    return () => overlays.forEach((o) => o.removeFromParent());
  }, [meshes, material]);
  useEffect(() => () => material.dispose(), [material]);
  useFrame(({ clock }) => {
    if (pulse) material.opacity = baseOpacity * (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(clock.elapsedTime * 4)));
  });
}

/** Inspector: orange glow on the hovered node, yellow on the last clicked one. */
export function InspectorHighlight() {
  const hovered = useTrainer((s) => s.hovered?.nodeName);
  const inspected = useTrainer((s) => s.inspected?.nodeName);
  const collect = (name?: string) => {
    const out: THREE.Mesh[] = [];
    if (name)
      registry.byName.get(name)?.traverse((m) => {
        if ((m as THREE.Mesh).isMesh && m.name !== '__glow' && m.visible && !m.userData.hitbox) out.push(m as THREE.Mesh);
      });
    return out;
  };
  const hov = useMemo(() => collect(hovered), [hovered]);
  const ins = useMemo(() => collect(inspected), [inspected]);
  useGlowOverlay(hov, '#ff9f1c', false, 0.6);
  useGlowOverlay(ins, '#ffd166', true, 0.5);
  return null;
}

