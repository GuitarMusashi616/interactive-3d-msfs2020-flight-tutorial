/**
 * FMS core: the top of descent (T/D), shared by every front end and display. The descent profile is the
 * one the simulator's managed descent flies (src/sim/sim.ts, VNAV): a 3° path (318 ft per NM) from the
 * cruise altitude down to the first altitude constraint of the arrival, reached 2 NM before its fix.
 * EXAMPLE geometry for the trainer, not a real FMS descent computation (no idle-thrust or wind model).
 */
import { distanceNm, interpolate } from '../sim/navdb';
import { planLegs } from './plan';
import type { FmsState, Leg } from './types';

/** Feet lost per NM along a 3° descent path. */
export const DESCENT_FT_PER_NM = 318;
/** The path reaches the constraint altitude this far before its fix. */
export const DESCENT_MARGIN_NM = 2;

export interface TopOfDescent {
  lat: number;
  lon: number;
  /** Along-track distance from the aircraft (NM). */
  distNm: number;
  /** The fix whose constraint the descent is planned to, and its altitude (ft). */
  constraint: { ident: string; ft: number };
  /** Distance of the T/D before that fix (NM). */
  beforeNm: number;
}

/** The first constraint ahead (not on the SID) that is below the cruise altitude. */
function descentConstraint(legs: Leg[], from: number, crzAlt: number): number {
  return legs.findIndex((l, i) => i >= from && !!l.alt && l.src !== 'sid' && l.alt.ft < crzAlt - 300);
}

/**
 * Where the descent starts, measured along the active plan from the aircraft at `pos`. Null without a
 * cruise altitude or a descent constraint, or once the T/D is behind the aircraft.
 */
export function topOfDescent(
  f: Pick<FmsState, 'crzAlt' | 'activeLeg' | 'act'>,
  pos: { lat: number; lon: number },
  legs: Leg[] = planLegs(f.act),
): TopOfDescent | null {
  if (!f.crzAlt || legs.length < 2) return null;
  const active = Math.min(Math.max(1, f.activeLeg), legs.length - 1);
  const idx = descentConstraint(legs, active, f.crzAlt);
  if (idx < 0) return null;
  const c = legs[idx];
  const beforeNm = (f.crzAlt - c.alt!.ft) / DESCENT_FT_PER_NM + DESCENT_MARGIN_NM;
  // Points along the track ahead: the aircraft, then the fixes up to the constraint.
  const pts: { lat: number; lon: number }[] = [pos, ...legs.slice(active, idx + 1)];
  const segs = pts.slice(1).map((p, i) => distanceNm(pts[i], p));
  const along = segs.reduce((a, b) => a + b, 0);
  if (along < beforeNm) return null;
  // Walk back from the constraint fix.
  let left = beforeNm;
  let i = segs.length - 1;
  while (i > 0 && segs[i] < left) left -= segs[i--];
  const seg = Math.max(0.01, segs[i]);
  const p = interpolate(pts[i], pts[i + 1], Math.max(0, 1 - left / seg));
  return { lat: p.lat, lon: p.lon, distNm: along - beforeNm, constraint: { ident: c.ident, ft: c.alt!.ft }, beforeNm };
}
