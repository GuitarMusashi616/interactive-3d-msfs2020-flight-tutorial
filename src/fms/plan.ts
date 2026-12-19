/**
 * FMS core, shared by every front end: the flight plan and its legs (runway, SID and its transition,
 * route, STAR and its transition, approach and its transition), the modified plan, the procedure lists
 * and selection, airways, fixes of the same name, direct-to and activation. Pure functions on the FMS
 * state (or an immer draft of it); the front ends (src/aircraft/…) decide which page and key calls them.
 */
import { current, isDraft, type Draft } from 'immer';
import {
  navEpoch,
  APPROACHES,
  SIDS,
  STARS,
  airwayHas,
  airwaySegment,
  distanceNm,
  findAirport,
  findFix,
  findFixes,
  isAirway,
  type Approach,
  type Airport,
  type Fix,
  type ProcLeg,
  type Sid,
  type Star,
} from '../sim/navdb';
import type { FmsContext, FmsState, Leg, Plan, WptSelect } from './types';

type D = Draft<FmsState>;

export const emptyPlan = (): Plan => ({
  origin: null,
  dest: null,
  depRwy: null,
  sid: null,
  sidTrans: null,
  star: null,
  starTrans: null,
  approach: null,
  appTrans: null,
  route: [],
  constraints: {},
});

/** The core part of the FMS state at power-up, showing `startPage` (no front-end section). */
export const initialFmsCore = (startPage: string): FmsState => ({
  page: startPage,
  pageNum: 1,
  scratch: '',
  msg: null,
  act: emptyPlan(),
  mod: null,
  pendingDirect: null,
  activeLeg: 0,
  direct: null,
  crzAlt: null,
  nav1: '113.00',
  com1: '121.900',
  select: null,
});

/** The plan being edited: the modified one if there is one, else the active one. */
export const workingPlan = (f: FmsState): Plan => f.mod ?? f.act;

// ───────────────────────────── procedures ─────────────────────────────

export function sidOf(plan: Plan): Sid | undefined {
  return plan.origin && plan.sid ? SIDS[plan.origin]?.find((s) => s.name === plan.sid) : undefined;
}
export function starOf(plan: Plan): Star | undefined {
  return plan.dest && plan.star ? STARS[plan.dest]?.find((s) => s.name === plan.star) : undefined;
}
export function approachOf(plan: Plan): Approach | undefined {
  return plan.dest && plan.approach ? APPROACHES[plan.dest]?.find((a) => a.name === plan.approach) : undefined;
}

/** SIDs of the origin that serve the selected runway (all of them before a runway is chosen). */
export function sidsFor(plan: Plan): Sid[] {
  const all = (plan.origin && SIDS[plan.origin]) || [];
  return plan.depRwy ? all.filter((s) => s.runways.includes(plan.depRwy!)) : all;
}
/** STARs of the destination that serve the approach's runway (all of them before an approach is chosen). */
export function starsFor(plan: Plan): Star[] {
  const all = (plan.dest && STARS[plan.dest]) || [];
  const rwy = approachOf(plan)?.runway;
  return rwy ? all.filter((s) => s.runways.includes(rwy)) : all;
}
export function approachesFor(plan: Plan): Approach[] {
  return (plan.dest && APPROACHES[plan.dest]) || [];
}

/** The SID's legs for the selected runway, without its transition. */
export function sidBody(sid: Sid, rwy: string | null): ProcLeg[] {
  return [...((rwy && sid.rwy?.[rwy]) || []), ...sid.legs];
}
/** The STAR's legs for a runway, after its transition. */
export function starBody(star: Star, rwy: string | null | undefined): ProcLeg[] {
  const r = star.rwy ?? {};
  const keys = Object.keys(r);
  return [...star.legs, ...((rwy && r[rwy]) || (keys.length === 1 ? r[keys[0]] : []))];
}

/** Last fix of the SID with its transition (what the route continues from). */
export function sidEnd(plan: Plan): string | null {
  const sid = sidOf(plan);
  if (!sid) return null;
  const tr = sid.transitions.find((t) => t.name === plan.sidTrans);
  const legs = [...sidBody(sid, plan.depRwy), ...(tr?.legs ?? [])];
  return legs[legs.length - 1]?.ident ?? null;
}

/** First fix of the arrival (STAR with its transition, else the approach with its transition). */
export function arrivalStart(plan: Plan): string | null {
  const star = starOf(plan);
  if (star) {
    const tr = star.transitions.find((t) => t.name === plan.starTrans);
    return (tr?.legs[0] ?? starBody(star, approachOf(plan)?.runway)[0])?.ident ?? null;
  }
  const app = approachOf(plan);
  if (!app) return plan.dest;
  const tr = app.transitions.find((t) => t.name === plan.appTrans);
  return (tr?.legs[0] ?? app.legs[0])?.ident ?? null;
}

// ───────────────────────────── legs ─────────────────────────────

const legsMemo = new WeakMap<Plan, Leg[]>();
const legsByContent = new Map<string, Leg[]>();

/**
 * Expand a plan to its list of legs. The units, NDs and the sim ask for it many times a frame, often on
 * immer drafts: cached per frozen plan object, and by content (for the nav data of the current route,
 * `navEpoch`). Don't change the returned legs.
 */
export function planLegs(plan: Plan): Leg[] {
  // An unchanged draft is its (frozen, cached) original.
  if (isDraft(plan)) plan = current(plan);
  const frozen = Object.isFrozen(plan);
  const hit = frozen ? legsMemo.get(plan) : undefined;
  if (hit) return hit;
  const key = `${navEpoch()}|${plan.origin}|${plan.dest}|${plan.depRwy}|${plan.sid}|${plan.sidTrans}|${plan.star}|${plan.starTrans}|${plan.approach}|${plan.appTrans}|${JSON.stringify(plan.route)}|${JSON.stringify(plan.constraints)}`;
  let legs = legsByContent.get(key);
  if (!legs) {
    legs = buildLegs(plan);
    if (legsByContent.size > 64) legsByContent.delete(legsByContent.keys().next().value!);
    legsByContent.set(key, legs);
  }
  if (frozen) legsMemo.set(plan, legs);
  return legs;
}

function buildLegs(plan: Plan): Leg[] {
  const legs: Leg[] = [];
  const ctx = [plan.origin, plan.dest].filter((x): x is string => !!x);
  const add = (ident: string, pos: { lat: number; lon: number } | undefined, src: Leg['src'], via: string, p?: ProcLeg) => {
    const last = legs[legs.length - 1];
    // Two fixes at the same place (an airway's last fix where the arrival starts): one leg, named as
    // the procedure names it.
    if (last && last.ident !== ident && pos && src !== 'rte' && distanceNm(last, pos) < 0.05) last.ident = ident;
    if (last?.ident === ident && (!pos || distanceNm(last, pos) < 1)) {
      // Same fix twice in a row (route end = transition start): keep one, merge its constraint.
      if (!last.alt && (plan.constraints[ident] ?? p?.alt)) last.alt = plan.constraints[ident] ?? p?.alt;
      if (!last.spd && p?.spd) last.spd = p.spd;
      return;
    }
    const f = pos ?? findFix(ident, ctx, last);
    if (!f) return;
    const leg: Leg = { ident, lat: f.lat, lon: f.lon, src, via, alt: plan.constraints[ident] ?? p?.alt, spd: p?.spd };
    if (p?.pseudo) leg.pseudo = true;
    if (p?.disco && legs.length) leg.disco = true;
    legs.push(leg);
  };
  const proc = (l: ProcLeg, src: Leg['src'], via: string) => add(l.ident, l.lat !== undefined && l.lon !== undefined ? { lat: l.lat, lon: l.lon } : undefined, src, via, l);
  if (plan.origin && plan.depRwy) add(`RW${plan.depRwy}`, undefined, 'rwy', plan.origin);
  else if (plan.origin) add(plan.origin, undefined, 'rwy', '');
  const sid = sidOf(plan);
  if (sid) {
    for (const l of sidBody(sid, plan.depRwy)) proc(l, 'sid', sid.name);
    const tr = sid.transitions.find((t) => t.name === plan.sidTrans);
    for (const l of tr?.legs ?? []) proc(l, 'sid', tr!.name);
  }
  for (const e of plan.route) {
    if (!e.to) continue;
    const pos = e.lat !== undefined && e.lon !== undefined ? { lat: e.lat, lon: e.lon } : undefined;
    if (e.via === 'DIRECT') add(e.to, pos, 'rte', 'DIRECT');
    else {
      const last = legs[legs.length - 1];
      const seg = last ? airwaySegment(e.via, last, e.to) : null;
      if (seg) for (const f of seg) add(f.ident, f, 'rte', e.via);
      else add(e.to, pos, 'rte', e.via);
    }
  }
  const app = approachOf(plan);
  const star = starOf(plan);
  if (star) {
    const tr = star.transitions.find((t) => t.name === plan.starTrans);
    for (const l of tr?.legs ?? []) proc(l, 'star', star.name);
    for (const l of starBody(star, app?.runway)) proc(l, 'star', star.name);
  }
  if (app) {
    const tr = app.transitions.find((t) => t.name === plan.appTrans);
    for (const l of tr?.legs ?? []) proc(l, 'app', app.name);
    for (const l of app.legs) proc(l, 'app', app.name);
  } else if (plan.dest) add(plan.dest, undefined, 'dest', '');
  return legs;
}

export function planDistance(legs: Leg[]): number {
  let d = 0;
  for (let i = 1; i < legs.length; i++) d += distanceNm(legs[i - 1], legs[i]);
  return d;
}

/** The plan without its route from entry `routeIndex` on, and without the arrival. */
const before = (plan: Plan, routeIndex: number): Plan => ({ ...plan, route: plan.route.slice(0, routeIndex), approach: null, appTrans: null, star: null, starTrans: null, dest: null });

/** The last leg of the plan before route entry `routeIndex` (where an airway on that entry must start). */
export function lastLegBefore(plan: Plan, routeIndex: number): Leg | null {
  const legs = planLegs(before(plan, routeIndex));
  return legs.length ? legs[legs.length - 1] : null;
}

/** The ident of lastLegBefore(). */
export function lastFixBefore(plan: Plan, routeIndex: number): string | null {
  return lastLegBefore(plan, routeIndex)?.ident ?? null;
}

// ───────────────────────────── airways ─────────────────────────────

export { isAirway };

/** Can airway `via` start after route entry `routeIndex`? */
export function airwayStartsAt(plan: Plan, routeIndex: number, via: string): boolean {
  const prev = lastLegBefore(plan, routeIndex);
  return !!prev && isAirway(via) && airwayHas(via, prev);
}

/** Can airway `via` (after route entry `routeIndex`) end at fix `to`? */
export function airwayReaches(plan: Plan, routeIndex: number, via: string, to: string): boolean {
  const prev = lastLegBefore(plan, routeIndex);
  return !!prev && !!airwaySegment(via, prev, to);
}

// ───────────────────────────── fixes of the same name ─────────────────────────────

/** The key being handled (set by pressFms), for an entry that has to wait for the SELECT WPT page. */
let currentKey = '';
export const setCurrentKey = (key: string) => void (currentKey = key);

/** The different fixes named `ident` (more than 5 NM apart), nearest to `near` first, as SELECT WPT lists them. */
export function fixChoices(ident: string, near: { lat: number; lon: number } | null | undefined, ctx?: string[]): Fix[] {
  const all = findFixes(ident, ctx);
  if (all.length < 2) return all;
  const ref = near ?? all[0];
  const sorted = [...all].sort((a, b) => distanceNm(a, ref) - distanceNm(b, ref));
  const distinct: Fix[] = [];
  for (const c of sorted) if (!distinct.some((d) => distanceNm(d, c) < 5)) distinct.push(c);
  return distinct.slice(0, 15);
}

/**
 * The fix the pilot means by `ident` in an entry: unique, or the one chosen on the SELECT WPT page.
 * With several, opens that page (nearest to `near` first) and returns 'select': the entry is made
 * again with the choice. Undefined when there is no such fix.
 */
export function resolveFix(f: D, ident: string, near: { lat: number; lon: number } | null | undefined, ctx?: string[]): Fix | 'select' | undefined {
  const sel = f.select;
  if (sel?.chosen && sel.ident === ident) {
    const c = sel.chosen;
    f.select = null;
    return { ident, lat: c.lat, lon: c.lon, kind: 'wpt' };
  }
  const distinct = fixChoices(ident, near, ctx);
  if (distinct.length < 2) return distinct[0];
  const ref = near ?? distinct[0];
  f.select = {
    ident,
    cands: distinct.map((c) => ({ lat: c.lat, lon: c.lon, kind: c.kind, region: c.region, freq: c.freq, distNm: Math.round(distanceNm(c, ref)) })),
    page: f.page,
    pageNum: f.pageNum,
    scratch: f.scratch,
    key: currentKey,
  } as Draft<WptSelect>;
  f.page = 'SELWPT';
  f.pageNum = 1;
  return 'select';
}

// ───────────────────────────── editing ─────────────────────────────

/** The modified plan, started as a copy of the active one on the first change. */
export function editPlan(f: D): Draft<Plan> {
  if (!f.mod) f.mod = JSON.parse(JSON.stringify(f.act)) as Plan;
  return f.mod as Draft<Plan>;
}

/** Departure runway; a SID that does not serve it is dropped. */
export function selectRunway(p: Draft<Plan>, ap: Airport, rwy: string) {
  p.depRwy = rwy;
  if (p.sid && !SIDS[ap.ident]?.find((x) => x.name === p.sid)?.runways.includes(rwy)) {
    p.sid = null;
    p.sidTrans = null;
  }
}

export function selectSid(p: Draft<Plan>, sid: Sid | null) {
  p.sid = sid?.name ?? null;
  p.sidTrans = null;
}
export function selectSidTrans(p: Draft<Plan>, name: string | null) {
  p.sidTrans = name;
}
export function selectStar(p: Draft<Plan>, star: Star | null) {
  p.star = star?.name ?? null;
  p.starTrans = null;
}
export function selectStarTrans(p: Draft<Plan>, name: string | null) {
  p.starTrans = name;
}

/** An approach, with its first transition; a STAR that does not serve its runway is dropped. */
export function selectApproach(p: Draft<Plan>, a: Approach) {
  p.approach = a.name;
  p.appTrans = a.transitions[0]?.name ?? null;
  if (p.star && p.dest && !STARS[p.dest]?.find((s) => s.name === p.star)?.runways.includes(a.runway)) {
    p.star = null;
    p.starTrans = null;
  }
}

/** An approach with one of its transitions. */
export function selectTransition(p: Draft<Plan>, a: Approach, trans: string) {
  p.approach = a.name;
  p.appTrans = trans;
}

/** A new destination clears the arrival. */
export function setDest(p: Draft<Plan>, dest: string | null) {
  if (p.dest === dest) return;
  p.dest = dest;
  p.approach = null;
  p.appTrans = null;
  p.star = null;
  p.starTrans = null;
}

/**
 * A line of a procedure list (the DEPARTURE / ARRIVAL pages of the CJ4, G3X and GTC): its text, whether
 * it is selected, and what choosing it does. Once a SID / STAR / approach is chosen its list shows it
 * first (choose it again to go back to the full list), then its transitions.
 */
export interface ProcItem {
  label: string;
  sel: boolean;
  trans?: boolean;
  pick: (p: Draft<Plan>) => void;
}

export function runwayItems(plan: Plan): ProcItem[] {
  const ap = plan.origin ? findAirport(plan.origin) : undefined;
  return (ap?.runways ?? []).map((r) => ({ label: `RW${r.id}`, sel: plan.depRwy === r.id, pick: (p) => selectRunway(p, ap!, r.id) }));
}

export function sidItems(plan: Plan): ProcItem[] {
  const sid = sidOf(plan);
  if (!sid) return sidsFor(plan).map((s) => ({ label: s.name, sel: false, pick: (p) => selectSid(p, s) }));
  return [
    { label: sid.name, sel: true, pick: (p) => selectSid(p, null) },
    ...sid.transitions.map((t) => ({ label: t.name, sel: plan.sidTrans === t.name, trans: true, pick: (p: Draft<Plan>) => selectSidTrans(p, plan.sidTrans === t.name ? null : t.name) })),
  ];
}

export function starItems(plan: Plan): ProcItem[] {
  const star = starOf(plan);
  if (!star) return starsFor(plan).map((s) => ({ label: s.name, sel: false, pick: (p) => selectStar(p, s) }));
  return [
    { label: star.name, sel: true, pick: (p) => selectStar(p, null) },
    ...star.transitions.map((t) => ({ label: t.name, sel: plan.starTrans === t.name, trans: true, pick: (p: Draft<Plan>) => selectStarTrans(p, plan.starTrans === t.name ? null : t.name) })),
  ];
}

export function approachItems(plan: Plan): ProcItem[] {
  const app = approachOf(plan);
  if (!app) return approachesFor(plan).map((a) => ({ label: a.name, sel: false, pick: (p) => selectApproach(p, a) }));
  return [
    {
      label: app.name,
      sel: true,
      pick: (p) => {
        p.approach = null;
        p.appTrans = null;
      },
    },
    ...app.transitions.map((t) => ({ label: t.name, sel: plan.appTrans === t.name, trans: true, pick: (p: Draft<Plan>) => selectTransition(p, app, t.name) })),
  ];
}

/** Procedure lists show five lines a page. */
export const PROC_ROWS = 5;

/** A list page: the items of page `pageNum` (1-based), `per` per page, and the page count. */
export function pageOf<T>(items: T[], pageNum: number, per: number): { items: T[]; first: number; pages: number } {
  const pages = Math.max(1, Math.ceil(items.length / per));
  const p = Math.min(Math.max(1, pageNum), pages);
  return { items: items.slice((p - 1) * per, p * per), first: (p - 1) * per, pages };
}

// ───────────────────────────── direct-to and activation ─────────────────────────────

/**
 * Index of waypoint `ident` among the active legs: the next one of that name still to fly, else one already
 * flown (DIRECT TO it flies the plan again from there). -1 if it is not in the plan.
 */
export function directIndex(f: FmsState, ident: string): number {
  const legs = planLegs(f.act);
  const ahead = legs.findIndex((l, k) => k >= f.activeLeg && l.ident === ident);
  return ahead >= 0 ? ahead : legs.findIndex((l, k) => k >= 1 && !l.pseudo && l.ident === ident);
}

/**
 * Select a DIRECT TO by name: a waypoint of the plan (directIndex), else any fix of the database (the nearest
 * of that name to `near`, the aircraft), which goes into the plan in front of the active waypoint when the
 * DIRECT TO starts. Returns an error message, or null when the DIRECT TO is pending.
 */
export function prepareDirect(f: D, ident: string, near: { lat: number; lon: number }): string | null {
  const i = directIndex(f as FmsState, ident);
  if (i >= 0) {
    f.pendingDirect = i;
    f.pendingDirectFix = null;
    return null;
  }
  const ctx = [f.act.origin, f.act.dest].filter((x): x is string => !!x);
  const fix = findFix(ident, ctx, near);
  if (!fix) return 'NOT IN DATABASE';
  f.pendingDirect = -1;
  f.pendingDirectFix = { ident, lat: fix.lat, lon: fix.lon };
  return null;
}

/** The waypoint of the pending DIRECT TO, if any. */
export function pendingDirectIdent(f: FmsState): string | undefined {
  if (f.pendingDirect == null) return undefined;
  return f.pendingDirect < 0 ? f.pendingDirectFix?.ident : planLegs(f.act)[f.pendingDirect]?.ident;
}

/**
 * The plan with a DIRECT leg to `fix` (a route entry), and the fix's leg index. It goes where the plan carries
 * on from the fix best: in front of the waypoint still to fly that is nearest to it (route entries only, so
 * before or after the route when that waypoint is in the departure or the arrival).
 */
function planWithFix(plan: Plan, activeLeg: number, fix: { ident: string; lat: number; lon: number }): { plan: Plan; index: number } {
  const legs = planLegs(plan);
  const active = Math.max(1, activeLeg);
  const entry = { via: 'DIRECT', to: fix.ident, lat: fix.lat, lon: fix.lon };
  let best: { plan: Plan; index: number; score: number } | null = null;
  for (let k = 0; k <= plan.route.length; k++) {
    const p = { ...plan, route: [...plan.route.slice(0, k), entry, ...plan.route.slice(k)] };
    const l = planLegs(p);
    const index = l.findIndex((x) => x.src === 'rte' && x.ident === fix.ident);
    const next = l[index + 1];
    if (index < 0) continue;
    // Where the plan goes on after the fix, among the legs still to fly (or the end of the plan).
    const at = next ? legs.findIndex((x, i) => i >= active && x.ident === next.ident) : legs.length;
    if (at < 0) continue;
    const score = next ? distanceNm(fix, next) : 1e6;
    if (!best || score < best.score) best = { plan: p, index, score };
  }
  return best ?? { plan, index: active };
}

/** Start the pending DIRECT TO from the present position. */
export function startDirect(f: D, ctx: FmsContext) {
  if (f.pendingDirect != null && f.pendingDirect < 0) {
    const fix = f.pendingDirectFix;
    if (!fix) {
      f.pendingDirect = null;
      return;
    }
    const t = planWithFix(isDraft(f) ? current(f).act : (f.act as Plan), f.activeLeg, fix);
    f.act = t.plan;
    f.pendingDirect = t.index;
  }
  f.pendingDirectFix = null;
  const leg = planLegs(f.act as Plan)[f.pendingDirect!];
  f.activeLeg = f.pendingDirect!;
  f.pendingDirect = null;
  f.direct = leg ? { lat: ctx.lat, lon: ctx.lon, ident: leg.ident } : null;
}

/** Make the modified plan active, still flying to the same waypoint. */
export function activatePlan(f: D) {
  if (!f.mod) return;
  const to = planLegs(f.act as Plan)[f.activeLeg]?.ident;
  f.act = f.mod;
  f.mod = null;
  const legs = planLegs(f.act as Plan);
  const same = f.activeLeg > 0 ? legs.findIndex((l) => l.ident === to) : -1;
  f.activeLeg = same > 0 ? same : Math.min(f.activeLeg, Math.max(0, legs.length - 1));
}

export { findAirport };
