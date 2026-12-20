/**
 * The flight's route, which every lesson and practice flight uses: departure runway, SID and its
 * transition, the airways, STAR and its transition, the approach and its transition.
 *
 * With the real navigation database (src/sim/navdata.ts) it is a real route:
 * - runways: the closest to the direction of flight (or the menu's choice); the arrival runway has an
 *   ILS approach whenever the airport has one;
 * - SID + transition: the one whose exit gives the shortest total distance to the destination;
 * - STAR + transition: the one whose entry gives the shortest total distance from the origin;
 * - approach transition: the one that starts where the STAR ends (else radar vectors);
 * - en route: airways found by src/sim/routefind.ts (direct when there is no sensible airway route).
 * Gaps in the real data are filled with generated examples: no SID → direct from the runway; no ILS
 * approach at the destination → a generated ILS ("example" parts are fictional).
 *
 * Without the database the whole route is generated (fictional SID, airway, approach fixes and ILS),
 * as before; KJFK → KBOS then keeps its hand-made example route.
 */
import { emptyPlan, planLegs, sidBody, starBody } from '../fms/plan';
import type { Leg, Plan, RouteEntry } from '../fms/types';
import { findAirwayRoute } from './routefind';
import { navDataLoaded } from './navdata';
import {
  AIRPORTS,
  AIRWAYS,
  APPROACHES,
  SIDS,
  STARS,
  addGeneratedFix,
  applyNavData,
  bearingDeg,
  clearGenerated,
  distanceNm,
  findAirport,
  findFix,
  airwaySegment,
  bumpNavEpoch,
  hasRealData,
  isAirway,
  interpolate,
  movePoint,
  type Airport,
  type Approach,
  type ProcLeg,
  type Runway,
  type Sid,
  type Star,
} from './navdb';

export interface RouteRequest {
  origin: string;
  dest: string;
  depRwy?: string;
  arrRwy?: string;
  cruiseAlt: number;
  /** The pilot's route ("SUMMR2.MCKEY Q480 IGN DCT ORW POLI1C"), in place of the automatic one. */
  route?: string;
}

export interface RouteInfo {
  origin: Airport;
  dest: Airport;
  depRwy: Runway;
  arrRwy: Runway;
  /** Index of the departure runway in the origin's runway list. */
  depRwyIndex: number;
  sid: Sid | null;
  sidTrans: string | null;
  /** En-route entries from the end of the departure to the start of the arrival. */
  route: RouteEntry[];
  star: Star | null;
  starTrans: string | null;
  approach: Approach;
  /** Approach transition ('VECTORS' for none). */
  appTrans: string;
  ils: { ident: string; freq: string; course: number };
  /** Last fix of the departure (SID + transition), or the runway. */
  sidEnd: string;
  /** The first fix after the departure (where the cruise lesson starts). */
  cruiseFix: string;
  /** The first altitude constraint of the arrival below cruise: the descent is planned to it. */
  iaf: string;
  iafAlt: number;
  /** The approach fixes before the final approach fix, and the final approach fix. */
  cf: string;
  cfAlt: number;
  ff: string;
  ffAlt: number;
  /** First airway of the route ('' when it is all direct), and the route's fixes (for the lessons' texts). */
  airway: string;
  awyFixes: string[];
  cruiseAlt: number;
  /** Plan distance along the route (NM). */
  distanceNm: number;
  /** Great-circle distance (NM). */
  directNm: number;
  /** The standard plan's legs. */
  legs: Leg[];
  /** The whole route is the generated example (no real database). */
  example: boolean;
  /** The hand-made KJFK → KBOS example. */
  handmade: boolean;
  /** The route as a flight plan string ("SID.TRANS AWY FIX … TRANS.STAR"). */
  text: string;
  /** Why the pilot's route string could not be used (the automatic route is flown then). */
  routeError?: string;
}

let current: RouteInfo | null = null;
let currentKey = '';

/** Runway whose heading is closest to a course. */
export function bestRunway(ap: Airport, course: number, among = ap.runways): Runway {
  const diff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
  return [...among].sort((a, b) => diff(a.hdg, course) - diff(b.hdg, course))[0] ?? ap.runways[0];
}

/**
 * Highest sensible cruise altitude for a trip: room to climb at ~300 ft/NM on average (airliners climb ever more
 * slowly up high; a slow turboprop climbs more steeply per mile), to descend at ~318 ft/NM (3°), and to cruise
 * for at least the last 15 % of the way.
 */
export function maxCruiseFor(distNm: number, ceiling: number, climbFtPerNm = 300): number {
  const fit = Math.floor(((distNm * 0.85 - 20) / (1 / climbFtPerNm + 1 / 318)) / 1000) * 1000;
  return Math.max(6000, Math.min(ceiling, fit));
}

/**
 * The automatic cruise level (menu "Auto"): the highest sensible one for the trip (maxCruiseFor), lowered to
 * the semicircular rule if needed: odd thousands flying east (course 000–179°), even thousands flying west.
 */
export function autoCruiseFor(distNm: number, ceiling: number, courseDeg: number, climbFtPerNm = 300): number {
  let alt = maxCruiseFor(distNm, ceiling, climbFtPerNm);
  const east = ((courseDeg % 360) + 360) % 360 < 180;
  if (((alt / 1000) % 2 === 1) !== east) alt -= 1000;
  return Math.max(6000, alt);
}

/** The turn (degrees, 0–180) at b, flying a → b → c. */
function turnDeg(a: { lat: number; lon: number }, b: { lat: number; lon: number }, c: { lat: number; lon: number }): number {
  if (distanceNm(a, b) < 0.5 || distanceNm(b, c) < 0.5) return 0;
  return Math.abs(((bearingDeg(b, c) - bearingDeg(a, b) + 540) % 360) - 180);
}

/** NM added for a turn of more than 90° at `b` (from the course a → b onto b → c). */
function turnPenalty(a: { lat: number; lon: number } | undefined, b: { lat: number; lon: number }, c: { lat: number; lon: number }): number {
  if (!a || distanceNm(a, b) < 0.5 || distanceNm(b, c) < 0.5) return 0;
  const turn = Math.abs(((bearingDeg(b, c) - bearingDeg(a, b) + 540) % 360) - 180);
  return turn > 90 ? (turn - 90) * 0.6 : 0;
}

/** The plan the FMS lessons build. */
export function standardPlan(r: RouteInfo): Plan {
  return {
    ...emptyPlan(),
    origin: r.origin.ident,
    dest: r.dest.ident,
    depRwy: r.depRwy.id,
    sid: r.sid?.name ?? null,
    sidTrans: r.sidTrans,
    route: r.route.map((e) => ({ ...e })),
    star: r.star?.name ?? null,
    starTrans: r.starTrans,
    approach: r.approach.name,
    appTrans: r.appTrans,
  };
}

/** (Re)builds the route for a flight. Idempotent for the same request. */
export function setRoute(req: RouteRequest): RouteInfo {
  const key = JSON.stringify(req);
  if (current && key === currentKey) return current;
  applyNavData();
  clearGenerated();
  const origin = findAirport(req.origin) ?? findAirport('KJFK')!;
  const dest = findAirport(req.dest) ?? findAirport('KBOS')!;
  const info = hasRealData(origin.ident) && hasRealData(dest.ident) ? realRoute(req, origin, dest) : exampleRoute(req, origin, dest);
  // The example generator changes the procedure lists: cached plan legs are out of date.
  bumpNavEpoch();
  finish(info);
  current = info;
  currentKey = key;
  return info;
}

export function currentRoute(): RouteInfo {
  return current ?? setRoute({ origin: 'KJFK', dest: 'KBOS', depRwy: '04L', arrRwy: '04R', cruiseAlt: 24000 });
}

// ───────────────────────────── route strings ─────────────────────────────

export interface ParsedRoute {
  sid: Sid | null;
  sidTrans: string | null;
  route: RouteEntry[];
  star: Star | null;
  starTrans: string | null;
  error?: string;
}

/**
 * Reads a flight plan string: an optional SID first ("SUMMR2", "SUMMR2.MCKEY" or "SUMMR2 MCKEY"), then
 * airway / fix pairs and fixes (a fix alone, or after DCT, is a direct leg), then an optional STAR last
 * ("POLI1C", "CREAM.POLI1C" or "POLI1C.CREAM"). The airports' idents may start and end it.
 * Same-name fixes: the one nearest to where the route is.
 */
export function parseRouteString(text: string, origin: Airport, dest: Airport, depRwy: string, arrRwy: string): ParsedRoute {
  const out: ParsedRoute = { sid: null, sidTrans: null, route: [], star: null, starTrans: null };
  const tok = text.toUpperCase().split(/\s+/).filter(Boolean);
  if (tok[0] === origin.ident) tok.shift();
  if (tok[tok.length - 1] === dest.ident) tok.pop();
  const fail = (error: string) => ({ ...out, error });
  // SID first.
  const [s0, t0] = (tok[0] ?? '').split('.');
  const sid = (SIDS[origin.ident] ?? []).find((x) => x.name === s0);
  let at: { ident: string; lat: number; lon: number } = { ident: `RW${depRwy}`, ...(origin.runways.find((r) => r.id === depRwy) ?? origin) };
  if (sid) {
    if (!sid.runways.includes(depRwy)) return fail(`${sid.name} does not serve runway ${depRwy}`);
    tok.shift();
    let trans = t0 ?? null;
    if (!trans && tok[0] && sid.transitions.some((t) => t.name === tok[0])) trans = tok.shift()!;
    if (trans && !sid.transitions.some((t) => t.name === trans)) return fail(`${sid.name} has no ${trans} transition`);
    out.sid = sid;
    out.sidTrans = trans;
    const legs = [...sidBody(sid, depRwy), ...(sid.transitions.find((t) => t.name === trans)?.legs ?? [])];
    const end = [...legs].reverse().find((l) => l.lat !== undefined && !l.pseudo);
    if (end) at = { ident: end.ident, lat: end.lat!, lon: end.lon! };
  }
  // STAR last.
  const last = tok[tok.length - 1] ?? '';
  const parts = last.split('.');
  const stars = STARS[dest.ident] ?? [];
  const star = stars.find((x) => parts.includes(x.name));
  if (star) {
    if (!star.runways.includes(arrRwy)) return fail(`${star.name} does not serve runway ${arrRwy}`);
    tok.pop();
    let trans = parts.find((p) => p !== star.name) ?? null;
    // "… CREAM POLI1C": the route's last fix names the transition.
    if (!trans && tok.length && star.transitions.some((t) => t.name === tok[tok.length - 1])) trans = tok[tok.length - 1];
    if (trans && !star.transitions.some((t) => t.name === trans)) return fail(`${star.name} has no ${trans} transition`);
    out.star = star;
    out.starTrans = trans;
  }
  // En route.
  const ctx = [origin.ident, dest.ident];
  for (let i = 0; i < tok.length; i++) {
    const t = tok[i];
    if (t === 'DCT' || t === 'DIRECT') continue;
    if (tok[i - 1] !== 'DCT' && isAirway(t) && i + 1 < tok.length) {
      const to = tok[++i];
      const seg = airwaySegment(t, at, to);
      if (!seg?.length) return fail(`${t} does not join ${at.ident} to ${to}`);
      const end = seg[seg.length - 1];
      out.route.push({ via: t, to, lat: end.lat, lon: end.lon });
      at = { ident: to, lat: end.lat, lon: end.lon };
      continue;
    }
    const f = findFix(t, ctx, at);
    if (!f) return fail(`${t} is not in the database`);
    out.route.push({ via: 'DIRECT', to: t, lat: f.lat, lon: f.lon });
    at = { ident: t, lat: f.lat, lon: f.lon };
  }
  return out;
}

/** The runways a route string's SID / STAR serve (undefined: it names none). */
export function routeRunways(text: string | undefined, origin: Airport, dest: Airport): { dep?: string[]; arr?: string[] } {
  const tok = (text ?? '').toUpperCase().split(/\s+/).filter((t) => t && t !== origin.ident && t !== dest.ident);
  const sid = (SIDS[origin.ident] ?? []).find((x) => x.name === tok[0]?.split('.')[0]);
  const last = tok[tok.length - 1]?.split('.') ?? [];
  const star = (STARS[dest.ident] ?? []).find((x) => last.includes(x.name));
  return { dep: sid?.runways, arr: star?.runways };
}

/** A route as a flight plan string. */
export function routeString(r: { sid: Sid | null; sidTrans: string | null; route: RouteEntry[]; star: Star | null; starTrans: string | null }): string {
  const parts: string[] = [];
  if (r.sid) parts.push(r.sidTrans ? `${r.sid.name}.${r.sidTrans}` : r.sid.name);
  for (const e of r.route) parts.push(...(e.via === 'DIRECT' ? ['DCT', e.to] : [e.via, e.to]));
  if (r.star) parts.push(r.starTrans ? `${r.starTrans}.${r.star.name}` : r.star.name);
  return parts.join(' ') || 'DCT';
}

const round100 = (v: number) => Math.round(v / 100) * 100;
const pos = (l: ProcLeg | undefined) => (l && l.lat !== undefined && l.lon !== undefined ? { ident: l.ident, lat: l.lat, lon: l.lon } : null);
const pathNm = (pts: { lat: number; lon: number }[]) => pts.slice(1).reduce((d, p, i) => d + distanceNm(pts[i], p), 0);

// ───────────────────────────── real route ─────────────────────────────

/**
 * Runways: the menu's; else those the route string's SID / STAR serve; else into the direction of flight,
 * preferring a departure runway with a SID and an arrival runway with an ILS approach.
 */
export function chooseRunways(req: Pick<RouteRequest, 'depRwy' | 'arrRwy' | 'route'>, origin: Airport, dest: Airport): { depRwy: Runway; arrRwy: Runway } {
  const course = bearingDeg(origin, dest);
  const sids = SIDS[origin.ident] ?? [];
  const apps = (APPROACHES[dest.ident] ?? []).filter((a) => !a.example);
  // Departure runway: the menu's, else into the direction of flight, preferring one with a SID.
  const withSid = origin.runways.filter((r) => sids.some((s) => s.runways.includes(r.id) && !s.vectors));
  const own = routeRunways(req.route, origin, dest);
  const ownDep = own.dep && origin.runways.filter((r) => own.dep!.includes(r.id));
  const depRwy = origin.runways.find((r) => r.id === req.depRwy) ?? bestRunway(origin, course, ownDep?.length ? ownDep : withSid.length ? withSid : origin.runways);
  // Arrival runway: the menu's, else the one lined up best with the arrival, preferring an ILS.
  const ilsRwys = dest.runways.filter((r) => r.ils && apps.some((a) => a.runway === r.id && a.type === 'ILS'));
  const ownArr = own.arr && dest.runways.filter((r) => own.arr!.includes(r.id));
  const ownIls = ownArr?.filter((r) => ilsRwys.includes(r));
  const arrRwy = dest.runways.find((r) => r.id === req.arrRwy) ?? bestRunway(dest, course, ownIls?.length ? ownIls : ownArr?.length ? ownArr : ilsRwys.length ? ilsRwys : dest.runways);

  return { depRwy, arrRwy };
}

function realRoute(req: RouteRequest, origin: Airport, dest: Airport): RouteInfo {
  const sids = SIDS[origin.ident] ?? [];
  const apps = (APPROACHES[dest.ident] ?? []).filter((a) => !a.example);
  const { depRwy, arrRwy } = chooseRunways(req, origin, dest);

  // SID and transition: the shortest total distance via its exit.
  let best: { sid: Sid; trans: string | null; end: { ident: string; lat: number; lon: number }; score: number } | null = null;
  for (const sid of sids) {
    if (!sid.runways.includes(depRwy.id)) continue;
    const body = sidBody(sid, depRwy.id);
    const options = sid.transitions.length ? sid.transitions.filter((t) => !t.vectors) : [null];
    for (const t of options) {
      const legs = [...body, ...(t?.legs ?? [])];
      const end = pos(legs[legs.length - 1]);
      if (!end || legs[legs.length - 1].pseudo || (!t && sid.vectors)) continue;
      const pts = [depRwy, ...legs.map(pos).filter((p): p is NonNullable<typeof p> => !!p)];
      // A departure that ends flying away from the destination makes the route turn back: penalised.
      const score = pathNm(pts) + distanceNm(end, dest) + turnPenalty(pts[pts.length - 2], end, dest);
      if (!best || score < best.score) best = { sid, trans: t?.name ?? null, end, score };
    }
  }

  // No SID when every one is a long detour (the departure then starts with radar vectors).
  if (best && best.score > distanceNm(depRwy, dest) + 60) best = null;
  // The pilot's route string, when it can be flown: its SID, airways and STAR replace the automatic ones.
  const parsed = req.route?.trim() ? parseRouteString(req.route, origin, dest, depRwy.id, arrRwy.id) : null;
  const mine = parsed && !parsed.error ? parsed : null;
  if (mine) {
    const legs = mine.sid ? [...sidBody(mine.sid, depRwy.id), ...(mine.sid.transitions.find((t) => t.name === mine.sidTrans)?.legs ?? [])] : [];
    const end = [...legs].reverse().find((l) => l.lat !== undefined && !l.pseudo);
    best = mine.sid && end ? { sid: mine.sid, trans: mine.sidTrans, end: { ident: end.ident, lat: end.lat!, lon: end.lon! }, score: 0 } : null;
  }

  // Approach: an ILS to the arrival runway (the first in the list: no suffix, else Z, Y…); else a
  // generated example ILS.
  const ilsApps = apps.filter((a) => a.runway === arrRwy.id && a.type === 'ILS');
  let approach = ilsApps.find((a) => !a.name.includes('-')) ?? ilsApps.sort((a, b) => b.name.localeCompare(a.name))[0] ?? exampleApproach(dest, arrRwy, origin);
  const finalStart = pos(approach.legs[0]) ?? arrRwy;

  // STAR and transition: the shortest total distance from the origin via its entry.
  let star: { star: Star; trans: string | null; entry: { ident: string; lat: number; lon: number }; score: number } | null = null;
  for (const s of STARS[dest.ident] ?? []) {
    if (!s.runways.includes(arrRwy.id)) continue;
    const body = starBody(s, arrRwy.id);
    for (const t of s.transitions.length ? s.transitions : [null]) {
      const legs = [...(t?.legs ?? []), ...body];
      const entry = pos(legs[0]);
      if (!entry) continue;
      const pts = legs.map(pos).filter((p): p is NonNullable<typeof p> => !!p);
      const score = distanceNm(origin, entry) + pathNm(pts) + distanceNm(pts[pts.length - 1], finalStart) + (pts[1] ? turnPenalty(origin, entry, pts[1]) : 0);
      if (!star || score < star.score) star = { star: s, trans: t?.name ?? null, entry, score };
    }
  }
  if (mine) {
    const legs = mine.star ? [...(mine.star.transitions.find((t) => t.name === mine.starTrans)?.legs ?? []), ...starBody(mine.star, arrRwy.id)] : [];
    const entry = pos(legs[0]);
    star = mine.star && entry ? { star: mine.star, trans: mine.starTrans, entry, score: 0 } : null;
  }

  // Approach transition: the one starting where the STAR ends; without a STAR, the one that gives the
  // shortest total distance from the origin.
  const trans = approach.transitions.filter((t) => t.legs.length);
  let appTrans = 'VECTORS';
  if (star) {
    const body = starBody(star.star, arrRwy.id);
    const end = body[body.length - 1]?.ident;
    const join = trans.find((t) => t.legs[0].ident === end);
    if (join) appTrans = join.name;
    else if (end && !approach.legs.some((l) => l.ident === end)) {
      const near = trans.filter((t) => pos(t.legs[0]) && pos(body[body.length - 1]) && distanceNm(pos(t.legs[0])!, pos(body[body.length - 1])!) < 3);
      if (near[0]) appTrans = near[0].name;
    }
    // Straight from the STAR's end to the approach's first fix would be a U-turn there (the STAR ends on the
    // runway side of the final): join through a transition instead, the one with the gentlest turns.
    const ends = body.map(pos).filter((p): p is NonNullable<typeof p> => !!p);
    const last = ends[ends.length - 1];
    // Generated approach fixes have no position in the procedure: look them up.
    const at = (l: ProcLeg | undefined) => {
      const f = l && !pos(l) ? findFix(l.ident, [dest.ident], dest) : undefined;
      return pos(l) ?? (f ? { ident: l!.ident, lat: f.lat, lon: f.lon } : null);
    };
    const first = at(approach.legs[0]);
    const second = at(approach.legs[1]);
    if (appTrans === 'VECTORS' && last && first && second && turnDeg(last, first, second) > 90) {
      if (approach.example) {
        const endAlt = [...body].reverse().find((l) => l.alt)?.alt?.ft;
        approach = exampleApproach(dest, arrRwy, last, undefined, endAlt ?? Infinity);
        appTrans = approach.transitions.find((t) => t.legs.length)?.name ?? 'VECTORS';
      } else {
        const joinScore = (t: (typeof trans)[number]) => {
          const pts = [last, ...t.legs.map(at).filter((p): p is NonNullable<typeof p> => !!p), first];
          return pathNm(pts) + pts.slice(1, -1).reduce((sum, p, i) => sum + turnPenalty(pts[i], p, pts[i + 2]) * 3, 0) + turnPenalty(pts[pts.length - 2], first, second) * 3;
        };
        const better = [...trans].sort((a, b) => joinScore(a) - joinScore(b))[0];
        if (better && joinScore(better) < pathNm([last, first]) + turnPenalty(last, first, second) * 3) appTrans = better.name;
      }
    }
  } else if (trans.length) {
    const score = (t: (typeof trans)[number]) => {
      const pts = t.legs.map(pos).filter((p): p is NonNullable<typeof p> => !!p);
      return pts.length ? distanceNm(origin, pts[0]) + pathNm([...pts, finalStart]) : Infinity;
    };
    appTrans = [...trans].sort((a, b) => score(a) - score(b))[0].name;
  }

  // En route: from the departure's end to the arrival's start.
  const from = best?.end ?? { ident: `RW${depRwy.id}`, lat: depRwy.lat, lon: depRwy.lon };
  const arrivalStart = star?.entry ?? pos(approach.transitions.find((t) => t.name === appTrans)?.legs[0]) ?? pos(approach.legs[0]);
  let route: RouteEntry[] = [];
  if (mine) {
    route = mine.route.map((e) => ({ ...e }));
    // Joined to the arrival with a direct leg when the pilot's route ends elsewhere.
    const end = route[route.length - 1]?.to ?? from.ident;
    if (arrivalStart && arrivalStart.ident !== end) route.push({ via: 'DIRECT', to: arrivalStart.ident, lat: arrivalStart.lat, lon: arrivalStart.lon });
  } else if (arrivalStart && arrivalStart.ident !== from.ident) {
    route = findAirwayRoute(from, arrivalStart, req.cruiseAlt);
    // The arrival begins with its own first fix: the route only has to reach it.
    if (!route.length) route = [{ via: 'DIRECT', to: arrivalStart.ident, lat: arrivalStart.lat, lon: arrivalStart.lon }];
  }

  return {
    origin,
    dest,
    depRwy,
    arrRwy,
    depRwyIndex: origin.runways.indexOf(depRwy),
    sid: best?.sid ?? null,
    sidTrans: best?.trans ?? null,
    route,
    star: star?.star ?? null,
    starTrans: star?.trans ?? null,
    approach,
    appTrans,
    ils: arrRwy.ils ?? { ident: '', freq: '110.10', course: Math.round(arrRwy.hdg) },
    sidEnd: '',
    cruiseFix: '',
    iaf: '',
    iafAlt: 0,
    cf: '',
    cfAlt: 0,
    ff: '',
    ffAlt: 0,
    airway: '',
    awyFixes: [],
    cruiseAlt: req.cruiseAlt,
    distanceNm: 0,
    directNm: distanceNm(origin, dest),
    legs: [],
    example: false,
    handmade: false,
    text: '',
    routeError: parsed?.error,
  };
}

// ───────────────────────────── landmarks ─────────────────────────────

/** Fills in what the lessons and presets derive from the standard plan's legs. */
function finish(r: RouteInfo) {
  const legs = planLegs(standardPlan(r));
  r.legs = legs;
  const elev = r.dest.elevFt;
  const sidLast = legs.map((l) => l.src).lastIndexOf('sid');
  r.sidEnd = sidLast >= 0 ? legs[sidLast].ident : legs[0]?.ident ?? '';
  const after = legs.slice(Math.max(1, sidLast + 1));
  r.cruiseFix = (after.find((l) => l.src === 'rte') ?? after[0] ?? legs[legs.length - 1]).ident;
  // The descent constraint, as the FMS core plans it (src/fms/descent.ts).
  const d = legs.findIndex((l, i) => i > sidLast && !!l.alt && l.src !== 'sid' && l.alt.ft < r.cruiseAlt - 300);
  const rwIdx = legs.findIndex((l) => l.ident === `RW${r.arrRwy.id}`);
  const ffIdx = rwIdx > 1 ? rwIdx - 1 : legs.length - 2;
  const ff = legs[ffIdx];
  r.ff = ff?.ident ?? '';
  r.ffAlt = ff?.alt?.ft ?? round100(elev + 1900);
  const cf = legs[ffIdx - 1];
  r.cf = cf && cf.src !== 'rwy' ? cf.ident : r.ff;
  r.cfAlt = cf?.alt?.ft ?? Math.max(r.ffAlt, round100(elev + 3000));
  const iaf = legs[d >= 0 ? d : Math.max(0, ffIdx - 1)];
  r.iaf = iaf?.ident ?? r.cf;
  r.iafAlt = iaf?.alt?.ft ?? r.cfAlt;
  const awys = r.route.filter((e) => e.via !== 'DIRECT');
  r.airway = awys[0]?.via ?? '';
  r.awyFixes = legs.filter((l) => l.src === 'rte').map((l) => l.ident);
  r.distanceNm = legs.slice(1).reduce((s, l, i) => s + distanceNm(legs[i], l), 0);
  r.text = routeString(r);
}

// ───────────────────────────── generated examples ─────────────────────────────

/** Deterministic pseudo-random generator from a string seed. */
function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CONS = 'BDFGKLMNPRSTVZ';
const VOW = 'AEIOU';
function makeNamer(seed: string) {
  const r = rng(seed);
  const used = new Set<string>(AIRPORTS.map((a) => a.ident));
  const pick = (s: string) => s[Math.floor(r() * s.length)];
  return () => {
    for (;;) {
      const n = pick(CONS) + pick(VOW) + pick(CONS) + pick(VOW) + pick(CONS);
      if (!used.has(n) && (!navDataLoaded() || !findFix(n))) {
        used.add(n);
        return n;
      }
    }
  };
}

const ILS_FREQS = ['108.10', '108.30', '108.50', '108.70', '108.90', '109.10', '109.30', '109.50', '109.70', '109.90', '110.10', '110.50', '110.70', '110.90', '111.10', '111.50', '111.70', '111.90'];
const wpt = (ident: string, p: { lat: number; lon: number }) => {
  addGeneratedFix({ ident, lat: p.lat, lon: p.lon, kind: 'wpt' });
  return ident;
};

/** A generated ILS approach: CF 12 NM and FF 6 NM out on the extended centreline, and an IAF transition. */
function exampleApproach(dest: Airport, arrRwy: Runway, from: { lat: number; lon: number }, name = makeNamer(`${dest.ident}-${arrRwy.id}`), maxIafAlt = Infinity): Approach {
  const r = rng(`${dest.ident}/${arrRwy.id}`);
  const elev = dest.elevFt;
  const inbound = arrRwy.hdg;
  const cfP = movePoint(arrRwy, inbound + 180, 12);
  const ffP = movePoint(arrRwy, inbound + 180, 6);
  const cf = wpt(`CF${arrRwy.id}`, cfP);
  const ff = wpt(`FF${arrRwy.id}`, ffP);
  const cfAlt = round100(elev + 3000);
  const ffAlt = round100(elev + 1900);
  // The IAF towards where the flight comes from, but at most 60° off the extended centreline (beside the
  // final rather than on the runway side of it), so the turn onto the final at the CF stays gentle.
  const outbound = (inbound + 180) % 360;
  const side = ((bearingDeg(cfP, from) - outbound + 540) % 360) - 180;
  const iafP = Math.abs(side) <= 60 ? movePoint(cfP, bearingDeg(cfP, from), 25) : movePoint(cfP, outbound + Math.sign(side) * 60, 15);
  const iaf = wpt(name(), iafP);
  // Not above the altitude the arrival before it ends at.
  const iafAlt = Math.max(cfAlt + 1000, Math.min(Math.ceil((cfAlt + 7000) / 1000) * 1000, maxIafAlt));
  if (!arrRwy.ils) arrRwy.ils = Object.assign({ ident: `I${dest.ident.slice(1, 4)}`, freq: ILS_FREQS[Math.floor(r() * ILS_FREQS.length)], course: Math.round(arrRwy.hdg) % 360 }, { example: true });
  const approach: Approach = {
    name: `ILS ${arrRwy.id}`,
    runway: arrRwy.id,
    type: 'ILS',
    example: true,
    transitions: [
      { name: 'VECTORS', legs: [] },
      { name: iaf, legs: [{ ident: iaf, alt: { ft: iafAlt, kind: 'A' } }] },
    ],
    legs: [
      { ident: cf, alt: { ft: cfAlt, kind: 'A' }, spd: 200 },
      { ident: ff, alt: { ft: ffAlt, kind: '@' } },
      { ident: `RW${arrRwy.id}`, alt: { ft: round100(arrRwy.elevFt + 50), kind: '@' } },
    ],
  };
  // A real approach of the same name gives way to the example (the example has an ILS).
  APPROACHES[dest.ident] = [approach, ...(APPROACHES[dest.ident] ?? []).filter((a) => a.name !== approach.name)];
  return approach;
}

/** The fully generated example route (no real database). */
function exampleRoute(req: RouteRequest, origin: Airport, dest: Airport): RouteInfo {
  const directNm = distanceNm(origin, dest);
  const course = bearingDeg(origin, dest);
  const depRwy = origin.runways.find((r) => r.id === req.depRwy) ?? bestRunway(origin, course);
  const arrRwy = dest.runways.find((r) => r.id === req.arrRwy) ?? bestRunway(dest, course);
  const handmade = origin.ident === 'KJFK' && dest.ident === 'KBOS' && depRwy.id === '04L' && arrRwy.id === '04R';
  const base = {
    origin, dest, depRwy, arrRwy, depRwyIndex: origin.runways.indexOf(depRwy), sidTrans: null, star: null, starTrans: null,
    sidEnd: '', cruiseFix: '', iaf: '', iafAlt: 0, cf: '', cfAlt: 0, ff: '', ffAlt: 0, airway: '', awyFixes: [],
    cruiseAlt: req.cruiseAlt, distanceNm: 0, directNm, legs: [], example: true, handmade, text: '',
  };
  if (handmade) {
    for (const [ident, lat, lon, kind, nm] of [
      ['MERIT', 41.3817, -73.1372, 'wpt'], ['HFD', 41.6408, -72.5478, 'vor', 'HARTFORD'], ['PUT', 41.9571, -71.8442, 'vor', 'PUTNAM'],
      ['BOS', 42.3574, -70.9895, 'vor', 'BOSTON'], ['CCC', 40.9293, -72.7986, 'vor', 'CALVERTON'],
      ['CF04R', 42.2063, -71.1606, 'wpt'], ['FF04R', 42.273, -71.0995, 'wpt'],
    ] as const)
      addGeneratedFix({ ident, lat, lon, kind, ...(nm ? { name: nm } : {}) });
    const sid: Sid = {
      name: 'TRNG1',
      runways: origin.runways.map((r) => r.id),
      legs: [{ ident: 'CCC', alt: { ft: 5000, kind: 'A' } }, { ident: 'MERIT', alt: { ft: 10000, kind: 'A' } }],
      transitions: [],
      example: true,
    };
    SIDS.KJFK = [sid];
    AIRWAYS.EX1 = ['MERIT', 'HFD', 'PUT'];
    const ils = Object.assign({ ident: 'IBOS', freq: '110.30', course: 35 }, { example: true });
    arrRwy.ils = ils;
    const approach: Approach = {
      name: 'ILS 04R',
      runway: '04R',
      type: 'ILS',
      example: true,
      transitions: [
        { name: 'VECTORS', legs: [] },
        { name: 'PUT', legs: [{ ident: 'PUT', alt: { ft: 11000, kind: 'A' } }] },
      ],
      legs: [
        { ident: 'CF04R', alt: { ft: 3000, kind: 'A' }, spd: 200 },
        { ident: 'FF04R', alt: { ft: 1900, kind: '@' } },
        { ident: 'RW04R', alt: { ft: 65, kind: '@' } },
      ],
    };
    APPROACHES.KBOS = [approach, { name: 'RNAV 22L', runway: '22L', type: 'RNAV', example: true, transitions: [{ name: 'VECTORS', legs: [] }], legs: [{ ident: 'RW22L', alt: { ft: 70, kind: '@' } }] }];
    return { ...base, sid, route: [{ via: 'EX1', to: 'PUT' }], approach, appTrans: 'PUT', ils };
  }
  const name = makeNamer(`${origin.ident}-${dest.ident}-${depRwy.id}-${arrRwy.id}`);
  const r = rng(`${origin.ident}/${dest.ident}`);
  // Departure: straight out to 12 NM, then a turn toward the destination, ending ~35 NM out.
  const short = Math.min(1, directNm / 160);
  const d1 = movePoint(depRwy, depRwy.hdg, 12 * Math.max(0.6, short));
  const sidEndP = movePoint(d1, bearingDeg(d1, dest), 22 * Math.max(0.5, short));
  const s1 = wpt(name(), d1);
  const sidEnd = wpt(name(), sidEndP);
  const sid: Sid = {
    name: `${s1.slice(0, 4)}${1 + Math.floor(r() * 8)}`,
    runways: origin.runways.map((x) => x.id),
    legs: [
      { ident: s1, alt: { ft: round100(origin.elevFt + 5000), kind: 'A' } },
      { ident: sidEnd, alt: { ft: Math.max(10000, round100(origin.elevFt + 7000)), kind: 'A' } },
    ],
    transitions: [],
    example: true,
  };
  SIDS[origin.ident] = [sid, ...(SIDS[origin.ident] ?? [])];
  const approach = exampleApproach(dest, arrRwy, sidEndP, name);
  const iaf = approach.transitions[1].name;
  const iafP = findFix(iaf)!;
  // Airway: evenly spaced fixes between the SID end and the transition fix.
  const n = Math.max(1, Math.min(6, Math.round(distanceNm(sidEndP, iafP) / 180)));
  const awy = [sidEnd];
  for (let i = 1; i <= n; i++) awy.push(wpt(name(), interpolate(sidEndP, iafP, i / (n + 1))));
  awy.push(iaf);
  const airway = `EX${1 + Math.floor(r() * 9)}`;
  AIRWAYS[airway] = awy;
  const other = dest.runways.find((x) => x.id !== arrRwy.id && Math.abs(((x.hdg - arrRwy.hdg + 540) % 360) - 180) > 20);
  if (other && !APPROACHES[dest.ident].some((a) => a.runway === other.id))
    APPROACHES[dest.ident].push({ name: `RNAV ${other.id}`, runway: other.id, type: 'RNAV', example: true, transitions: [{ name: 'VECTORS', legs: [] }], legs: [{ ident: `RW${other.id}`, alt: { ft: round100(other.elevFt + 50), kind: '@' } }] });
  return { ...base, sid, route: [{ via: airway, to: iaf }], approach, appTrans: iaf, ils: arrRwy.ils! };
}
