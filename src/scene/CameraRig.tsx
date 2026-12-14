import { useEffect, useRef } from 'react';
import { CameraControls } from '@react-three/drei';
import CameraControlsImpl from 'camera-controls';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { currentStep, highlightActive, highlightTargets, useTrainer, type CameraMode } from '../store';
import { WHEEL_CONTROLS } from '../sim/sim';
import { cduFrame, controlBox, pilotForward, registry } from './registry';
import { PROFILES } from '../aircraft';
import { getSimState } from '../sim/sim';

const ACTION = CameraControlsImpl.ACTION;

/**
 * Left mouse is reserved for pressing cockpit controls. Right-drag looks around (like MSFS),
 * the wheel zooms (or dollies in orbit view), and middle-drag pans in orbit view.
 * While the mouse is over a knob / lever that takes the wheel, the wheel goes to that control.
 */
function applyMode(c: CameraControls, mode: CameraMode, wheelToControl: boolean) {
  c.mouseButtons.left = ACTION.NONE;
  c.mouseButtons.right = ACTION.ROTATE;
  if (mode === 'look') {
    // First-person look-around: the camera orbits a target a millimetre ahead of it, so positive
    // speeds turn the head with the drag (drag right = look right, drag up = look up).
    c.azimuthRotateSpeed = 0.35;
    c.polarRotateSpeed = 0.35;
    c.mouseButtons.middle = ACTION.NONE;
    c.mouseButtons.wheel = wheelToControl ? ACTION.NONE : ACTION.ZOOM;
    c.touches.one = ACTION.TOUCH_ROTATE;
    c.touches.two = ACTION.TOUCH_ZOOM;
  } else {
    c.azimuthRotateSpeed = 0.6;
    c.polarRotateSpeed = 0.6;
    c.mouseButtons.middle = ACTION.TRUCK;
    c.mouseButtons.wheel = wheelToControl ? ACTION.NONE : ACTION.DOLLY;
    c.touches.one = ACTION.TOUCH_ROTATE;
    c.touches.two = ACTION.TOUCH_DOLLY_TRUCK;
  }
}

/** Up and toward the seats, centred on the pedestal (glTF: +Y up, -Z aft). */
const CDU_VIEW_DIR = new THREE.Vector3(0.08, 0.78, -0.62).normalize();

/**
 * Walking (arrow keys): the cabin interior the eye may move in, in glTF metres (+Z forward, +X left).
 * The camera only stops at a limit when moving outward, so a framing outside it (above the CDU)
 * never snaps. Outside the cabin (the exterior view) there are no limits.
 */
function walkLimits() {
  const w = PROFILES[getSimState().aircraft].walk;
  const min = new THREE.Vector3(...w.min);
  const max = new THREE.Vector3(...w.max);
  return { min, max, box: new THREE.Box3(min.clone().subScalar(0.05), max.clone().addScalar(0.05)) };
}
const WALK_SPEED = 1.1; // m/s (Shift: ×2)
const ARROWS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const UP = new THREE.Vector3(0, 1, 0);
const isField = (el: EventTarget | null) =>
  el instanceof HTMLElement && (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.isContentEditable);

/** Arrow keys walk (forward / back / sidestep, level with the floor); Ctrl+Space returns to the seat. */
function useWalking(ref: React.RefObject<CameraControls | null>) {
  const held = useRef(new Set<string>());
  const fast = useRef(false);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.code === 'Space') {
        e.preventDefault();
        held.current.clear();
        useTrainer.getState().backToSeat();
        return;
      }
      if (!ARROWS.has(e.key) || e.ctrlKey || e.metaKey || e.altKey || isField(e.target)) return;
      e.preventDefault();
      held.current.add(e.key);
      fast.current = e.shiftKey;
    };
    const up = (e: KeyboardEvent) => {
      held.current.delete(e.key);
      fast.current = e.shiftKey;
    };
    const clear = () => held.current.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clear);
    };
  }, []);

  const pos = useRef(new THREE.Vector3()).current;
  const tgt = useRef(new THREE.Vector3()).current;
  useFrame((_, dt) => {
    const c = ref.current;
    const k = held.current;
    if (!c || !k.size) return;
    const f = (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
    const r = (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0);
    if (!f && !r) return;
    c.getPosition(pos);
    c.getTarget(tgt);
    const look = tgt.clone().sub(pos);
    const st = useTrainer.getState();
    if (st.cameraMode !== 'look') {
      // Walking from an orbit framing: become first-person where the camera is, facing the same way.
      st.setCameraMode('look');
      tgt.copy(pos).add(look.normalize().multiplyScalar(0.001));
    }
    const fwd = new THREE.Vector3(look.x, 0, look.z);
    if (fwd.lengthSq() < 1e-12) return; // looking straight up / down
    fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, UP).normalize();
    const step = WALK_SPEED * (fast.current ? 2 : 1) * Math.min(dt, 0.1);
    const delta = fwd.multiplyScalar(f * step).addScaledVector(right, r * step);
    const next = pos.clone().add(delta);
    // Inside the cabin: stay inside. Outside (the ✈ Outside view): walk around freely.
    const walk = walkLimits();
    const inside = walk.box.containsPoint(pos);
    for (const a of ['x', 'y', 'z'] as const) {
      if (inside && ((next[a] < walk.min[a] && delta[a] < 0) || (next[a] > walk.max[a] && delta[a] > 0))) next[a] = pos[a];
    }
    delta.subVectors(next, pos);
    tgt.add(delta);
    void c.setLookAt(next.x, next.y, next.z, tgt.x, tgt.y, tgt.z, false);
  });
}

export function CameraRig() {
  const ref = useRef<CameraControls>(null);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const cameraMode = useTrainer((s) => s.cameraMode);
  const setCameraMode = useTrainer((s) => s.setCameraMode);
  const seatRequest = useTrainer((s) => s.seatRequest);
  const focusRequest = useTrainer((s) => s.focusRequest);
  const exteriorRequest = useTrainer((s) => s.exteriorRequest);
  const ready = useTrainer((s) => s.modelStatus === 'ready');
  const step = useTrainer(currentStep);
  const active = useTrainer(highlightActive);
  const clicked = useTrainer((s) => s.clickedTargets);
  const wheelToControl = useTrainer((s) => !!s.hoverControl && WHEEL_CONTROLS.has(s.hoverControl));
  useWalking(ref);

  useEffect(() => {
    if (ref.current) applyMode(ref.current, cameraMode, wheelToControl);
  }, [cameraMode, wheelToControl]);

  // Back to the pilot eye point (cameras.cfg "Pilot" camera).
  useEffect(() => {
    const c = ref.current;
    if (!c || !ready) return;
    const eye = registry.eye;
    const look = eye.clone().add(pilotForward().multiplyScalar(0.001));
    setCameraMode('look');
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    c.setLookAt(eye.x, eye.y, eye.z, look.x, look.y, look.z, seatRequest > 0);
  }, [seatRequest, ready, camera, setCameraMode]);

  // Outside view: a front-left three-quarter view of the whole aircraft, orbiting its centre.
  useEffect(() => {
    const c = ref.current;
    const box = registry.exteriorBox;
    if (!c || !ready || !exteriorRequest || !box) return;
    const center = box.getCenter(new THREE.Vector3());
    const span = box.getSize(new THREE.Vector3()).length();
    // +Z forward, +X left: ahead, to the left and a little above.
    const pos = center.clone().add(new THREE.Vector3(0.75, 0.32, 0.9).normalize().multiplyScalar(span * 1.05));
    setCameraMode('orbit');
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    c.setLookAt(pos.x, pos.y, pos.z, center.x, center.y, center.z, true);
  }, [exteriorRequest, ready, camera, setCameraMode]);

  // Glide to frame the current target (learn mode, or after a hint in practice mode).
  useEffect(() => {
    const c = ref.current;
    // Check steps with a `frame` (watch the MFD, the FMA…) glide there in both modes.
    const checkView = step?.kind === 'check' && !!step.frame?.length;
    if (!c || !ready || !step || !(active || checkView)) return;
    const cduView = !step.frame && step.kind === 'cdu';
    // CDU steps frame the whole unit (screen, LSKs, keyboard), whatever key is next.
    const remaining = step.frame ?? (cduView ? cduFrame() : highlightTargets(step, clicked));
    if (!remaining.length) return;
    const box = new THREE.Box3();
    for (const t of remaining) {
      const b = controlBox(t);
      if (b) box.union(b);
    }
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    // Approach from the pilot's eye direction, so the view stays familiar ("leaning in").
    // The CDU is looked at from straight above the pedestal instead: from the eye, the
    // pilot's yoke sits in the line of sight.
    const dir = cduView ? CDU_VIEW_DIR.clone() : registry.eye.clone().sub(center).normalize();
    let dist = cduView ? THREE.MathUtils.clamp(size * 1.9, 0.25, 0.5) : THREE.MathUtils.clamp(size * 3.5, 0.28, 0.75);
    // Displays: lean in just enough to read them; a whole row of displays is seen from the seat.
    if (checkView) dist = Math.min(registry.eye.distanceTo(center), THREE.MathUtils.clamp(size * 1.6, 0.3, 1.2));
    const pos = center.clone().add(dir.multiplyScalar(dist));
    setCameraMode('orbit');
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    c.setLookAt(pos.x, pos.y, pos.z, center.x, center.y, center.z, true);
    // Only re-frame when the step / target set changes or a refocus is requested.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, active, ready, focusRequest, step?.kind === 'cdu' ? 0 : clicked.length]);

  return (
    <CameraControls
      ref={ref}
      makeDefault
      minDistance={0.0005}
      maxDistance={45}
      dollySpeed={0.4}
      smoothTime={0.45}
      draggingSmoothTime={0.08}
      minZoom={1}
      maxZoom={4}
    />
  );
}
