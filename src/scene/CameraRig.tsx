import { useEffect, useMemo, useRef } from 'react';
import { CameraControls } from '@react-three/drei';
import CameraControlsImpl from 'camera-controls';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { currentStep, highlightActive, highlightTargets, useTrainer, yokeNeeded, type CameraMode } from '../store';
import { WHEEL_CONTROLS } from '../sim/sim';
import { cameraOutside, cduFrame, cduOnPanel, controlBox, pilotForward, registry } from './registry';
import { PROFILES } from '../aircraft';
import { getSimState } from '../sim/sim';
import { insets, walkStick } from '../mobile';
import { isAdjustable } from '../ui/controlPad';
import { QUICK_ZOOM, zoomReset } from './quickZoom';
import { yokeNode } from './cockpitConfig';
import { definitionOf } from '../aircraft/definitions';
import { actionHeld, isField, matches, type BindingId } from '../keybindings';
import { cduKeyboardOn } from '../ui/CduPopout';
import { useConfig } from '../config';

const ACTION = CameraControlsImpl.ACTION;

/**
 * Left mouse is reserved for pressing cockpit controls. Right-drag looks around,
 * the wheel zooms (or dollies in orbit view), and middle-drag pans: in orbit view camera-controls' own
 * truck, in the first-person view usePan (the look target there is only a millimetre ahead, so a truck
 * would hardly move).
 * While the mouse is over a knob / lever that takes the wheel, the wheel goes to that control.
 */
function applyMode(c: CameraControls, mode: CameraMode, wheelToControl: boolean, mobile: boolean) {
  c.mouseButtons.left = ACTION.NONE;
  c.mouseButtons.right = ACTION.ROTATE;
  if (mode === 'look') {
    // First-person look-around: the camera orbits a target a millimetre ahead of it, so positive
    // speeds turn the head with the drag (drag right = look right, drag up = look up).
    // On touch the finger drags the scene instead (drag right = look left), as in maps and panoramas.
    c.azimuthRotateSpeed = mobile ? -0.45 : 0.35;
    c.polarRotateSpeed = mobile ? -0.45 : 0.35;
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
 * never snaps. Outside the cabin (the exterior view) there are no limits. With the passenger cabin shown
 * and the cockpit door open, the cabin's aisle is joined on behind the cockpit.
 */
type Box = { min: THREE.Vector3; max: THREE.Vector3; box: THREE.Box3 };
const boxOf = (w: { min: [number, number, number]; max: [number, number, number] }): Box => {
  const min = new THREE.Vector3(...w.min);
  const max = new THREE.Vector3(...w.max);
  return { min, max, box: new THREE.Box3(min.clone().subScalar(0.05), max.clone().addScalar(0.05)) };
};
function walkLimits(): Box[] {
  const s = getSimState();
  const p = PROFILES[s.aircraft];
  const out = [boxOf(p.walk)];
  if (p.cabin && registry.cabinRoot && (s.sys.cabin?.door || registry.inCabin)) out.push(boxOf(p.cabin.walk));
  return out;
}
const WALK_SPEED = 1.1; // m/s (the "faster" key: ×3)
const FAST = 3;
const UP = new THREE.Vector3(0, 1, 0);
/** The camera's keys (see keybindings.ts; the menu's Controls page changes them). */
const MOVE_KEYS: BindingId[] = ['walkForward', 'walkBack', 'walkLeft', 'walkRight', 'camUp', 'camDown'];

/**
 * The walking keys (forward / back / sidestep, level with the floor, and up / down: the A380's stairs between
 * its decks), held; the "faster" key speeds them up; "back to the seat" returns to the eye point.
 */
function useWalking(ref: React.RefObject<CameraControls | null>) {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isField(e.target) || cduKeyboardOn()) return;
      if (matches(e, 'seat')) {
        e.preventDefault();
        useTrainer.getState().backToSeat();
        return;
      }
      // The arrows would scroll the page, Page Up / Down too.
      if (MOVE_KEYS.some((id) => matches(e, id))) e.preventDefault();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []);

  const pos = useRef(new THREE.Vector3()).current;
  const tgt = useRef(new THREE.Vector3()).current;
  useFrame((_, dt) => {
    const c = ref.current;
    const stick = walkStick;
    if (!c || useConfig.getState().menuOpen) return;
    // Typing on the CDU (Shift+PgUp / PgDn pages it) does not walk.
    const typing = cduKeyboardOn();
    const key = (id: BindingId) => (!typing && actionHeld(id) ? 1 : 0);
    const keys = !typing && MOVE_KEYS.some((id) => actionHeld(id));
    if (!(keys || stick.x || stick.y || stick.z)) return;
    const f = key('walkForward') - key('walkBack') + stick.y;
    const r = key('walkRight') - key('walkLeft') + stick.x;
    const z = stick.z + 1.6 * (key('camUp') - key('camDown'));
    if (!f && !r && !z) return;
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
    const step = WALK_SPEED * (actionHeld('fast') || stick.fast ? FAST : 1) * Math.min(dt, 0.1);
    const delta = fwd.multiplyScalar(f * step).addScaledVector(right, r * step).addScaledVector(UP, z * step * 0.6);
    // Outside, where distances are long, the joystick simply moves faster.
    if (!keys && cameraOutside(c.camera)) delta.multiplyScalar(6);
    moveEye(c, delta, pos, tgt);
  });
}

/**
 * Moves the eye (and what it looks at) by `delta`. Inside the cabin it stays inside; outside (the ✈ Outside
 * view) it moves freely. Each axis on its own: a move is kept if it ends within one of the boxes (or does not
 * move outward). `pos` / `tgt` must hold the camera's present position and target.
 */
function moveEye(c: CameraControls, delta: THREE.Vector3, pos: THREE.Vector3, tgt: THREE.Vector3) {
  const boxes = walkLimits();
  const inside = boxes.some((b) => b.box.containsPoint(pos));
  const next = pos.clone().add(delta);
  if (inside) {
    const at = pos.clone();
    for (const a of ['x', 'y', 'z'] as const) {
      const v = at[a];
      at[a] = next[a];
      // Within a box across this axis, and not moving out of it along this one.
      const ok = boxes.some(
        (b) =>
          !((at[a] < b.min[a] && delta[a] < 0) || (at[a] > b.max[a] && delta[a] > 0)) &&
          (['x', 'y', 'z'] as const).every((q) => q === a || (b.box.min[q] <= at[q] && at[q] <= b.box.max[q])),
      );
      if (!ok) at[a] = v;
    }
    next.copy(at);
  }
  const moved = next.clone().sub(pos);
  const look = tgt.clone().add(moved);
  void c.setLookAt(next.x, next.y, next.z, look.x, look.y, look.z, false);
}

/** How far (m) a middle-drag across the whole view height moves the eye, as if panning something this far away. */
const PAN_DEPTH = 0.7;

/**
 * Middle-drag in the first-person view: pans, moving the eye sideways and up / down with the drag, as
 * if dragging the cockpit along (in orbit view camera-controls trucks instead).
 */
function usePan(ref: React.RefObject<CameraControls | null>, enabled: boolean) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (!enabled) return;
    const el = gl.domElement;
    let last: { x: number; y: number } | null = null;
    const pos = new THREE.Vector3();
    const tgt = new THREE.Vector3();
    const down = (e: PointerEvent) => {
      if (e.button !== 1 || useTrainer.getState().cameraMode !== 'look') return;
      e.preventDefault(); // no autoscroll
      last = { x: e.clientX, y: e.clientY };
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // not an active pointer (a synthetic event): the window listeners still follow it
      }
    };
    const move = (e: PointerEvent) => {
      const c = ref.current;
      if (!last || !c) return;
      if (!(e.buttons & 4)) {
        last = null;
        return;
      }
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      last = { x: e.clientX, y: e.clientY };
      const cam = c.camera as THREE.PerspectiveCamera;
      const perPx = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * PAN_DEPTH) / Math.max(1, el.clientHeight) / (cam.zoom || 1);
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
      const delta = right.multiplyScalar(-dx * perPx).addScaledVector(up, dy * perPx);
      c.getPosition(pos);
      c.getTarget(tgt);
      moveEye(c, delta, pos, tgt);
    };
    const up = (e: PointerEvent) => {
      if (e.button === 1) last = null;
    };
    const noAutoscroll = (e: MouseEvent) => void (e.button === 1 && e.preventDefault());
    el.addEventListener('pointerdown', down);
    el.addEventListener('mousedown', noAutoscroll);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('mousedown', noAutoscroll);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [gl, ref, enabled]);
}

/**
 * Glide to a view, turning the short way round. Looking forward is an azimuth of ±180° here, so two
 * targets a little left and right of the nose are almost 360° apart as numbers.
 */
function glide(c: CameraControls, pos: THREE.Vector3, target: THREE.Vector3, animate = true) {
  void c.setLookAt(pos.x, pos.y, pos.z, target.x, target.y, target.z, animate);
  c.normalizeRotations();
}

/** Which yokes would fill the view (or cover its middle) from `pos` looking at `target`. */
function yokesInWay(camera: THREE.PerspectiveCamera, pos: THREE.Vector3, target: THREE.Vector3): [boolean, boolean] {
  if (!PROFILES[getSimState().aircraft].hideableYokes) return [false, false];
  const eye = camera.clone();
  eye.zoom = 1;
  eye.position.copy(pos);
  eye.lookAt(target);
  eye.updateProjectionMatrix();
  eye.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  const N = 9;
  return ([1, 2] as const).map((n) => {
    const yoke = registry.byName.get(yokeNode(definitionOf(getSimState().aircraft).cockpit, n));
    if (!yoke || (n === 1 && yokeNeeded(useTrainer.getState()))) return false;
    let all = 0;
    let middle = 0;
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) {
        const x = (i / (N - 1)) * 1.8 - 0.9;
        const y = (j / (N - 1)) * 1.8 - 0.9;
        ray.setFromCamera(new THREE.Vector2(x, y), eye);
        if (!ray.intersectObject(yoke, true).length) continue;
        all++;
        if (Math.abs(x) < 0.3 && Math.abs(y) < 0.3) middle++;
      }
    return all > N * N * 0.2 || middle > 1;
  }) as [boolean, boolean];
}

/**
 * From the pilot's eye: straight ahead as far as possible, looking down just enough to keep the
 * framed display in the lower part of the picture. Returns the viewing direction.
 */
function outsideView(camera: THREE.PerspectiveCamera, box: THREE.Box3, coveredPx: number): THREE.Vector3 {
  const halfV = THREE.MathUtils.degToRad(camera.fov / 2);
  const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
  let low = Infinity;
  let left = -Infinity;
  let right = Infinity;
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        const d = new THREE.Vector3(x, y, z).sub(registry.eye);
        low = Math.min(low, Math.atan2(d.y, Math.hypot(d.x, d.z)));
        const yaw = Math.atan2(d.x, d.z);
        left = Math.max(left, yaw);
        right = Math.min(right, yaw);
      }
  const covered = coveredPx / Math.max(1, window.innerHeight);
  const pitch = Math.min(registry.pitchDeg * THREE.MathUtils.DEG2RAD, low + halfV * (0.94 - 2 * covered));
  // Turn toward the display only if it would be cut off at the side (+X = left).
  const yaw = Math.min(Math.max(0, left - halfH * 0.8), right + halfH * 0.8);
  return new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
}

/** Distance at which something `size` across fits the part of a small screen no panel covers. */
function fitDistance(camera: THREE.PerspectiveCamera, size: number, part: number) {
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const clear = 1 - (insets.top + insets.bottom) / Math.max(1, window.innerHeight);
  return (size * part) / (tan * Math.min(Math.max(0.35, clear), camera.aspect));
}

/** Back to 1× (also the controls' own zoom, or they would put the old one back). */
function unzoom(c: CameraControls, camera: THREE.PerspectiveCamera) {
  void c.zoomTo(1, false);
  camera.zoom = 1;
  camera.updateProjectionMatrix();
  zoomReset();
}

function targetBox(ids: string[]): THREE.Box3 {
  const box = new THREE.Box3();
  for (const t of ids) {
    const b = controlBox(t);
    if (b) box.union(b);
  }
  return box;
}

export function CameraRig({ mobile = false }: { mobile?: boolean }) {
  const ref = useRef<CameraControls>(null);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const cameraMode = useTrainer((s) => s.cameraMode);
  const setCameraMode = useTrainer((s) => s.setCameraMode);
  const seatRequest = useTrainer((s) => s.seatRequest);
  const focusRequest = useTrainer((s) => s.focusRequest);
  const exteriorRequest = useTrainer((s) => s.exteriorRequest);
  const exteriorReady = useTrainer((s) => s.exteriorReady);
  const exteriorDone = useRef(0);
  const focusDone = useRef(focusRequest);
  const practice = useTrainer((s) => s.mode === 'practice');
  const ready = useTrainer((s) => s.modelStatus === 'ready');
  const step = useTrainer(currentStep);
  const active = useTrainer(highlightActive);
  const clicked = useTrainer((s) => s.clickedTargets);
  const wheelToControl = useTrainer((s) => !!s.hoverControl && WHEEL_CONTROLS.has(s.hoverControl));
  // Controls side by side (both throttles, the ADIRS selectors, two buttons) are framed together, so
  // the view stays still while one after the other is operated.
  const together = useMemo(() => {
    if (!ready || step?.kind !== 'click' || step.targets.length < 2) return false;
    if (mobile && isAdjustable(step.targets[0])) return true;
    return targetBox(step.targets).getSize(new THREE.Vector3()).length() < 0.45;
  }, [step, ready, mobile]);
  useWalking(ref);
  usePan(ref, !mobile);

  // Zoomed in, the same finger movement should turn the head less.
  useFrame(() => {
    const c = ref.current;
    if (mobile && c && cameraMode === 'look') c.azimuthRotateSpeed = c.polarRotateSpeed = -0.45 / camera.zoom;
    // A degenerate glide (position and target together) leaves a NaN pose, and the whole view black until
    // the user drags: put the camera back at the eye point instead.
    if (c && !(Number.isFinite(camera.position.x + camera.position.y + camera.position.z) && Number.isFinite(camera.quaternion.w))) {
      const look = registry.eye.clone().add(pilotForward().multiplyScalar(0.001));
      void c.setLookAt(registry.eye.x, registry.eye.y, registry.eye.z, look.x, look.y, look.z, false);
    }
  });

  useEffect(() => {
    if (ref.current) applyMode(ref.current, cameraMode, wheelToControl, mobile);
  }, [cameraMode, wheelToControl, mobile]);

  // Yokes left out of a close-up come back with the next first-person view.
  useEffect(() => {
    if (cameraMode === 'look') registry.yokeInWay = [false, false];
  }, [cameraMode]);

  // Back to the pilot eye point (cameras.cfg "Pilot" camera).
  useEffect(() => {
    const c = ref.current;
    if (!c || !ready) return;
    exteriorDone.current = useTrainer.getState().exteriorRequest; // cancels a pending trip outside
    const eye = registry.eye;
    const forward = pilotForward();
    if (mobile) {
      // Small screens: look down a little, or the panels on screen would hide the instruments.
      const pitch = THREE.MathUtils.degToRad(Math.min(registry.pitchDeg, camera.aspect < 1 ? -14 : -8));
      forward.set(0, Math.sin(pitch), Math.cos(pitch));
    }
    const look = eye.clone().add(forward.multiplyScalar(0.001));
    setCameraMode('look');
    unzoom(c, camera);
    glide(c, eye, look, seatRequest > 0);
  }, [seatRequest, ready, camera, setCameraMode, mobile]);

  // Outside view: a front-left three-quarter view of the whole aircraft, orbiting its centre.
  useEffect(() => {
    const c = ref.current;
    const box = registry.exteriorBox;
    if (!c || !ready || exteriorRequest === exteriorDone.current || !box) return;
    exteriorDone.current = exteriorRequest;
    const center = box.getCenter(new THREE.Vector3());
    const span = box.getSize(new THREE.Vector3()).length();
    // +Z forward, +X left: ahead, to the left and a little above.
    const pos = center.clone().add(new THREE.Vector3(0.75, 0.32, 0.9).normalize().multiplyScalar(mobile ? Math.max(span * 1.05, fitDistance(camera, span, 0.4)) : span * 1.05));
    setCameraMode('orbit');
    unzoom(c, camera);
    glide(c, pos, center);
  }, [exteriorRequest, exteriorReady, ready, camera, setCameraMode, mobile]);

  // Practice: the camera is the user's. A glide left over from learn mode stops, and from a close-up
  // they look around from where they are, instead of orbiting the previous step's target.
  useEffect(() => {
    const c = ref.current;
    if (!c || !ready || !practice || cameraOutside(camera) || useTrainer.getState().cameraMode !== 'orbit') return;
    const pos = c.getPosition(new THREE.Vector3(), false);
    const dir = c.getTarget(new THREE.Vector3(), false).sub(pos).normalize();
    setCameraMode('look');
    glide(c, pos, dir.multiplyScalar(0.001).add(pos), false);
  }, [practice, step, ready, camera, setCameraMode]);

  // Glide to frame the current target: on every step in learn mode, only when asked in practice mode.
  useEffect(() => {
    const c = ref.current;
    const asked = focusRequest !== focusDone.current;
    focusDone.current = focusRequest;
    if (practice && !asked) return;
    const checkView = step?.kind === 'check' && !!step.frame?.length;
    if (!c || !ready || !step || !(active || checkView)) return;
    const cduView = !step.frame && step.kind === 'cdu';
    // CDU steps frame the whole unit (screen, LSKs, keyboard), whatever key is next.
    const remaining = together ? step.targets : step.frame ?? (cduView ? cduFrame() : highlightTargets(step, clicked));
    if (!remaining.length) return;
    const box = targetBox(remaining);
    if (box.isEmpty()) return;
    if (step.view === 'outside') {
      registry.yokeInWay = [false, false];
      setCameraMode('look');
      unzoom(c, camera);
      if (mobile && step.fly) {
        // The panels cover the instruments: keep the way ahead in the clear part.
        const pitch = THREE.MathUtils.degToRad(camera.aspect < 1 ? -12 : -5);
        glide(c, registry.eye, new THREE.Vector3(0, Math.sin(pitch), Math.cos(pitch)).multiplyScalar(0.001).add(registry.eye));
        return;
      }
      glide(c, registry.eye, outsideView(camera, box, mobile ? insets.bottom : step.fly ? 230 : 0).multiplyScalar(0.001).add(registry.eye));
      return;
    }
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    // Approach from the pilot's eye direction, so the view stays familiar ("leaning in").
    // The CDU is looked at from straight above the pedestal instead: from the eye, the
    // pilot's yoke sits in the line of sight.
    // (A CDU on the main panel, the King Air's MFD, is seen from the eye like any panel.)
    const fromAbove = cduView && !cduOnPanel();
    const dir = fromAbove ? CDU_VIEW_DIR.clone() : registry.eye.clone().sub(center).normalize();
    let dist = cduView ? THREE.MathUtils.clamp(size * 1.9, 0.25, 0.5) : THREE.MathUtils.clamp(size * 3.5, 0.28, 0.75);
    // Displays: lean in just enough to read them; a whole row of displays is seen from the seat.
    if (checkView) dist = Math.min(registry.eye.distanceTo(center), THREE.MathUtils.clamp(size * 1.6, 0.3, 1.2));
    if (mobile) {
      // Lean in closer for finger-sized buttons, but keep the whole target clear of the panels.
      const near = cduView || checkView ? dist : THREE.MathUtils.clamp(size * 3, 0.22, 0.75);
      const cap = checkView ? registry.eye.distanceTo(center) * 1.15 : 1.2;
      dist = Math.max(near, Math.min(fitDistance(camera, size, cduView ? 0.5 : 0.6), cap));
    }
    const pos = center.clone().add(dir.multiplyScalar(dist));
    setCameraMode('orbit');
    unzoom(c, camera);
    registry.yokeInWay = yokesInWay(camera, pos, center);
    glide(c, pos, center);
    // Only re-frame when the step / target set changes or a refocus is requested.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, active, ready, focusRequest, step?.kind === 'cdu' || together ? 0 : clicked.length]);

  return (
    <CameraControls
      ref={ref}
      makeDefault
      minDistance={0.0005}
      maxDistance={mobile ? 90 : 45}
      dollySpeed={0.4}
      smoothTime={0.45}
      draggingSmoothTime={0.08}
      minZoom={1}
      maxZoom={mobile ? QUICK_ZOOM + 2 : 4}
    />
  );
}
