import * as THREE from 'three';
import { shown } from './staticBatch';
import { DATA, NODE_TO_CONTROL } from '../data/schema';
import { currentStep, highlightActive, useTrainer, type ClickInfo } from '../store';
import { isCoveringControl } from './cockpitConfig';
import { controlBox, resolveNode } from './registry';

/**
 * Which control does a click mean? The buttons are small and crowded from the pilot's seat, so a
 * click does not have to be pixel-perfect: just beside the control this step asks for still counts.
 */

const v = new THREE.Vector3();

export interface ScreenRect {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** Screen rectangle (canvas px) of a control, or null when it is behind the camera. */
export function screenRect(id: string, camera: THREE.Camera, w: number, h: number): ScreenRect | null {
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

export const distTo = (r: ScreenRect, x: number, y: number) =>
  Math.hypot(Math.max(r.l - x, 0, x - r.r), Math.max(r.t - y, 0, y - r.b));

interface Hints {
  glass?: boolean;
  decal?: boolean;
}

const visible = shown;

export function describe(obj: THREE.Object3D): ClickInfo {
  const { nodeName, path } = resolveNode(obj);
  // Report the mapped node (e.g. AUTOPILOT_Push_Heading) rather than a child like its DECAL mesh.
  const node = path.find((n) => NODE_TO_CONTROL.has(n));
  return { nodeName: node ?? nodeName, path, controlId: node ? NODE_TO_CONTROL.get(node) : undefined };
}

/** Everything solid under the pointer, nearest first. */
function solidHits(hits: THREE.Intersection[]): ClickInfo[] {
  const out: ClickInfo[] = [];
  for (const { object } of hits) {
    if (!visible(object)) continue;
    const m = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    const mat = Array.isArray(m) ? m[0] : m;
    const hints = (mat?.userData?.hints ?? {}) as Hints;
    const windshield = mat?.name === 'WINDSHIELD' || mat?.userData?.ASOBO_material_code === 'Windshield';
    if (hints.glass || windshield) continue;
    const info = describe(object);
    // Instrument glass without the glass hint (the A310's "gauge_glass" over its MCDU screens): see through it.
    if (!info.controlId && mat?.transparent && /glass/i.test(mat.name)) continue;
    // Painted labels are one big transparent sheet over a whole panel, and its buttons: see through it.
    if (hints.decal && !info.controlId) continue;
    out.push(info);
  }
  return out;
}

/** A finger is blunter than a mouse. */
const SLOP = { mouse: 24, touch: 28 };

/**
 * The control meant by a click at canvas position (x, y), or the bare structure that was hit.
 * Null: nothing there.
 */
export function pickControl(hits: THREE.Intersection[], x: number, y: number, camera: THREE.Camera, w: number, h: number, touch = false): ClickInfo | null {
  const solid = solidHits(hits);
  const hit = solid[0] ?? null;
  const st = useTrainer.getState();
  if (st.inspector) return hit;
  const step = currentStep(st);
  const isTarget = (id?: string) => !!id && !!step?.targets.includes(id);
  const cduKey = (id?: string) => step?.kind === 'cdu' && !!id?.startsWith('cdu.') && id !== 'cdu.screen';
  if (hit && (isTarget(hit.controlId) || cduKey(hit.controlId))) return hit;

  // Its outline shines through whatever is in front of it, so a click on the outline means the target.
  if (highlightActive(st)) {
    const through = solid.find((s) => isTarget(s.controlId));
    if (through && (!hit?.controlId || isCoveringControl(hit.controlId))) return through;
  }

  // Beside it: generous on bare panel. On a neighbouring control only a hair, and only while both are tiny.
  const nearest = (ids: Iterable<string>, reach: (size: number) => number) => {
    let best: string | null = null;
    let bestD = Infinity;
    for (const id of ids) {
      const r = screenRect(id, camera, w, h);
      if (!r) continue;
      const d = distTo(r, x, y);
      if (d <= reach(Math.min(r.r - r.l, r.b - r.t)) && d < bestD) {
        bestD = d;
        best = id;
      }
    }
    return best;
  };
  const slop = touch ? SLOP.touch : SLOP.mouse;
  const onOther = !!hit?.controlId && !isCoveringControl(hit.controlId);
  let id: string | null = null;
  if (step?.kind === 'cdu') {
    // The gaps between the keys belong to the nearest key.
    if (!onOther) id = nearest(Object.keys(DATA.controls).filter((c) => cduKey(c)), () => 8);
  } else if (step) {
    const left = step.targets.filter((t) => !st.clickedTargets.includes(t));
    id = nearest(left.length ? left : step.targets, (size) => (onOther ? (size < 36 ? 7 : 0) : Math.min(slop, Math.max(12, slop + 12 - size / 4))));
  } else if (!hit?.controlId) id = nearest(Object.keys(DATA.controls), () => 8);
  return id ? { nodeName: DATA.controls[id].nodes[0], controlId: id, path: hit?.path ?? [] } : hit;
}

/** Wheel notches in one wheel event: about 100 px (or 3 lines) each; a trackpad's small deltas count as one. */
export function wheelNotches(delta: number, mode = 0): number {
  const perNotch = mode === 1 ? 3 : mode === 2 ? 1 : 100;
  return Math.min(10, Math.max(1, Math.floor(Math.abs(delta) / perNotch + 0.25)));
}
