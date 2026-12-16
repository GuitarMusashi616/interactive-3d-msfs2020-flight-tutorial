import { useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { buzz, insets, useTouch } from '../mobile';
import { groupOf, padSpec, turn } from '../ui/controlPad';
import { distTo, screenRect } from './pick';

const GRAB_SLOP = 18;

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
