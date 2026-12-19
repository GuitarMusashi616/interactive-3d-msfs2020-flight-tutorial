import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, N8AO, Outline } from '@react-three/postprocessing';
import { BlendFunction, KernelSize } from 'postprocessing';
import * as THREE from 'three';
import type { OutlineEffect } from 'postprocessing';
import { currentStep, highlightActive, highlightTargets, useTrainer } from '../store';
import { cduControl, useNextCduKey } from '../ui/useNextCduKey';
import { useGraphics } from '../graphics';
import { cameraOutside, meshesOf } from './registry';
import { revealPickOnly } from './staticBatch';

/**
 * The current step's target outline and the post-processing composer it needs (loaded on its own: the
 * postprocessing library is a large part of the code).
 */
/** Current-step target: pulsing screen-space outline (visible through occluders) + scene dimming. */
export function TargetHighlight() {
  const step = useTrainer(currentStep);
  const active = useTrainer(highlightActive);
  const clicked = useTrainer((s) => s.clickedTargets);
  const ready = useTrainer((s) => s.modelStatus === 'ready');
  const nextKey = useNextCduKey();
  // At most what the GPU supports (a larger sample count leaves the picture blank on some drivers).
  const maxSamples = useThree((s) => s.gl.capabilities.maxSamples);
  const msaa = Math.min(useGraphics((s) => s.settings.msaa), maxSamples);
  // Plan phase 7: bloom on lamps and screens, ambient occlusion (both off below Ultra by default).
  const bloom = useGraphics((s) => s.settings.bloom);
  const ao = useGraphics((s) => s.settings.ao);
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
    <EffectComposer multisampling={msaa} autoClear={false}>
      {/* Cockpit scale (metres): a short radius, so only creases and corners darken. Half resolution. */}
      {ao && <N8AO aoRadius={0.12} distanceFalloff={0.5} intensity={2} halfRes quality="performance" />}
      {/* Only what is brighter than the lit panels glows: lamp legends and display pixels. */}
      {bloom && <Bloom mipmapBlur luminanceThreshold={0.9} luminanceSmoothing={0.15} intensity={0.5} />}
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

export default TargetHighlight;
