import { useLayoutEffect, useMemo, useRef } from 'react';
import { Html } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { DATA, type Step } from '../data/schema';
import { currentStep, highlightActive, highlightTargets, useTrainer } from '../store';
import { entryHint } from '../sim/flow';
import { useSim } from '../sim/sim';
import { cduControl, useNextCduKey } from '../ui/useNextCduKey';
import { AlreadySet } from '../ui/AlreadySet';
import { progressText } from '../ui/progress';
import { cameraOutside, cduFrame, controlBox } from './registry';

/**
 * Step callout: a card holding the instruction and control guidance (or the CDU key sequence / a
 * live progress line), with a leader line to the target.
 *
 * The card lives in screen space. Every frame the target ("anchor") and the area it must not cover
 * ("avoid": the targets, the whole CDU for CDU steps, the display for check steps) are projected to
 * the screen, and the card is put beside that area (right, left, above or below, whichever fits).
 * So it never hides the key or button the user has to press.
 */

interface CalloutSpec {
  anchor: string;
  avoid: string[];
  /** Other targets get a small name tag (e.g. "both throttles"). */
  others: string[];
  kind: Step['kind'];
  /** Check steps: the other displays, which the card should rather not cover (the ND beside the PFD). */
  soft: string[];
}

/** Every display of the aircraft (controls named `display.*`). */
const displayIds = () => Object.keys(DATA.controls).filter((id) => id.startsWith('display.'));

/** Check steps with a `frame` point at the display (or control) to watch. */
export const hasCheckCallout = (step: Step | undefined) => step?.kind === 'check' && !!step.frame?.length;

function useCalloutSpec(): CalloutSpec | null {
  const step = useTrainer(currentStep);
  const active = useTrainer(highlightActive);
  const clicked = useTrainer((s) => s.clickedTargets);
  const ready = useTrainer((s) => s.modelStatus === 'ready');
  const nextKey = useNextCduKey();
  const closed = useTrainer((s) => s.calloutClosed);
  return useMemo(() => {
    if (!ready || !step || closed) return null;
    if (!active) return null;
    if (hasCheckCallout(step)) return { anchor: step.frame![0], avoid: step.frame!, others: [], kind: 'check', soft: displayIds().filter((id) => !step.frame!.includes(id)) };
    if (step.kind === 'check') return null;
    if (step.kind === 'cdu') {
      return { anchor: nextKey ? cduControl(nextKey) : 'cdu.screen', avoid: cduFrame(), others: [], kind: 'cdu', soft: [] };
    }
    const t = highlightTargets(step, clicked);
    if (!t.length) return null;
    return { anchor: t[0], avoid: t, others: t.slice(1), kind: step.kind, soft: [] };
  }, [ready, step, active, clicked, nextKey, closed]);
}

/** Screen-space geometry shared between the in-canvas tracker and the DOM card (CSS px, canvas-relative). */
const geom = {
  visible: false,
  w: 0,
  h: 0,
  ax: 0,
  ay: 0,
  avoid: { l: 0, t: 0, r: 0, b: 0 },
  /** Screen rects the card should avoid if it can (other displays). */
  soft: [] as Rect[],
  layout: null as null | (() => void),
};

interface Rect {
  l: number;
  t: number;
  r: number;
  b: number;
}

const V = new THREE.Vector3();
const corners = Array.from({ length: 8 }, () => new THREE.Vector3());

/** The screen rect (CSS px) of a world box. */
function screenRect(box: THREE.Box3, camera: THREE.Camera, width: number, height: number): Rect {
  const { min, max } = box;
  let i = 0;
  for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) corners[i++].set(x, y, z);
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const c of corners) {
    c.project(camera);
    const px = ((c.x + 1) / 2) * width;
    const py = ((1 - c.y) / 2) * height;
    l = Math.min(l, px);
    r = Math.max(r, px);
    t = Math.min(t, py);
    b = Math.max(b, py);
  }
  return { l, t, r, b };
}

/** In the <Canvas>: projects the anchor and the avoid box every frame. */
export function StepLabel() {
  const spec = useCalloutSpec();
  const { camera, size } = useThree();

  useFrame(() => {
    if (!spec) {
      if (geom.visible) {
        geom.visible = false;
        geom.layout?.();
      }
      return;
    }
    const anchorBox = controlBox(spec.anchor);
    const avoid = new THREE.Box3();
    for (const id of spec.avoid) {
      const b = controlBox(id);
      if (b) avoid.union(b);
    }
    if (!anchorBox || avoid.isEmpty()) return;
    anchorBox.getCenter(V).project(camera);
    // Behind the camera, far off screen, or looking at the aircraft from outside: no callout.
    const on = V.z < 1 && Math.abs(V.x) < 1.2 && Math.abs(V.y) < 1.2 && !cameraOutside(camera);
    geom.ax = ((V.x + 1) / 2) * size.width;
    geom.ay = ((1 - V.y) / 2) * size.height;
    const { l, t, r, b } = screenRect(avoid, camera, size.width, size.height);
    const pad = 10;
    geom.avoid = { l: l - pad, t: t - pad, r: r + pad, b: b + pad };
    geom.soft = [];
    for (const id of spec.soft) {
      const box = controlBox(id);
      if (box && !box.isEmpty()) geom.soft.push(screenRect(box, camera, size.width, size.height));
    }
    geom.w = size.width;
    geom.h = size.height;
    geom.visible = on;
    geom.layout?.();
  });

  if (!spec || !spec.others.length) return null;
  return (
    <>
      {spec.others.map((id) => (
        <OtherTag key={id} id={id} />
      ))}
    </>
  );
}

function OtherTag({ id }: { id: string }) {
  const pos = useMemo(() => controlBox(id)?.getCenter(new THREE.Vector3()), [id]);
  if (!pos) return null;
  return (
    <Html position={pos} zIndexRange={[20, 10]} style={{ pointerEvents: 'none' }}>
      <div className="callout-tag">{DATA.controls[id].label}</div>
    </Html>
  );
}

type Side = 'right' | 'left' | 'above' | 'below';
const SIDES: Side[] = ['right', 'left', 'above', 'below'];

/** Where to put a w×h card next to the avoid rect, preferring `prefer`, then right / left / above / below. */
function place(cw: number, ch: number, prefer: Side | null) {
  const { w: W, h: H, ax, ay, avoid: A } = geom;
  const m = 18;
  const edge = 8;
  const clampX = (x: number) => Math.min(Math.max(x, edge), W - cw - edge);
  const clampY = (y: number) => Math.min(Math.max(y, edge), H - ch - edge);
  const cand: Record<Side, { x: number; y: number; fits: boolean }> = {
    right: { x: A.r + m, y: clampY(ay - ch / 2), fits: A.r + m + cw <= W - edge },
    left: { x: A.l - m - cw, y: clampY(ay - ch / 2), fits: A.l - m - cw >= edge },
    above: { x: clampX(ax - cw / 2), y: A.t - m - ch, fits: A.t - m - ch >= edge },
    below: { x: clampX(ax - cw / 2), y: A.b + m, fits: A.b + m + ch <= H - edge },
  };
  const order = prefer ? [prefer, ...SIDES.filter((s) => s !== prefer)] : SIDES;
  // Of the sides that fit, the one that covers the least of the other displays (the order breaks ties).
  const covered = (x: number, y: number) =>
    geom.soft.reduce((sum, R) => sum + Math.max(0, Math.min(x + cw, R.r) - Math.max(x, R.l)) * Math.max(0, Math.min(y + ch, R.b) - Math.max(y, R.t)), 0);
  let fit: Side | undefined;
  let least = Infinity;
  for (const s of order) {
    if (!cand[s].fits) continue;
    const c = covered(cand[s].x, cand[s].y);
    if (c < least - 1) [fit, least] = [s, c];
  }
  if (fit) return { side: fit, ...cand[fit] };
  // Nothing fits (zoomed right in): the clamped spot that covers the least of the avoid area.
  let best = { side: order[0], x: 0, y: 0, overlap: Infinity };
  for (const s of order) {
    const x = clampX(cand[s].x);
    const y = clampY(cand[s].y);
    const ox = Math.max(0, Math.min(x + cw, A.r) - Math.max(x, A.l));
    const oy = Math.max(0, Math.min(y + ch, A.b) - Math.max(y, A.t));
    if (ox * oy < best.overlap) best = { side: s, x, y, overlap: ox * oy };
  }
  return best;
}

/** DOM layer (sibling of the <Canvas>): the card and its leader line, positioned from `geom`. */
export function StepCallout() {
  const step = useTrainer(currentStep);
  const spec = useCalloutSpec();
  const progress = useSim((s) => progressText(step, s));
  const why = useTrainer((s) => s.whyOpen);
  const cardRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<SVGLineElement>(null);
  const dotRef = useRef<SVGCircleElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const side = useRef<Side | null>(null);

  useLayoutEffect(() => {
    side.current = null;
    geom.layout = () => {
      const card = cardRef.current;
      const svg = svgRef.current;
      if (!card || !svg) return;
      // The flight-control pad carries the text of the steps that are flown.
      const show = geom.visible && !currentStep(useTrainer.getState())?.fly;
      card.style.visibility = show ? 'visible' : 'hidden';
      svg.style.visibility = show ? 'visible' : 'hidden';
      if (!show) return;
      const cw = card.offsetWidth;
      const ch = card.offsetHeight;
      const p = place(cw, ch, side.current);
      side.current = p.side;
      card.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
      // Leader line: anchor → nearest point of the card.
      const nx = Math.min(Math.max(geom.ax, p.x), p.x + cw);
      const ny = Math.min(Math.max(geom.ay, p.y), p.y + ch);
      dotRef.current?.setAttribute('cx', String(geom.ax));
      dotRef.current?.setAttribute('cy', String(geom.ay));
      lineRef.current?.setAttribute('x1', String(geom.ax));
      lineRef.current?.setAttribute('y1', String(geom.ay));
      lineRef.current?.setAttribute('x2', String(nx));
      lineRef.current?.setAttribute('y2', String(ny));
    };
    geom.layout();
    return () => {
      geom.layout = null;
    };
  }, [spec]);

  if (!step || !spec) return null;
  const control = DATA.controls[spec.anchor];
  const watched = spec.avoid.map((id) => DATA.controls[id].label);
  const title =
    spec.kind === 'cdu'
      ? (step.keyHint ? 'MFD entry' : 'CDU entry')
      : spec.kind === 'check'
        ? `Watch: ${watched.length > 2 ? 'the displays' : watched.join(' + ')}`
        : control.label;

  return (
    <div className="callout-layer">
      <svg ref={svgRef} className="callout-svg" style={{ visibility: 'hidden' }}>
        <line ref={lineRef} />
        <circle ref={dotRef} r="4" />
      </svg>
      <div ref={cardRef} className="callout-card" style={{ visibility: 'hidden' }}>
        <div className="callout-target">
          <span>{title}</span>
          <span className="callout-buttons">
            <button className={why ? 'on' : ''} onClick={useTrainer.getState().toggleWhy} aria-expanded={why}>
              Why?
            </button>
            <button className="callout-close" onClick={useTrainer.getState().closeCallout} title="Hide this card until the next step (pick the step again in the list to bring it back)" aria-label="Close">
              ✕
            </button>
          </span>
        </div>
        <div className="callout-instr">{step.instruction}</div>
        {spec.kind === 'cdu' && step.keys ? (
          <>
            <div className="callout-keys">{step.keyHint ?? entryHint(step.keys)}</div>
            {!step.keyHint && <div className="callout-instructions">Click the outlined key, or click the screen and type on your keyboard (Esc gives the keyboard back to the flight controls).</div>}
          </>
        ) : spec.kind !== 'check' ? (
          <div className="callout-instructions">
            <span>How:</span> {step.instructions ?? control.instructions}
          </div>
        ) : null}
        {progress && <div className="callout-progress">{progress}</div>}
        {why && <div className="callout-why">{step.why}</div>}
        <AlreadySet />
      </div>
    </div>
  );
}
