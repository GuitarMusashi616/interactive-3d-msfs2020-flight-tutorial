/**
 * The airport layout around the runway in use (runway, parallel taxiway, connectors, apron, stand) and
 * the taxi route over it. Shared by the scenery, the simulation, the lessons and the taxi map.
 *
 * Runway frame, in metres: z along the runway from its threshold, x to the LEFT of the runway heading
 * (so the taxiway and the apron, right of the runway, have a negative x).
 */
import { localEN, movePoint, type Airport, type Runway } from './navdb';
import { currentRoute } from './route';
import { angleDiff, type SimState } from './state';

export const RWY_WIDTH = 45;
export const TWY_X = -180;
export const TWY_WIDTH = 23;
export const APRON = { x: -265, width: 150, from: 0.3, to: 0.6 };
export const STAND_X = -300;
/** Where the stand is along the runway (fraction of its length). */
const STAND_AT = 0.36;

export interface P {
  x: number;
  z: number;
}

export const runwayM = (rw: Runway) => rw.lengthFt * 0.3048;
/** Taxiway connectors: distance from the threshold (the first and last reach the runway ends). */
export const connectors = (len: number) => [14, len / 4, len / 2, (len * 3) / 4, len - 14];
export const standPoint = (len: number): P => ({ x: STAND_X, z: len * STAND_AT });

const rad = (d: number) => (d * Math.PI) / 180;

export function toRunway(rw: Runway, p: { lat: number; lon: number }): P {
  const { e, n } = localEN(rw, p);
  const s = Math.sin(rad(rw.hdg));
  const c = Math.cos(rad(rw.hdg));
  return { x: -e * c + n * s, z: e * s + n * c };
}

export function fromRunway(rw: Runway, p: P): { lat: number; lon: number } {
  return movePoint(movePoint(rw, rw.hdg, p.z / 1852), rw.hdg - 90, p.x / 1852);
}

/** The runway in use at one of the flight's two airports. */
export function runwayInUse(ident: string): { ap: Airport; rw: Runway } {
  const r = currentRoute();
  return ident === r.dest.ident ? { ap: r.dest, rw: r.arrRwy } : { ap: r.origin, rw: r.depRwy };
}

export function standPosition(rw: Runway): { lat: number; lon: number; hdg: number } {
  return { ...fromRunway(rw, standPoint(runwayM(rw))), hdg: (rw.hdg + 180) % 360 };
}

/** Stand → taxiway → first connector → lined up on the runway. */
export function routeToRunway(len: number): P[] {
  const s = standPoint(len);
  const out = s.z - 60;
  return [s, { x: STAND_X, z: out }, { x: TWY_X, z: out }, { x: TWY_X, z: 14 }, { x: 0, z: 14 }, { x: 0, z: 110 }];
}

/** From the runway (slow enough to turn at `z0`) by the next exit to the stand. */
export function routeToStand(len: number, z0: number): P[] {
  const s = standPoint(len);
  const exits = connectors(len);
  const exit = exits.find((z) => z > z0 + 90) ?? exits[exits.length - 1];
  const entry = exit > s.z ? s.z + 60 : s.z - 60;
  return [{ x: 0, z: Math.min(z0, exit) }, { x: 0, z: exit }, { x: TWY_X, z: exit }, { x: TWY_X, z: entry }, { x: STAND_X, z: entry }, s];
}

/** The polyline with its corners rounded, for drawing and for following. */
export function rounded(pts: P[], radius = 32): P[] {
  const out: P[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
    const da = Math.hypot(a.x - b.x, a.z - b.z);
    const dc = Math.hypot(c.x - b.x, c.z - b.z);
    if (da < 1 || dc < 1) continue;
    const r = Math.min(radius, da / 2, dc / 2);
    const p = { x: b.x + ((a.x - b.x) / da) * r, z: b.z + ((a.z - b.z) / da) * r };
    const q = { x: b.x + ((c.x - b.x) / dc) * r, z: b.z + ((c.z - b.z) / dc) * r };
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const u = 1 - t;
      out.push({ x: u * u * p.x + 2 * u * t * b.x + t * t * q.x, z: u * u * p.z + 2 * u * t * b.z + t * t * q.z });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export interface TaxiInfo {
  ap: Airport;
  rw: Runway;
  len: number;
  /** Aircraft position and heading relative to the runway. */
  pos: P;
  rel: number;
  arriving: boolean;
  route: P[];
}

let cache: { key: string; route: P[] } = { key: '', route: [] };

/** Where the aircraft is on the airport and the route it should follow. Null in the air. */
export function taxiInfo(s: SimState): TaxiInfo | null {
  const f = s.flight;
  if (!f.onGround) return null;
  const { ap, rw } = runwayInUse(f.airport);
  const len = runwayM(rw);
  const arriving = s.taxi.arrived;
  const key = `${ap.ident}|${rw.id}|${arriving ? Math.round(s.taxi.from) : 'dep'}`;
  if (cache.key !== key) cache = { key, route: rounded(arriving ? routeToStand(len, s.taxi.from) : routeToRunway(len)) };
  return { ap, rw, len, pos: toRunway(rw, f), rel: angleDiff(rw.hdg, f.hdg), arriving, route: cache.route };
}

/** What the lessons test: `taxi.linedUp`, `taxi.atStand`, metres to go, and whether it left the pavement. */
export function taxiDerived(s: SimState) {
  const t = taxiInfo(s);
  if (!t) return { linedUp: false, atStand: false, toGo: 0, onPavement: true };
  const { pos, len } = t;
  const stand = standPoint(len);
  return {
    linedUp: Math.abs(pos.x) < 14 && Math.abs(t.rel) < 8 && pos.z > -40 && pos.z < len * 0.3,
    atStand: Math.hypot(pos.x - stand.x, pos.z - stand.z) < 22 && s.flight.gs < 2,
    toGo: Math.round(remaining(t.route, pos) / 10) * 10,
    onPavement: onPavement(pos, len),
  };
}

function nearestOn(route: P[], p: P) {
  let best = { d: Infinity, i: 0, t: 0 };
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i];
    const b = route[i + 1];
    const l2 = (b.x - a.x) ** 2 + (b.z - a.z) ** 2;
    const t = l2 ? Math.min(1, Math.max(0, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / l2)) : 0;
    const d = Math.hypot(a.x + (b.x - a.x) * t - p.x, a.z + (b.z - a.z) * t - p.z);
    if (d < best.d) best = { d, i, t };
  }
  return best;
}

function remaining(route: P[], p: P) {
  const n = nearestOn(route, p);
  let left = 0;
  for (let i = n.i; i < route.length - 1; i++) {
    const seg = Math.hypot(route[i + 1].x - route[i].x, route[i + 1].z - route[i].z);
    left += i === n.i ? seg * (1 - n.t) : seg;
  }
  return left;
}

/** The point `ahead` metres further along the route (for the test pilot and the map's arrow). */
export function pointAhead(route: P[], p: P, ahead: number): P {
  const n = nearestOn(route, p);
  let left = ahead;
  let at = { x: route[n.i].x + (route[n.i + 1].x - route[n.i].x) * n.t, z: route[n.i].z + (route[n.i + 1].z - route[n.i].z) * n.t };
  for (let i = n.i + 1; i < route.length; i++) {
    const seg = Math.hypot(route[i].x - at.x, route[i].z - at.z);
    if (seg >= left) return { x: at.x + ((route[i].x - at.x) / seg) * left, z: at.z + ((route[i].z - at.z) / seg) * left };
    left -= seg;
    at = route[i];
  }
  return at;
}

export function onPavement(p: P, len: number): boolean {
  const m = 6; // the wheels, not the cockpit
  if (p.z < -70 || p.z > len + 70) return false;
  if (Math.abs(p.x) < RWY_WIDTH / 2 + m) return true;
  if (Math.abs(p.x - TWY_X) < TWY_WIDTH / 2 + m) return true;
  if (Math.abs(p.x - APRON.x) < APRON.width / 2 + m && p.z > len * APRON.from - m && p.z < len * APRON.to + m) return true;
  return p.x < 0 && p.x > TWY_X && connectors(len).some((z) => Math.abs(p.z - z) < TWY_WIDTH / 2 + 22);
}
