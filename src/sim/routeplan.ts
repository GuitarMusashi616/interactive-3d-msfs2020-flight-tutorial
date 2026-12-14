/**
 * Geometry of the trainer's standard flight for the chosen route: the flight plan the lessons build,
 * the gate, the top of descent. Used by the scenario presets and by procedure templating.
 */
import { emptyPlan, planLegs, type Leg, type Plan } from './fms';
import { bearingDeg, distanceNm, findFix, interpolate, movePoint, type RouteInfo } from './navdb';

/** The plan the FMS lessons build: runway, SID, airway to the IAF, ILS via the IAF transition. */
export function standardPlan(r: RouteInfo): Plan {
  return {
    ...emptyPlan(),
    origin: r.origin.ident,
    dest: r.dest.ident,
    depRwy: r.depRwy.id,
    sid: r.sid.name,
    route: [{ via: r.airway, to: r.iaf }],
    approach: r.approach.name,
    appTrans: r.iaf,
  };
}

export function standardLegs(r: RouteInfo): Leg[] {
  return planLegs(standardPlan(r));
}

/** Parking position: beside the departure runway (the original KJFK spot for the handmade route). */
export function gatePosition(r: RouteInfo): { lat: number; lon: number; hdg: number } {
  if (r.handmade) return { lat: 40.629, lon: -73.7735, hdg: 44 };
  const rw = r.depRwy;
  const along = movePoint(rw, rw.hdg, (rw.lengthFt * 0.3) / 6076);
  const p = movePoint(along, rw.hdg + 90, 0.17);
  return { ...p, hdg: rw.hdg };
}

/**
 * A point `nm` before a fix, measured back along the plan legs. Returns the point, the track there
 * and the index of the leg the aircraft is flying (the next fix ahead).
 */
export function pointBefore(legs: Leg[], ident: string, nm: number) {
  let i = legs.findIndex((l) => l.ident === ident);
  if (i < 1) i = Math.max(1, legs.length - 1);
  let left = nm;
  while (i > 1) {
    const seg = distanceNm(legs[i - 1], legs[i]);
    if (seg >= left) break;
    left -= seg;
    i--;
  }
  const a = legs[i - 1];
  const b = legs[i];
  const seg = Math.max(0.01, distanceNm(a, b));
  const p = interpolate(a, b, Math.max(0, 1 - left / seg));
  return { lat: p.lat, lon: p.lon, hdg: bearingDeg(p, b), legIndex: i };
}

/** Just past the top of descent for a 3° path to the IAF constraint (reached 2 NM before the fix). */
export function todPoint(r: RouteInfo) {
  const nm = (r.cruiseAlt - r.iafAlt) / 318 + 1;
  return pointBefore(standardLegs(r), r.iaf, nm);
}

/** Where the "descent" lesson starts: ~20 NM before the top of descent, level at cruise. */
export function descentStart(r: RouteInfo) {
  const nm = (r.cruiseAlt - r.iafAlt) / 318 + 22;
  return pointBefore(standardLegs(r), r.iaf, nm);
}

/** Where the "cruise" lesson starts: 8 NM before the first airway fix after the SID, still climbing. */
export function cruiseStart(r: RouteInfo) {
  const fix = r.awyFixes[1] ?? r.iaf;
  return pointBefore(standardLegs(r), fix, 8);
}

export function fixPos(ident: string) {
  const f = findFix(ident);
  return f ? { lat: f.lat, lon: f.lon } : null;
}
