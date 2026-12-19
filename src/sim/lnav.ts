/** Lateral navigation: the leg being flown, how far off it the aircraft is, and the turn to the next one. */
import { planLegs } from '../fms/plan';
import type { FmsState, Leg } from '../fms/types';
import { bearingDeg, distanceNm } from './navdb';
import { angleDiff, clamp, type S, type SimState } from './state';

const R_NM = 3440.065;
const DEG = Math.PI / 180;
type Pos = { lat: number; lon: number };

export interface ActiveLeg {
  legs: Leg[];
  /** Start of the leg: the last waypoint, or where DIRECT TO was pressed. */
  from: Pos | null;
  to: Leg;
  next: Leg | undefined;
  index: number;
  direct: boolean;
}

const memo = new WeakMap<object, Leg[]>();
/** The active plan's legs; worked out once per version of the plan. */
export function activeLegs(fms: FmsState): Leg[] {
  let legs = memo.get(fms.act);
  if (!legs) memo.set(fms.act, (legs = planLegs(fms.act)));
  return legs;
}

export function activeLeg(fms: FmsState, legs = activeLegs(fms)): ActiveLeg | null {
  const index = Math.max(fms.activeLeg, legs.length > 1 ? 1 : 0);
  const to = legs[index];
  if (!to) return null;
  const direct = fms.direct?.ident === to.ident;
  return { legs, index, to, next: legs[index + 1], direct, from: direct ? fms.direct : (legs[index - 1] ?? null) };
}

export interface Track {
  /** Course of the leg where the aircraft is. */
  course: number;
  /** Off track (NM), + = aircraft left of the course. */
  xtk: number;
  /** Still to fly along the leg (NM); negative once past the waypoint. */
  toGo: number;
}

export function trackOf(p: Pos, leg: ActiveLeg): Track {
  const d = distanceNm(p, leg.to);
  const bearing = bearingDeg(p, leg.to);
  if (!leg.from || distanceNm(leg.from, leg.to) < 0.05) return { course: bearing, xtk: 0, toGo: d };
  const off = angleDiff(bearingDeg(leg.to, leg.from), bearingDeg(leg.to, p));
  return {
    course: (bearing - off + 720) % 360,
    xtk: Math.asin(Math.sin(d / R_NM) * Math.sin(off * DEG)) * R_NM,
    toGo: Math.atan(Math.tan(d / R_NM) * Math.cos(off * DEG)) * R_NM,
  };
}

/** Turn radius (NM) at a ground speed (kt) and bank. */
const radius = (gs: number, bank: number) => (gs * gs) / (11.26 * Math.tan(bank * DEG)) / 6076;

/** Moves on to the next waypoint: early enough to turn onto the next leg when NAV flies, else when abeam. */
export function sequence(s: S, legs: Leg[], bank: number) {
  if (s.fms.activeLeg < 1 && legs.length > 1) s.fms.activeLeg = 1;
  const leg = activeLeg(s.fms as FmsState, legs);
  if (!leg?.next) return;
  const f = s.flight;
  const t = trackOf(f, leg);
  let lead = 0;
  if (s.fgc.lat === 'NAV') {
    const turn = Math.min(120, Math.abs(angleDiff(bearingDeg(f, leg.to), bearingDeg(leg.to, leg.next))));
    const length = leg.from ? distanceNm(leg.from, leg.to) : 99;
    lead = Math.min(radius(f.gs, bank) * Math.tan((turn / 2) * DEG) + (f.gs / 3600) * 2, length * 0.5, 8);
  } else if (Math.abs(t.xtk) > 8) return; // vectors, far away from the route
  if (t.toGo > lead || (lead > 0 && Math.abs(t.xtk) > 3 && t.toGo > 0)) return;
  s.fms.activeLeg = leg.index + 1;
  s.fms.direct = null;
}

/** Heading that joins the leg (at up to 45°) and then keeps to it; null: nothing left to follow. */
export function navHeading(s: S | SimState, legs: Leg[]): number | null {
  const leg = activeLeg(s.fms as FmsState, legs);
  if (!leg) return null;
  const f = s.flight;
  const t = trackOf(f, leg);
  if (!leg.next && t.toGo < 0.1) return null;
  const gain = 30 * Math.min(1, 150 / Math.max(60, f.gs)); // degrees per NM
  return (t.course + clamp(t.xtk * gain, -45, 45) + 360) % 360;
}

/** What NAV is about to do, for the pilot. */
export function navMessage(s: S | SimState): string | void {
  const leg = activeLeg(s.fms as FmsState);
  if (!leg || s.flight.onGround) return;
  const { xtk } = trackOf(s.flight, leg);
  if (Math.abs(xtk) > 1) return `NAV: ${Math.abs(xtk).toFixed(1)} NM off the route. It turns to join the leg to ${leg.to.ident} by itself.`;
}
