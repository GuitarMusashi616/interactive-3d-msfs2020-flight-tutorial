import { CabinMenu } from './CabinLife';
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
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
import { Cabin } from './Cabin';
import { useConfig } from '../config';
import { registry } from './registry';
import { TouchRig } from './TouchRig';
import { useMobile } from '../mobile';
import { useGraphics } from '../graphics';
import { PROFILES } from '../aircraft';
import type { AircraftId } from '../config';

// Loaded on their own: the outline brings the postprocessing library; the dev hook is for development only.
const TargetHighlight = lazy(() => import('./TargetHighlight'));
const DevHook = import.meta.env.DEV ? lazy(() => import('./DevHook').then((m) => ({ default: m.DevHook }))) : () => null;

/** An optional part that fails to load (e.g. a cabin that was not built) is simply left out. */
class Optional extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.warn('optional model part not loaded:', e);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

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

/**
 * Sun shadows (graphics setting `shadows`, plan phase 7): the main light casts a shadow map over the
 * cockpit only (the exterior keeps its ground shadow). While on, the light comes in through the windshield
 * (from ahead and above) instead of from behind, where the roof would put the whole panel in shadow. The
 * cockpit hardly moves, so the map is redrawn every 8th frame rather than every frame. Glass casts none.
 */
function SunShadows({ light }: { light: React.RefObject<THREE.DirectionalLight | null> }) {
  const on = useGraphics((s) => s.settings.shadows);
  const ready = useTrainer((s) => s.modelStatus === 'ready');
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const l = light.current;
    const root = registry.root;
    if (!l || !ready || !root) return;
    gl.shadowMap.enabled = on;
    gl.shadowMap.type = THREE.PCFSoftShadowMap;
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    l.castShadow = on;
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      m.receiveShadow = on;
      m.castShadow = on && !mats.some((x) => x.transparent);
    });
    if (!on) {
      l.position.set(2, 6, 10);
      l.target.position.set(0, 0, 0);
      l.target.updateMatrixWorld();
      return;
    }
    const box = new THREE.Box3().setFromObject(root);
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    l.target.position.copy(center);
    l.target.updateMatrixWorld();
    l.position.copy(center).add(new THREE.Vector3(2.5, 5, -7).normalize().multiplyScalar(radius * 2));
    const cam = l.shadow.camera;
    cam.left = cam.bottom = -radius;
    cam.right = cam.top = radius;
    cam.near = radius * 0.5;
    cam.far = radius * 3.5;
    cam.updateProjectionMatrix();
    l.shadow.mapSize.set(2048, 2048);
    l.shadow.map?.dispose();
    l.shadow.map = null;
    l.shadow.bias = -0.0005;
    l.shadow.normalBias = 0.02;
    l.shadow.radius = 3;
  }, [on, ready, gl, light]);
  const frame = useRef(0);
  useFrame(() => {
    if (on && ++frame.current % 8 === 0) gl.shadowMap.needsUpdate = true;
  });
  return null;
}

/**
 * A lost WebGL context (the GPU ran out of memory, or the driver reset) leaves the canvas a flat grey.
 * Tell the app, which builds the 3D view again with lighter graphics settings. The listener goes before
 * the canvas is unmounted, so the context loss three.js forces on unmount is not mistaken for one.
 */
function ContextGuard({ onLost }: { onLost?: () => void }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (!onLost) return;
    const el = gl.domElement;
    const lost = (e: Event) => {
      e.preventDefault();
      console.warn('WebGL context lost: rebuilding the 3D view');
      onLost();
    };
    el.addEventListener('webglcontextlost', lost);
    return () => el.removeEventListener('webglcontextlost', lost);
  }, [gl, onLost]);
  return null;
}

/** The 3D view of one aircraft; `rev` changes when a new flight is set up (new route scenery). */
export function Scene({ aircraft, rev, onContextLost }: { aircraft: AircraftId; rev: number; onContextLost?: () => void }) {
  const status = useTrainer((s) => s.modelStatus);
  const inspector = useTrainer((s) => s.inspector);
  const mobile = useMobile();
  // Phones load the exterior model only once it is asked for (memory).
  const exterior = useTrainer((s) => s.exteriorAvailable && (!mobile || s.exteriorRequest > 0));
  // The passenger cabin (menu option, off by default): after the cockpit has loaded.
  const experimental = useConfig((s) => s.experimental);
  const cabin = useConfig((s) => s.cabin) && !!PROFILES[aircraft].cabin && status === 'ready';
  // Resolution: the tier's pixel ratio, adjusted within it by AdaptiveResolution.
  const renderScale = useGraphics((s) => s.settings.renderScale);
  const maxDpr = useGraphics((s) => s.settings.maxDpr);
  const envMapSize = useGraphics((s) => s.settings.envMapSize);
  const top = Math.max(0.5, Math.min(window.devicePixelRatio || 1, maxDpr) * renderScale);
  const floor = Math.min(top, Math.max(0.5, renderScale));
  const [dpr, setDpr] = useState(top);
  useEffect(() => setDpr(top), [top]);
  const sun = useRef<THREE.DirectionalLight>(null);
  return (
    // Right mouse is the look-around button: no browser context menu over the 3D view.
    <div className={`scene ${inspector ? 'inspecting' : ''}`} onContextMenu={(e) => e.preventDefault()}>
      <Canvas
        camera={{ fov: 55, near: 0.01, far: 200, position: registry.eye.toArray() }}
        // No antialias here: the post-processing composer multisamples its own buffer.
        // Shadow maps are switched on by SunShadows (graphics setting), not here.
        gl={{ antialias: false, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
        dpr={dpr}
      >
        {/* On every layer: the outline effect draws with the camera on its own layer, and a pass that
            finds other lights makes three.js set up every lit material again (twice a frame). */}
        <hemisphereLight ref={allLayers} args={['#dbe9ff', '#3a3530', 0.6]} />
        <directionalLight
          ref={(l) => {
            allLayers(l);
            sun.current = l;
          }}
          position={[2, 6, 10]}
          intensity={1.6}
        />
        <SunShadows light={sun} />
        <ContextGuard onLost={onContextLost} />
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
        {cabin && (
          <Optional key={aircraft}>
            <Suspense fallback={null}>
              <Cabin aircraft={aircraft} experimental={experimental} />
            </Suspense>
          </Optional>
        )}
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
      {cabin && experimental && <CabinMenu key={aircraft} />}
      {!mobile && <StepCallout />}
      {status === 'loading' && <Loader aircraft={aircraft} />}
    </div>
  );
}
