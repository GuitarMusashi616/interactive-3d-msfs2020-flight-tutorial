/**
 * Template variables for the procedure JSON files: "{origin}", "{crzAlt}", … are replaced with values
 * from the chosen route, so the same lessons work for any origin / destination. A string that is only
 * "{name}" and whose value is a number becomes that number.
 */
import { currentFlightId, type AircraftId } from '../config';
import { movePoint, type RouteInfo } from '../sim/navdb';
import { definitionOf } from '../aircraft/definitions';
import { cruiseStart, descentStart, standardLegs, standardPlan, todPoint } from '../sim/routeplan';
import { topOfDescent } from '../fms/descent';
import { PROFILES } from '../aircraft';
import { fromRunway, standPosition } from '../sim/taxi';

const r100 = (v: number) => Math.round(v / 100) * 100;
const r10 = (v: number) => Math.round(v / 10) * 10;
const fmtFt = (v: number) => v.toLocaleString('en-US');
const hdg3 = (v: number) => String(Math.round(v) % 360 || 360).padStart(3, '0');
const wrap = (v: number) => ((Math.round(v) % 360) + 360) % 360 || 360;

export type Vars = Record<string, string | number>;

export function routeVars(r: RouteInfo, aircraft: AircraftId): Vars {
  const sidLegs = r.sid.legs.map((l) => l.ident);
  const tod = todPoint(r);
  const todLeg = Math.max(1, tod.legIndex);
  const mins = movePoint(r.arrRwy, (r.arrRwy.hdg + 180) % 360, 0.55);
  const depHdg = Math.round(r.depRwy.hdg) % 360 || 360;
  const vectorHdg = wrap(r10(depHdg + 16));
  const initAlt = r.sid.legs[0]?.alt?.ft ?? r100(r.origin.elevFt + 5000);
  const climbAlt = r.sid.legs[r.sid.legs.length - 1]?.alt?.ft ?? 10000;
  const lsk = `R${r.depRwyIndex + 1}`;
  const crzFl = String(Math.round(r.cruiseAlt / 100)).padStart(3, '0');
  const lineUp = fromRunway(r.depRwy, { x: 0, z: 70 });
  const stand = standPosition(r.arrRwy);
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  // Top of descent (the FMS core's, as on the ND) from where the cruise and descent lessons start, and
  // the time to it at the aircraft's cruise speed (ground speed as the simulator computes it, no wind).
  const legs = standardLegs(r);
  const plan = standardPlan(r);
  const todFrom = (p: { lat: number; lon: number; legIndex: number }) => topOfDescent({ crzAlt: r.cruiseAlt, activeLeg: p.legIndex, act: plan }, p, legs);
  const crzGs = PROFILES[aircraft].presetSpeeds.cruise * (1 + (r.cruiseAlt / 1000) * 0.017);
  const todCruise = todFrom(cruiseStart(r));
  const todDescent = todFrom(descentStart(r));
  const nm = (v: number | undefined) => Math.round(v ?? 0);
  const min = (v: number | undefined) => Math.max(1, Math.round(((v ?? 0) / crzGs) * 60));
  return {
    /** The flight ID from the menu (or the aircraft's default), typed into the FMS. */
    flightId: currentFlightId(),
    origin: r.origin.ident,
    dest: r.dest.ident,
    originName: r.origin.name ?? r.origin.ident,
    destName: r.dest.name ?? r.dest.ident,
    depRwy: r.depRwy.id,
    arrRwy: r.arrRwy.id,
    depRwyLsk: lsk,
    depRwyLskLower: lsk.toLowerCase(),
    depRwyLskText: `${r.depRwyIndex + 1}R`,
    /** A320 DEPARTURE page: runways are listed from LSK 2L. */
    abRwyLsk: `L${r.depRwyIndex + 2}`,
    abRwyLskLower: `l${r.depRwyIndex + 2}`,
    abRwyLskText: `${r.depRwyIndex + 2}L`,
    sid: r.sid.name,
    sidFirst: sidLegs[0],
    sidEnd: sidLegs[sidLegs.length - 1],
    airway: r.airway,
    awyText: r.awyFixes.join('–'),
    iaf: r.iaf,
    iafAlt: r.iafAlt,
    iafAltText: fmtFt(r.iafAlt),
    iafAltMax: r.iafAlt + 600,
    /** The descent's speed check continues by itself below this (under 10,000 ft, above the IAF level-off). */
    speedCheckAlt: Math.min(9500, r.iafAlt + 500),
    speedCheckAltText: fmtFt(Math.min(9500, r.iafAlt + 500)),
    cf: r.cf,
    cfAlt: r.cfAlt,
    ff: r.ff,
    ffAlt: r.ffAlt,
    appr: r.approach.name,
    apprShort: r.approach.name.replace(' ', ''),
    ilsFreq: r.ils.freq,
    ilsIdent: r.ils.ident,
    ilsCrs: r.ils.course,
    crzAlt: r.cruiseAlt,
    crzFl,
    crzText: `FL${crzFl}`,
    depHdg,
    depHdg3: hdg3(depHdg),
    vectorHdg,
    vectorHdg3: hdg3(vectorHdg),
    initAlt,
    initAltText: fmtFt(initAlt),
    climbAlt,
    climbAltText: fmtFt(climbAlt),
    climbAltMin: climbAlt - 100,
    liftAlt: r.origin.elevFt + 60,
    accelAlt: r.origin.elevFt + 1037,
    thrRedAlt: r.origin.elevFt + 1500,
    arrElev: r.arrRwy.elevFt,
    todLat: Math.round(tod.lat * 1e5) / 1e5,
    todLon: Math.round(tod.lon * 1e5) / 1e5,
    todLeg,
    /** T/D: NM before the IAF, and distance / minutes to it from the cruise and descent lessons' starts. */
    todBeforeNm: nm(todCruise?.beforeNm ?? todDescent?.beforeNm),
    todCruiseNm: nm(todCruise?.distNm),
    todCruiseMin: min(todCruise?.distNm),
    todDescentNm: nm(todDescent?.distNm),
    todDescentMin: min(todDescent?.distNm),
    minsLat: Math.round(mins.lat * 1e5) / 1e5,
    minsLon: Math.round(mins.lon * 1e5) / 1e5,
    minsAlt: Math.round(r.arrRwy.elevFt + 50 + 0.55 * 318),
    legsText: [`RW${r.depRwy.id}`, ...sidLegs, ...r.awyFixes.slice(1), r.dest.ident].join(', '),
    /** Lined up on the departure runway, and the stand at the destination (Skip on the taxi steps). */
    lineLat: r6(lineUp.lat),
    lineLon: r6(lineUp.lon),
    lineHdg: r.depRwy.hdg,
    standLat: r6(stand.lat),
    standLon: r6(stand.lon),
    standHdg: stand.hdg,
    distNm: Math.round(r.distanceNm),
    ...definitionOf(aircraft).lessonVars?.(r),
  };
}

const WHOLE = /^\{([A-Za-z0-9]+)\}$/;
const PART = /\{([A-Za-z0-9]+)\}/g;

/** Deep-replaces {name} placeholders (always as text inside "keys"). Unknown names go to `missing`. */
export function applyVars<T>(value: T, vars: Vars, missing: Set<string>): T {
  const walk = (v: unknown, text: boolean): unknown => {
    if (typeof v === 'string') {
      const m = WHOLE.exec(v);
      if (m && m[1] in vars) return text ? String(vars[m[1]]) : vars[m[1]];
      return v.replace(PART, (all, k: string) => {
        if (k in vars) return String(vars[k]);
        missing.add(k);
        return all;
      });
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, text));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, text || k === 'keys')]));
    return v;
  };
  return walk(value, false) as T;
}
