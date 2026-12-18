import { useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { buzz, insets, useTouch } from '../mobile';
import { groupOf, padSpec, turn } from '../ui/controlPad';
import { distTo, screenRect } from './pick';
import { bindQuickZoom, zoomInAt, zoomingIn, zoomOut, zoomReset } from './quickZoom';
import type CameraControlsImpl from 'camera-controls';

const GRAB_SLOP = 18;
/** A tap: lifted within this time, having moved less than TAP_SLOP px. */
const TAP_MS = 350;
const TAP_SLOP = 14;

/**
 * Touch-only camera and control handling:
 * - dragging on the selected knob / lever turns it (the camera does not move);
 * - a two-finger tap zooms far in on that spot and, the next time, back out (also the 🔍 button,
 *   then a tap on the spot: see quickZoom.ts);
 * - a wider field of view in portrait, and the view centred in the part no panel covers.
 */
export function TouchRig() {
  const { gl, camera, size } = useThree();
  const controls = useThree((s) => s.controls) as unknown as CameraControlsImpl | null;

  useEffect(() => {
    bindQuickZoom(controls);
    return () => bindQuickZoom(null);
  }, [controls]);

  useEffect(() => {
    const el = gl.domElement;
    const host = el.parentElement!;
    let drag: { pointer: number; ids: string[]; x: number; y: number; t: number; notch: number; knob: boolean; big: boolean } | null = null;
    // Fingers on the screen (for the two-finger tap), and the one picking the quick-zoom spot.
    const fingers = new Map<number, { x: number; y: number; t: number; moved: boolean }>();
    let twoTap: { t: number; x: number; y: number } | null = null;
    let pickPointer: number | null = null;
    let swallowUntil = 0;
    const local = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
    };

    const trackDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      const p = local(e);
      fingers.set(e.pointerId, { x: p.x, y: p.y, t: e.timeStamp, moved: false });
      if (fingers.size === 2) {
        const first = [...fingers.values()][0];
        twoTap = e.timeStamp - first.t < 250 && !first.moved ? { t: e.timeStamp, x: (first.x + p.x) / 2, y: (first.y + p.y) / 2 } : null;
      } else if (fingers.size > 2) twoTap = null;
    };
    const trackMove = (e: PointerEvent) => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      const p = local(e);
      if (Math.hypot(p.x - f.x, p.y - f.y) > TAP_SLOP) {
        f.moved = true;
        twoTap = null;
      }
    };
    const trackUp = (e: PointerEvent) => {
      if (!fingers.has(e.pointerId)) return;
      fingers.delete(e.pointerId);
      if (!twoTap || fingers.size) return;
      const tap = twoTap;
      twoTap = null;
      if (e.type !== 'pointerup' || e.timeStamp - tap.t > TAP_MS || !controls) return;
      swallowUntil = e.timeStamp + 400;
      if (useTouch.getState().zoomed) zoomOut(controls);
      else {
        const r = el.getBoundingClientRect();
        zoomInAt(controls, camera as THREE.PerspectiveCamera, tap.x, tap.y, r.width, r.height);
      }
      buzz();
    };

    // Capture phase on the canvas's parent: runs before the camera controls and the R3F events.
    const down = (e: PointerEvent) => {
      trackDown(e);
      // 🔍 armed: this tap only picks the spot to zoom in on.
      if (useTouch.getState().zoomPick && e.isPrimary) {
        pickPointer = e.pointerId;
        e.stopPropagation();
        return;
      }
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
      trackMove(e);
      if (e.pointerId === pickPointer) return e.stopPropagation();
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
      const f = fingers.get(e.pointerId);
      trackUp(e);
      if (e.pointerId === pickPointer) {
        pickPointer = null;
        e.stopPropagation();
        swallowUntil = e.timeStamp + 400;
        if (e.type === 'pointerup' && f && !f.moved && controls) {
          const p = local(e);
          zoomInAt(controls, camera as THREE.PerspectiveCamera, p.x, p.y, p.w, p.h);
          buzz();
        }
        return;
      }
      if (!drag || e.pointerId !== drag.pointer) return;
      e.stopPropagation();
      drag = null;
    };
    // The click that follows a zoom tap is not a press on the control under it.
    const click = (e: MouseEvent) => {
      if (e.timeStamp < swallowUntil) e.stopPropagation();
    };
    host.addEventListener('click', click, true);
    host.addEventListener('pointerdown', down, true);
    host.addEventListener('pointermove', move, true);
    host.addEventListener('pointerup', up, true);
    host.addEventListener('pointercancel', up, true);
    return () => {
      host.removeEventListener('click', click, true);
      host.removeEventListener('pointerdown', down, true);
      host.removeEventListener('pointermove', move, true);
      host.removeEventListener('pointerup', up, true);
      host.removeEventListener('pointercancel', up, true);
    };
  }, [gl, camera, controls]);

  useFrame((_, dt) => {
    const cam = camera as THREE.PerspectiveCamera;
    // Keep the 🔍 button in step with a pinch, or a zoom-out by the lesson's framing.
    const zoomed = useTouch.getState().zoomed;
    if (zoomed && cam.zoom < 1.15 && !zoomingIn()) zoomReset();
    else if (!zoomed && cam.zoom > 2) useTouch.setState({ zoomed: true });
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
