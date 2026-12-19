/**
 * Template variables for the procedure JSON files: "{origin}", "{crzAlt}", … are replaced with values
 * from the chosen route, so the same lessons work for any origin / destination. A string that is only
 * "{name}" and whose value is a number becomes that number.
 */
import { currentFlightId, type AircraftId } from '../config';
import { movePoint } from '../sim/navdb';
import { lessonEntries, selText, type LessonVars } from '../fms/lessons';
import { sidBody } from '../fms/plan';
import { type RouteInfo } from '../sim/route';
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

export type Vars = LessonVars;

export function routeVars(r: RouteInfo, aircraft: AircraftId): Vars {
  const sidProcLegs = r.sid ? [...sidBody(r.sid, r.depRwy.id), ...(r.sid.transitions.find((t) => t.name === r.sidTrans)?.legs ?? [])] : [];
  const sidLegs = sidProcLegs.filter((l) => !l.pseudo).map((l) => l.ident);
  const tod = todPoint(r);
  const todLeg = Math.max(1, tod.legIndex);
  const mins = movePoint(r.arrRwy, (r.arrRwy.hdg + 180) % 360, 0.55);
  const depHdg = Math.round(r.depRwy.hdg) % 360 || 360;
  const vectorHdg = wrap(r10(depHdg + 16));
  // Initial altitude: the SID's highest "at" / "at or below" constraint (the top of the climb it allows),
  // else 5,000 ft above the field; then the climb to 10,000 ft (both below the cruise altitude).
  const tops = sidProcLegs.map((l) => l.alt).filter((a) => a && (a.kind === '@' || a.kind === 'B') && a.ft >= r.origin.elevFt + 2000).map((a) => a!.ft);
  const initAlt = Math.min(r.cruiseAlt, tops.length ? Math.max(...tops) : r100(r.origin.elevFt + 5000));
  const climbAlt = Math.min(r.cruiseAlt, Math.max(initAlt, 10000));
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
  const base: Vars = {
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
    hasSid: !!r.sid,
    noSid: !r.sid,
    sid: r.sid?.name ?? 'NO SID',
    sidFirst: sidLegs[0] ?? r.sidEnd,
    sidEnd: r.sidEnd,
    hasSidTrans: !!r.sidTrans,
    sidTrans: r.sidTrans ?? '',
    sidText: r.sid ? `${r.sid.name}${r.sidTrans ? ` with the ${r.sidTrans} transition` : ''}` : 'no SID (direct from the runway)',
    hasStar: !!r.star,
    noStar: !r.star,
    star: r.star?.name ?? 'NO STAR',
    hasStarTrans: !!r.starTrans,
    starTrans: r.starTrans ?? '',
    starText: r.star ? `${r.starTrans ? `${r.starTrans} transition of the ` : ''}${r.star.name} arrival` : 'no STAR',
    appTrans: r.appTrans,
    hasAppTrans: r.appTrans !== 'VECTORS',
    appTransText: r.appTrans === 'VECTORS' ? 'VECTORS (no transition)' : r.appTrans,
    airway: r.airway || 'DIRECT',
    hasRoute: r.route.length > 0,
    noRoute: r.route.length === 0,
    routeText: r.route.map((e) => (e.via === 'DIRECT' ? `DCT ${e.to}` : `${e.via} ${e.to}`)).join(' ') || 'DCT',
    routeCount: r.route.length,
    lastRouteIndex: Math.max(0, r.route.length - 1),
    lastTo: r.route[r.route.length - 1]?.to ?? r.sidEnd,
    route: lessonEntries(r).map((e) => ({ i: e.i, via: e.via, to: e.to, awy: e.awy, dct: !e.awy, sel: e.sel, selText: selText(e), n: e.i + 1 })),
    navSource: r.example ? 'generated example' : 'MSFS 2020 navigation data',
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
    originElev: r.origin.elevFt,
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
    legsText: (() => {
      const ids = r.legs.filter((l) => !l.pseudo).map((l) => l.ident);
      return ids.length > 14 ? `${ids.slice(0, 7).join(', ')}, …, ${ids.slice(-5).join(', ')}` : ids.join(', ');
    })(),
    /** Lined up on the departure runway, and the stand at the destination (Skip on the taxi steps). */
    lineLat: r6(lineUp.lat),
    lineLon: r6(lineUp.lon),
    lineHdg: r.depRwy.hdg,
    standLat: r6(stand.lat),
    standLon: r6(stand.lon),
    standHdg: stand.hdg,
    distNm: Math.round(r.distanceNm),
  };
  // The aircraft's variables; its `route` items add to the shared ones (the keys of each entry).
  const own = definitionOf(aircraft).lessonVars?.(r) ?? {};
  const route = base.route as Vars[];
  const ownRoute = (own.route ?? []) as Vars[];
  return { ...base, ...own, route: route.map((e, k) => ({ ...e, ...ownRoute[k] })) };
}

const WHOLE = /^\{([A-Za-z0-9]+)\}$/;
const PART = /\{([A-Za-z0-9]+)\}/g;

const truthy = (v: unknown) => (Array.isArray(v) ? v.length > 0 : !!v && v !== '0');

/**
 * Deep-replaces {name} placeholders (always as text inside "keys"). An array item that is only "{name}"
 * of a list variable is replaced by the list's items (key sequences). Unknown names go to `missing`.
 */
export function applyVars<T>(value: T, vars: Vars, missing: Set<string>): T {
  const walk = (v: unknown, text: boolean): unknown => {
    if (typeof v === 'string') {
      const m = WHOLE.exec(v);
      if (m && m[1] in vars) {
        const x = vars[m[1]];
        return text && !Array.isArray(x) ? String(x) : x;
      }
      return v.replace(PART, (all, k: string) => {
        if (k in vars) return String(vars[k]);
        missing.add(k);
        return all;
      });
    }
    if (Array.isArray(v))
      return v.flatMap((x) => {
        const m = typeof x === 'string' ? WHOLE.exec(x) : null;
        const list = m && vars[m[1]];
        return Array.isArray(list) ? list.map((y) => (typeof y === 'string' ? y : walk(y, text))) : [walk(x, text)];
      });
    // Object keys are templated too ("fmsWork.route.{i}.to").
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [walk(k, true) as string, walk(x, text || k === 'keys')]));
    return v;
  };
  return walk(value, false) as T;
}

/**
 * Expands the step list of a procedure before validation:
 *   { "when": "{name}", … }            the step (or group) is left out when the variable is false / empty
 *                                     ("!{name}": when it is true / not empty);
 *   { "id": …, "steps": [ … ] }        a group: its steps in its place;
 *   { "id": …, "each": "name", "steps": [ … ] }
 *                                     the group once per item of list variable `name`, with the item's
 *                                     variables added ({i}, {via}, {to}, …); step ids get "-<i>" appended.
 * Each step is templated with its variables here (applyVars).
 */
export function expandSteps(steps: unknown, vars: Vars, missing: Set<string>): unknown {
  if (!Array.isArray(steps)) return steps;
  const out: unknown[] = [];
  const visit = (list: unknown[], v: Vars, suffix: string) => {
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') {
        out.push(raw);
        continue;
      }
      const { when, each, steps: inner, ...step } = raw as Record<string, unknown>;
      if (typeof when === 'string') {
        const m = /^(!?)\{([A-Za-z0-9]+)\}$/.exec(when.trim());
        if (!m || !(m[2] in v)) missing.add(m ? m[2] : when);
        else if (truthy(v[m[2]]) === !!m[1]) continue;
      }
      if (Array.isArray(inner)) {
        if (typeof each === 'string') {
          const items = v[each];
          if (!Array.isArray(items)) missing.add(each);
          else (items as Vars[]).forEach((item, k) => visit(inner, { ...v, ...(item as Vars) }, `${suffix}-${k}`));
        } else visit(inner, v, suffix);
        continue;
      }
      const s = applyVars(step, v, missing);
      if (suffix && typeof s.id === 'string') s.id += suffix;
      out.push(s);
    }
  };
  visit(steps, vars, '');
  return out;
}
