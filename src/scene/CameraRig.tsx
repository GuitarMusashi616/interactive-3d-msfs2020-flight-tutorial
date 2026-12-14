import { useEffect, useRef } from 'react';
import { CameraControls } from '@react-three/drei';
import CameraControlsImpl from 'camera-controls';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { currentStep, highlightActive, highlightTargets, useTrainer, type CameraMode } from '../store';
import { WHEEL_CONTROLS } from '../sim/sim';
import { controlBox, pilotForward, registry } from './registry';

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
    // First-person look-around from the seat: rotate the view, wheel zooms the lens.
    c.azimuthRotateSpeed = -0.35;
    c.polarRotateSpeed = -0.35;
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

/** Controls whose union is the pilot's CDU unit (screen corner keys + bottom row). */
const CDU_FRAME = ['cdu.screen', 'cdu.l1', 'cdu.r1', 'cdu.l6', 'cdu.r6', 'cdu.z', 'cdu.exec', 'cdu.idx'];
/** Up and toward the seats, centred on the pedestal (glTF: +Y up, -Z aft). */
const CDU_VIEW_DIR = new THREE.Vector3(0.08, 0.78, -0.62).normalize();

export function CameraRig() {
  const ref = useRef<CameraControls>(null);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const cameraMode = useTrainer((s) => s.cameraMode);
  const setCameraMode = useTrainer((s) => s.setCameraMode);
  const seatRequest = useTrainer((s) => s.seatRequest);
  const focusRequest = useTrainer((s) => s.focusRequest);
  const ready = useTrainer((s) => s.modelStatus === 'ready');
  const step = useTrainer(currentStep);
  const active = useTrainer(highlightActive);
  const clicked = useTrainer((s) => s.clickedTargets);
  const wheelToControl = useTrainer((s) => !!s.hoverControl && WHEEL_CONTROLS.has(s.hoverControl));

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

  // Glide to frame the current target (learn mode, or after a hint in practice mode).
  useEffect(() => {
    const c = ref.current;
    if (!c || !ready || !step || !active) return;
    const cduView = !step.frame && step.kind === 'cdu';
    // CDU steps frame the whole unit (screen, LSKs, keyboard), whatever key is next.
    const remaining = step.frame ?? (cduView ? CDU_FRAME : highlightTargets(step, clicked));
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
    const dist = cduView ? THREE.MathUtils.clamp(size * 1.9, 0.25, 0.5) : THREE.MathUtils.clamp(size * 3.5, 0.28, 0.75);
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
      maxDistance={4}
      dollySpeed={0.4}
      smoothTime={0.45}
      draggingSmoothTime={0.08}
      minZoom={1}
      maxZoom={4}
    />
  );
}
