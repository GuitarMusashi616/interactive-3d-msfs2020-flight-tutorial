import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { EffectComposer, Outline } from '@react-three/postprocessing';
import { BlendFunction, KernelSize } from 'postprocessing';
import * as THREE from 'three';
import { currentStep, highlightActive, highlightTargets, useTrainer } from '../store';
import { cduControl, useNextCduKey } from '../ui/useNextCduKey';
import { isMobile } from '../mobile';
import type { OutlineEffect } from 'postprocessing';
import { cameraOutside, meshesOf, registry } from './registry';
import { drawnAgain, revealPickOnly } from './staticBatch';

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

/** Current-step target: pulsing screen-space outline (visible through occluders) + scene dimming. */
export function TargetHighlight() {
  const step = useTrainer(currentStep);
  const active = useTrainer(highlightActive);
  const clicked = useTrainer((s) => s.clickedTargets);
  const ready = useTrainer((s) => s.modelStatus === 'ready');
  const nextKey = useNextCduKey();
  const targets = useMemo(
    () => (nextKey ? [cduControl(nextKey)] : active && step && step.kind !== 'cdu' ? highlightTargets(step, clicked) : []),
    [active, step, clicked, nextKey],
  );
  const meshes = useMemo(() => (ready ? meshesOf(targets) : []), [targets, ready]);
  useEffect(() => revealPickOnly(meshes), [meshes]);
  // From outside the aircraft the x-ray outline would shine through the fuselage: hide it there.
  const [outside, setOutside] = useState(false);
  useFrame(({ camera }) => {
    const o = cameraOutside(camera);
    if (o !== outside) setOutside(o);
  });
  // No glow fill on the target: a cyan fill reads as the button's own lamp being lit (that then
  // "goes out" when clicked). The pulsing screen-space outline carries the highlight, and the real
  // button lamps (cockpitConfig lamps) follow the simulator.
  useDimming(meshes.length > 0 && !outside);

  // The effect first draws the whole cockpit again for a depth map, only to give covered edges another
  // colour. The outline shines through anyway, so that pass is left out: it doubles the draw calls.
  const outline = useCallback((e: OutlineEffect | null) => {
    if (e) (e as unknown as { depthPass: { render: () => void } }).depthPass.render = () => {};
  }, []);

  return (
    <EffectComposer multisampling={isMobile() ? 2 : 4} autoClear={false}>
      <Outline
        ref={outline}
        selection={outside ? [] : meshes}
        blendFunction={BlendFunction.SCREEN}
        visibleEdgeColor={0x22d3ee}
        hiddenEdgeColor={0x22d3ee}
        edgeStrength={8}
        pulseSpeed={0.6}
        kernelSize={KernelSize.SMALL}
        blur
        xRay
      />
    </EffectComposer>
  );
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

/** Smoothly dims environment + lights while a target is highlighted, so the glow stands out. */
function useDimming(on: boolean) {
  const level = useRef(1);
  useFrame(({ scene }, dt) => {
    const goal = on ? 0.5 : 1;
    if (Math.abs(level.current - goal) < 0.002) return;
    level.current += (goal - level.current) * Math.min(1, dt * 4);
    scene.environmentIntensity = level.current;
    scene.traverse((o) => {
      const l = o as THREE.Light;
      if (l.isLight) {
        l.userData.baseIntensity ??= l.intensity;
        l.intensity = l.userData.baseIntensity * level.current;
      }
    });
  });
}
