/**
 * FMS core, shared by every front end: the flight plan and its legs (runway, SID, route, approach), the
 * modified plan, SID / approach selection, direct-to and activation. Pure functions on the FMS state
 * (or an immer draft of it); the front ends (src/aircraft/…) decide which page and key calls them.
 */
import type { Draft } from 'immer';
import { APPROACHES, AIRWAYS, SIDS, distanceNm, findFix, type Approach, type Airport, type ProcLeg } from '../sim/navdb';
import type { FmsContext, FmsState, Leg, Plan } from './types';

type D = Draft<FmsState>;

export const emptyPlan = (): Plan => ({
  origin: null,
  dest: null,
  depRwy: null,
  sid: null,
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
});

/** The plan being edited: the modified one if there is one, else the active one. */
export const workingPlan = (f: FmsState): Plan => f.mod ?? f.act;

// ───────────────────────────── legs ─────────────────────────────

export function sidOf(plan: Plan) {
  return plan.origin && plan.sid ? SIDS[plan.origin]?.find((s) => s.name === plan.sid) : undefined;
}
export function approachOf(plan: Plan) {
  return plan.dest && plan.approach ? APPROACHES[plan.dest]?.find((a) => a.name === plan.approach) : undefined;
}

/** Expand a plan to its list of legs (runway, SID, route, approach). */
export function planLegs(plan: Plan): Leg[] {
  const legs: Leg[] = [];
  const ctx = [plan.origin, plan.dest].filter((x): x is string => !!x);
  const push = (ident: string, src: Leg['src'], via: string, p?: ProcLeg) => {
    const last = legs[legs.length - 1];
    if (last?.ident === ident) {
      // Same fix twice in a row (route end = approach transition start): keep one, merge its constraint.
      if (!last.alt && (plan.constraints[ident] ?? p?.alt)) last.alt = plan.constraints[ident] ?? p?.alt;
      return;
    }
    const f = findFix(ident, ctx);
    if (!f) return;
    legs.push({ ident, lat: f.lat, lon: f.lon, src, via, alt: plan.constraints[ident] ?? p?.alt, spd: p?.spd });
  };
  if (plan.origin && plan.depRwy) push(`RW${plan.depRwy}`, 'rwy', plan.origin);
  else if (plan.origin) push(plan.origin, 'rwy', '');
  const sid = sidOf(plan);
  if (sid) for (const l of sid.legs) push(l.ident, 'sid', sid.name, l);
  for (const e of plan.route) {
    if (!e.to) continue;
    if (e.via === 'DIRECT') push(e.to, 'rte', 'DIRECT');
    else {
      const aw = AIRWAYS[e.via] ?? [];
      const prev = legs[legs.length - 1]?.ident;
      const i = prev ? aw.indexOf(prev) : -1;
      const j = aw.indexOf(e.to);
      if (i >= 0 && j > i) for (const id of aw.slice(i + 1, j + 1)) push(id, 'rte', e.via);
      else push(e.to, 'rte', e.via);
    }
  }
  const app = approachOf(plan);
  if (app) {
    const tr = app.transitions.find((t) => t.name === plan.appTrans);
    for (const l of tr?.legs ?? []) push(l.ident, 'app', app.name, l);
    for (const l of app.legs) push(l.ident, 'app', app.name, l);
  } else if (plan.dest) push(plan.dest, 'dest', '');
  return legs;
}

export function planDistance(legs: Leg[]): number {
  let d = 0;
  for (let i = 1; i < legs.length; i++) d += distanceNm(legs[i - 1], legs[i]);
  return d;
}

/** The last fix of the plan before route entry `routeIndex` (where an airway on that entry must start). */
export function lastFixBefore(plan: Plan, routeIndex: number): string | null {
  const sub: Plan = { ...plan, route: plan.route.slice(0, routeIndex), approach: null, dest: null };
  const legs = planLegs(sub);
  return legs.length ? legs[legs.length - 1].ident : null;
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
  if (p.sid && !SIDS[ap.ident]?.find((x) => x.name === p.sid)?.runways.includes(rwy)) p.sid = null;
}

/** An approach, with its first transition. */
export function selectApproach(p: Draft<Plan>, a: Approach) {
  p.approach = a.name;
  p.appTrans = a.transitions[0]?.name ?? null;
}

/** An approach with one of its transitions. */
export function selectTransition(p: Draft<Plan>, a: Approach, trans: string) {
  p.approach = a.name;
  p.appTrans = trans;
}

// ───────────────────────────── direct-to and activation ─────────────────────────────

/** Index of waypoint `ident` among the active legs not yet flown (-1 if it is not there). */
export function directIndex(f: FmsState, ident: string): number {
  return planLegs(f.act).findIndex((l, k) => k >= f.activeLeg && l.ident === ident);
}

/** Start the pending DIRECT TO from the present position. */
export function startDirect(f: D, ctx: FmsContext) {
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
