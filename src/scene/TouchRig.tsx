import { useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { currentStep, useTrainer } from '../store';
import { buzz, insets, useTouch } from '../mobile';
import { groupOf, padSpec, turn } from '../ui/controlPad';
import { controlBox } from './registry';

/** Fingers are blunter than a cursor: a tap this close (px) to the step's target still counts. */
const TAP_SLOP = 22;
const GRAB_SLOP = 18;

const v = new THREE.Vector3();

/** Screen rectangle (canvas px) of a control, or null when it is behind the camera. */
export function screenRect(id: string, camera: THREE.Camera, w: number, h: number) {
  const box = controlBox(id);
  if (!box) return null;
  const r = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        v.set(x, y, z).project(camera);
        if (v.z > 1) return null;
        const px = ((v.x + 1) / 2) * w;
        const py = ((1 - v.y) / 2) * h;
        r.l = Math.min(r.l, px);
        r.r = Math.max(r.r, px);
        r.t = Math.min(r.t, py);
        r.b = Math.max(r.b, py);
      }
  return r;
}

const distTo = (r: { l: number; t: number; r: number; b: number }, x: number, y: number) =>
  Math.hypot(Math.max(r.l - x, 0, x - r.r), Math.max(r.t - y, 0, y - r.b));

/** The step target under (or just beside) a tap that did not land on a control. */
export function nearbyTarget(x: number, y: number, camera: THREE.Camera, w: number, h: number): string | null {
  const step = currentStep(useTrainer.getState());
  let best: string | null = null;
  let bestD = TAP_SLOP;
  for (const id of step?.targets ?? []) {
    const r = screenRect(id, camera, w, h);
    const d = r ? distTo(r, x, y) : Infinity;
    if (d < bestD) {
      bestD = d;
      best = id;
    }
  }
  return best;
}

/**
 * Touch-only camera and control handling:
 * - dragging on the selected knob / lever turns it (the camera does not move);
 * - a wider field of view in portrait, and the view centred in the part no panel covers.
 */
export function TouchRig() {
  const { gl, camera, size } = useThree();

  useEffect(() => {
    const el = gl.domElement;
    const host = el.parentElement!;
    let drag: { pointer: number; ids: string[]; x: number; y: number; t: number; notch: number; knob: boolean; big: boolean } | null = null;

    // Capture phase on the canvas's parent: runs before the camera controls and the R3F events.
    const down = (e: PointerEvent) => {
      const sel = useTouch.getState().selected;
      if (drag) return e.stopPropagation(); // a second finger while turning a control
      if (!sel || !e.isPrimary || padSpec(sel).kind === 'buttons') return;
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      const hit = groupOf(sel)
        .map((id) => ({ id, rect: screenRect(id, camera, r.width, r.height) }))
        .filter((c) => c.rect && distTo(c.rect, x, y) < GRAB_SLOP)
        .map((c) => ({ id: c.id, d: Math.hypot((c.rect!.l + c.rect!.r) / 2 - x, (c.rect!.t + c.rect!.b) / 2 - y) }))
        .sort((a, b) => a.d - b.d)[0];
      if (!hit) return;
      const spec = padSpec(hit.id);
      const knob = spec.kind === 'knob';
      drag = { pointer: e.pointerId, ids: [hit.id], x, y, t: e.timeStamp, notch: knob ? 10 : 30, knob, big: !!spec.big };
      el.setPointerCapture(e.pointerId);
      e.stopPropagation();
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pointer) return;
      e.stopPropagation();
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      const d = drag.y - y + (drag.knob ? x - drag.x : 0);
      const n = Math.trunc(d / drag.notch);
      if (!n) return;
      // A quick swipe takes big steps, like spinning the mouse wheel fast.
      const speed = Math.abs(d) / Math.max(1, e.timeStamp - drag.t);
      const fast = drag.big && speed > 1.2;
      for (let i = 0; i < (fast ? 1 : Math.abs(n)); i++) turn(drag.ids, n > 0 ? 1 : -1, fast);
      buzz();
      Object.assign(drag, { x, y, t: e.timeStamp });
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pointer) return;
      e.stopPropagation();
      drag = null;
    };
    host.addEventListener('pointerdown', down, true);
    host.addEventListener('pointermove', move, true);
    host.addEventListener('pointerup', up, true);
    host.addEventListener('pointercancel', up, true);
    return () => {
      host.removeEventListener('pointerdown', down, true);
      host.removeEventListener('pointermove', move, true);
      host.removeEventListener('pointerup', up, true);
      host.removeEventListener('pointercancel', up, true);
    };
  }, [gl, camera]);

  useFrame((_, dt) => {
    const cam = camera as THREE.PerspectiveCamera;
    const aspect = size.width / size.height;
    cam.fov = aspect < 1 ? THREE.MathUtils.clamp(2 * THREE.MathUtils.radToDeg(Math.atan(0.424 / aspect)), 55, 80) : 55;
    const goal = (insets.bottom - insets.top) / 2;
    const cur = cam.view?.enabled ? cam.view.offsetY : 0;
    const y = Math.abs(goal - cur) < 0.5 ? goal : cur + (goal - cur) * Math.min(1, dt * 6);
    cam.setViewOffset(size.width, size.height, 0, y, size.width, size.height);
  });
  useEffect(
    () => () => {
      const cam = camera as THREE.PerspectiveCamera;
      cam.fov = 55;
      cam.clearViewOffset();
    },
    [camera],
  );
  return null;
}
