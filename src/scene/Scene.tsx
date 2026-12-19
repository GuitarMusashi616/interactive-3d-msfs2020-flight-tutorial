import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Environment, Lightformer, useProgress } from '@react-three/drei';
import * as THREE from 'three';
import { useTrainer } from '../store';
import { CameraRig } from './CameraRig';
import { Cockpit } from './Cockpit';
import { InspectorHighlight } from './Highlight';
import { StepCallout, StepLabel } from './StepLabel';
import { Sky } from './Sky';
import { SimDriver } from './SimDriver';
import { Exterior } from './Exterior';
import { registry } from './registry';
import { TouchRig } from './TouchRig';
import { useMobile } from '../mobile';
import { useGraphics } from '../graphics';
import { PROFILES } from '../aircraft';
import type { AircraftId } from '../config';

// Loaded on their own: the outline brings the postprocessing library; the dev hook is for development only.
const TargetHighlight = lazy(() => import('./TargetHighlight'));
const DevHook = import.meta.env.DEV ? lazy(() => import('./DevHook').then((m) => ({ default: m.DevHook }))) : () => null;

function Loader({ aircraft }: { aircraft: AircraftId }) {
  const { progress, item } = useProgress();
  return (
    <div className="scene-overlay">
      <div>
        Loading {PROFILES[aircraft].short} cockpit… {progress.toFixed(0)}%
      </div>
      <div className="muted small">{item?.split('/').pop()}</div>
    </div>
  );
}

/**
 * Adjusts the render resolution within the graphics tier: from the tier's pixel ratio (`top`) down to
 * `floor`. A step down is tried while the frame rate stays low, and kept only if it helps: a step that does
 * not raise the frame rate by 10 % is undone, and no more are tried for a minute (a slow frame is not
 * always a slow GPU: the display-upload stall was not). While the frame rate is high it steps back up.
 * It starts a few seconds after loading, whose hiccups say nothing about the graphics card.
 */
function AdaptiveResolution({ dpr, top, floor, setDpr }: { dpr: number; top: number; floor: number; setDpr: (d: number) => void }) {
  const w = useRef({ t: 0, frames: 0, start: performance.now() + 5000, tried: null as null | { from: number; fps: number }, quietUntil: 0 });
  useFrame(() => {
    const m = w.current;
    const now = performance.now();
    if (now < m.start || now < m.quietUntil) return;
    m.frames++;
    if (now - m.start < 2000) return;
    const fps = (m.frames * 1000) / (now - m.start);
    m.frames = 0;
    m.start = now;
    if (m.tried) {
      // The last step down: kept if it gave at least 10 % more frames, else undone.
      if (fps < m.tried.fps * 1.1) {
        setDpr(m.tried.from);
        m.quietUntil = now + 60000;
        m.start = m.quietUntil;
      }
      m.tried = null;
      return;
    }
    const lower = Math.max(floor, dpr - 0.25);
    if (fps < 45 && lower < dpr) {
      m.tried = { from: dpr, fps };
      setDpr(lower);
    } else if (fps > 100 && dpr < top) setDpr(Math.min(top, dpr + 0.25));
  });
  return null;
}

const allLayers = (o: THREE.Object3D | null) => o?.layers.enableAll();

/** The 3D view of one aircraft; `rev` changes when a new flight is set up (new route scenery). */
export function Scene({ aircraft, rev }: { aircraft: AircraftId; rev: number }) {
  const status = useTrainer((s) => s.modelStatus);
  const inspector = useTrainer((s) => s.inspector);
  const mobile = useMobile();
  // Phones load the exterior model only once it is asked for (memory).
  const exterior = useTrainer((s) => s.exteriorAvailable && (!mobile || s.exteriorRequest > 0));
  // Resolution: the tier's pixel ratio, adjusted within it by AdaptiveResolution.
  const renderScale = useGraphics((s) => s.settings.renderScale);
  const maxDpr = useGraphics((s) => s.settings.maxDpr);
  const envMapSize = useGraphics((s) => s.settings.envMapSize);
  const top = Math.max(0.5, Math.min(window.devicePixelRatio || 1, maxDpr) * renderScale);
  const floor = Math.min(top, Math.max(0.5, renderScale));
  const [dpr, setDpr] = useState(top);
  useEffect(() => setDpr(top), [top]);
  return (
    // Right mouse is the look-around button: no browser context menu over the 3D view.
    <div className={`scene ${inspector ? 'inspecting' : ''}`} onContextMenu={(e) => e.preventDefault()}>
      <Canvas
        camera={{ fov: 55, near: 0.01, far: 200, position: registry.eye.toArray() }}
        // No antialias here: the post-processing composer multisamples its own buffer.
        gl={{ antialias: false, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
        dpr={dpr}
      >
        {/* On every layer: the outline effect draws with the camera on its own layer, and a pass that
            finds other lights makes three.js set up every lit material again (twice a frame). */}
        <hemisphereLight ref={allLayers} args={['#dbe9ff', '#3a3530', 0.6]} />
        <directionalLight ref={allLayers} position={[2, 6, 10]} intensity={1.6} />
        <directionalLight ref={allLayers} position={[-3, 3, -4]} intensity={0.4} />
        {/* Local studio-style environment for reflections: no network fetch for an HDRI. */}
        <Environment key={envMapSize} resolution={envMapSize} frames={1} background={false}>
          <Lightformer form="rect" intensity={2.5} position={[0, 4, 8]} scale={[10, 4, 1]} />
          <Lightformer form="rect" intensity={1.2} position={[-6, 2, 2]} rotation-y={Math.PI / 2} scale={[8, 3, 1]} />
          <Lightformer form="rect" intensity={1.2} position={[6, 2, 2]} rotation-y={-Math.PI / 2} scale={[8, 3, 1]} />
          <Lightformer form="rect" intensity={0.6} position={[0, -3, 3]} rotation-x={Math.PI / 2} scale={[10, 10, 1]} />
        </Environment>
        <Sky key={rev} />
        <SimDriver />
        <Suspense fallback={null}>
          <Cockpit aircraft={aircraft} />
          <StepLabel />
          <InspectorHighlight />
        </Suspense>
        {/* Separate boundary: the cockpit appears without waiting for the exterior. */}
        <Suspense fallback={null}>{exterior && <Exterior aircraft={aircraft} />}</Suspense>
        <Suspense fallback={null}>
          <TargetHighlight />
        </Suspense>
        <CameraRig mobile={mobile} />
        {mobile && <TouchRig />}
        <Suspense fallback={null}>
          <DevHook />
        </Suspense>
        {status === 'ready' && <AdaptiveResolution dpr={dpr} top={top} floor={floor} setDpr={setDpr} />}
      </Canvas>
      {!mobile && <StepCallout />}
      {status === 'loading' && <Loader aircraft={aircraft} />}
    </div>
  );
}
