import { Suspense, useEffect, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Environment, Lightformer, PerformanceMonitor, useProgress } from '@react-three/drei';
import * as THREE from 'three';
import { useTrainer } from '../store';
import { CameraRig } from './CameraRig';
import { Cockpit } from './Cockpit';
import { InspectorHighlight, TargetHighlight } from './Highlight';
import { StepCallout, StepLabel } from './StepLabel';
import { DevHook } from './DevHook';
import { Sky } from './Sky';
import { SimDriver } from './SimDriver';
import { Exterior } from './Exterior';
import { registry } from './registry';
import { TouchRig } from './TouchRig';
import { useMobile } from '../mobile';
import { PROFILES } from '../aircraft';
import type { AircraftId } from '../config';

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
 * Lowers the render resolution step by step (never below 1 px per CSS px) while the frame rate stays
 * low. It starts a few seconds after loading, whose hiccups say nothing about the graphics card.
 */
function AdaptiveResolution({ onSlow }: { onSlow: () => void }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOn(true), 5000);
    return () => clearTimeout(t);
  }, []);
  return on ? <PerformanceMonitor bounds={() => [45, 60]} onDecline={onSlow} /> : null;
}

/** The 3D view of one aircraft; `rev` changes when a new flight is set up (new route scenery). */
export function Scene({ aircraft, rev }: { aircraft: AircraftId; rev: number }) {
  const status = useTrainer((s) => s.modelStatus);
  const inspector = useTrainer((s) => s.inspector);
  const mobile = useMobile();
  // Phones load the exterior model only once it is asked for (memory).
  const exterior = useTrainer((s) => s.exteriorAvailable && (!mobile || s.exteriorRequest > 0));
  const [maxDpr, setMaxDpr] = useState(mobile ? 1.75 : 2);
  return (
    // Right mouse is the look-around button: no browser context menu over the 3D view.
    <div className={`scene ${inspector ? 'inspecting' : ''}`} onContextMenu={(e) => e.preventDefault()}>
      <Canvas
        camera={{ fov: 55, near: 0.01, far: 200, position: registry.eye.toArray() }}
        // No antialias here: the post-processing composer multisamples its own buffer.
        gl={{ antialias: false, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
        dpr={[1, maxDpr]}
      >
        <hemisphereLight args={['#dbe9ff', '#3a3530', 0.6]} />
        <directionalLight position={[2, 6, 10]} intensity={1.6} />
        <directionalLight position={[-3, 3, -4]} intensity={0.4} />
        {/* Local studio-style environment for reflections: no network fetch for an HDRI. */}
        <Environment resolution={128} frames={1} background={false}>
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
        <TargetHighlight />
        <CameraRig mobile={mobile} />
        {mobile && <TouchRig />}
        <DevHook />
        {status === 'ready' && <AdaptiveResolution onSlow={() => setMaxDpr((d) => Math.max(1, Math.min(d, window.devicePixelRatio) - 0.25))} />}
      </Canvas>
      {!mobile && <StepCallout />}
      {status === 'loading' && <Loader aircraft={aircraft} />}
    </div>
  );
}
