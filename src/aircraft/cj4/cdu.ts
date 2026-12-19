/**
 * The Working Title CJ4 CDU: the FMS front end of the CJ4 (pages, line-select keys, scratchpad,
 * MOD / EXEC and the performance pages). Deliberately simplified (one page per PERF screen, a tiny
 * example nav database, no holds or secondary plan). The flight plan itself is the shared FMS core
 * (src/fms/plan.ts); this file has only the CDU's pages and its own entries (`fms.wt`).
 * Pure functions: (state, key, context) → new state.
 */
import { produce, type Draft } from 'immer';
import { APPROACHES, AIRWAYS, SIDS, bearingDeg, distanceNm, findAirport, findFix, formatLatLon } from '../../sim/navdb';
import {
  activatePlan,
  approachOf,
  directIndex,
  editPlan,
  emptyPlan,
  lastFixBefore,
  planDistance,
  planLegs,
  selectApproach,
  selectRunway,
  selectTransition,
  sidOf,
  startDirect,
  workingPlan,
} from '../../fms/plan';
import { landingSpeeds, perfOf, takeoffSpeeds, tripFuel, type PerfTables } from '../../fms/perf';
import { boxes, charOfKey, dashes, goPage as go, lskFromKeyboard, lskOf, screenRows, sg, take, typingKey } from '../../fms/unit';
import type { AltConstraint, CduKey, CduLine, CduScreen, FmsContext, FmsFrontEnd, FmsState, Plan } from '../../fms/types';

export type WtPage =
  | 'IDX'
  | 'STATUS'
  | 'POSINIT'
  | 'FPLN'
  | 'LEGS'
  | 'DEPARR'
  | 'DEPART'
  | 'ARRIVAL'
  | 'PERF'
  | 'PERFINIT'
  | 'TAKEOFF'
  | 'APPROACH'
  | 'PROG'
  | 'TUN'
  | 'DIR';

/** The CDU's own entries (`fms.wt`): POS INIT, the ARRIVAL page selection and the PERF pages. */
export interface WtFms {
  posLoaded: boolean;
  pos: string | null;
  /** Approach selected on the ARRIVAL page, waiting for a transition. */
  arrSelApproach: string | null;
  bow: number;
  pax: number;
  paxWt: number;
  cargo: number;
  toWind: string | null;
  toOat: number | null;
  toQnh: string | null;
  toSent: boolean;
  appWind: string | null;
  appOat: number | null;
  appQnh: string | null;
  appSent: boolean;
}

export const initialWtFms = (): WtFms => ({
  posLoaded: false,
  pos: null,
  arrSelApproach: null,
  bow: 10280,
  pax: 0,
  paxWt: 170,
  cargo: 0,
  toWind: null,
  toOat: null,
  toQnh: null,
  toSent: false,
  appWind: null,
  appOat: null,
  appQnh: null,
  appSent: false,
});

/** The CDU section of an FMS state (or draft) of an aircraft with this front end. */
export const wtOf = <T extends { wt?: unknown }>(f: T) => f.wt as NonNullable<T['wt']>;

// ───────────────────────────── perf helpers ─────────────────────────────

/** Weights (lb) from the PERF INIT entries and the fuel on board. */
export function wtWeights(f: FmsState, fuelLb: number, perf: PerfTables) {
  const w = wtOf(f);
  const zfw = w.bow + w.pax * w.paxWt + w.cargo;
  const gwt = zfw + fuelLb;
  const burn = Math.round(tripFuel(perf, f.act));
  return { zfw, gwt, lw: gwt - burn };
}

export function toSpeedsReady(p: WtFms) {
  return p.toWind != null && p.toOat != null && p.toQnh != null;
}
export function appSpeedsReady(p: WtFms) {
  return p.appWind != null && p.appOat != null && p.appQnh != null;
}

// ───────────────────────────── key handling ─────────────────────────────

type D = Draft<FmsState>;

function fail(f: D, msg = 'INVALID ENTRY') {
  f.msg = msg;
}

function goPage(f: D, page: WtPage, num = 1) {
  go(f, page, num);
}

function pageCount(f: FmsState): number {
  if (f.page === 'FPLN') return 1 + Math.ceil(Math.max(0, fplnRows(workingPlan(f)).length - 2) / 5);
  if (f.page === 'LEGS') return Math.max(1, Math.ceil(Math.max(1, planLegs(workingPlan(f)).length - f.activeLeg) / 5));
  if (f.page === 'DIR') return Math.max(1, Math.ceil((planLegs(f.act).length - f.activeLeg) / 5));
  if (f.page === 'IDX') return 2;
  return 1;
}

export interface FplnRow {
  via: string;
  to: string;
  kind: 'sid' | 'rte' | 'empty' | 'app';
  routeIndex?: number;
}

export function fplnRows(plan: Plan): FplnRow[] {
  const rows: FplnRow[] = [];
  const sid = sidOf(plan);
  if (sid) rows.push({ via: sid.name, to: sid.legs[sid.legs.length - 1].ident, kind: 'sid' });
  plan.route.forEach((e, i) => rows.push({ via: e.via, to: e.to, kind: 'rte', routeIndex: i }));
  if (plan.origin) rows.push({ via: '', to: '', kind: 'empty', routeIndex: plan.route.length });
  const app = approachOf(plan);
  if (app) rows.push({ via: app.name.replace(' ', ''), to: app.legs[app.legs.length - 1].ident, kind: 'app' });
  return rows;
}

function parseAlt(s: string): AltConstraint | null {
  const m = /^(FL)?(\d{2,5})([AB])?$/.exec(s);
  if (!m) return null;
  let ft = Number(m[2]);
  if (m[1] || ft < 1000) ft *= 100;
  if (ft > 45000) return null;
  return { ft, kind: (m[3] as 'A' | 'B') ?? '@' };
}

function handleLsk(f: D, side: 'L' | 'R', n: number, ctx: FmsContext) {
  const s = f.scratch;
  const wt = wtOf(f);
  const del = s === 'DELETE';
  const plan = workingPlan(f as FmsState);
  switch (f.page) {
    case 'IDX': {
      if (f.pageNum === 1) {
        if (side === 'L' && n === 2) return goPage(f, 'STATUS');
        if (side === 'L' && n === 3) return goPage(f, 'POSINIT');
        if (side === 'R' && n === 2) return goPage(f, 'TUN');
        if (side === 'R' && n === 5) return goPage(f, 'PROG');
      }
      return fail(f, 'NOT AVAILABLE');
    }
    case 'STATUS':
      if (side === 'R' && n === 6) return goPage(f, 'POSINIT');
      if (side === 'L' && n === 6) return goPage(f, 'IDX');
      return;
    case 'POSINIT':
      if (side === 'R' && (n === 4 || n === 2)) {
        wt.posLoaded = true;
        wt.pos = formatLatLon(ctx.lat, ctx.lon);
        return;
      }
      if (side === 'L' && n === 6) return goPage(f, 'IDX');
      if (side === 'R' && n === 6) return goPage(f, 'FPLN');
      return;
    case 'FPLN':
      return fplnLsk(f, side, n, ctx);
    case 'LEGS': {
      const legs = planLegs(plan);
      const idx = f.activeLeg + (f.pageNum - 1) * 5 + (n - 1);
      if (n === 6) return side === 'R' ? goPage(f, 'FPLN') : undefined;
      const leg = legs[idx];
      if (!leg) return;
      if (side === 'R') {
        if (del) {
          take(f);
          const p = editPlan(f);
          delete p.constraints[leg.ident];
          return;
        }
        const alt = parseAlt(s.replace(/^\d{3}\//, '').replace(/^\//, ''));
        if (!alt) return fail(f);
        take(f);
        editPlan(f).constraints[leg.ident] = alt;
        return;
      }
      if (!s) {
        f.scratch = leg.ident;
        return;
      }
      // A later waypoint of the plan put on the first line: fly straight to it.
      if (idx === f.activeLeg && !f.mod) return directTo(f, s);
      return fail(f, 'NOT AVAILABLE');
    }
    case 'DEPARR': {
      const w = plan;
      if (side === 'L' && n === 1 && w.origin) return goPage(f, 'DEPART');
      if (side === 'R' && n === 2 && w.dest) {
        wt.arrSelApproach = w.approach;
        return goPage(f, 'ARRIVAL');
      }
      return fail(f, 'NOT AVAILABLE');
    }
    case 'DEPART': {
      const ap = plan.origin ? findAirport(plan.origin) : undefined;
      if (!ap) return;
      if (n === 6) return side === 'L' ? goPage(f, 'DEPARR') : goPage(f, 'FPLN');
      if (side === 'R') {
        const rw = ap.runways[n - 1];
        if (!rw) return;
        selectRunway(editPlan(f), ap, rw.id);
        return;
      }
      const sid = (SIDS[ap.ident] ?? [])[n - 1];
      if (!sid) return;
      editPlan(f).sid = sid.name;
      return;
    }
    case 'ARRIVAL': {
      const ap = plan.dest ? findAirport(plan.dest) : undefined;
      if (!ap) return;
      if (n === 6) return side === 'L' ? goPage(f, 'DEPARR') : goPage(f, 'FPLN');
      const apps = APPROACHES[ap.ident] ?? [];
      if (side === 'R') {
        const a = apps[n - 1];
        if (!a) return;
        selectApproach(editPlan(f), a);
        wt.arrSelApproach = a.name;
        return;
      }
      const a = apps.find((x) => x.name === (wt.arrSelApproach ?? plan.approach));
      const tr = a?.transitions[n - 2];
      if (!a || !tr) return;
      selectTransition(editPlan(f), a, tr.name);
      return;
    }
    case 'PERF':
      if (side === 'L' && n === 1) return goPage(f, 'PERFINIT');
      if (side === 'L' && n === 3) return goPage(f, 'TAKEOFF');
      if (side === 'L' && n === 4) return goPage(f, 'APPROACH');
      return fail(f, 'NOT AVAILABLE');
    case 'PERFINIT': {
      if (n === 6) return side === 'L' ? goPage(f, 'PERF') : goPage(f, 'TAKEOFF');
      if (side === 'R' && n === 1) {
        const a = parseAlt(s);
        if (!a) return fail(f);
        take(f);
        f.crzAlt = a.ft;
        return;
      }
      if (side === 'L' && n === 2) {
        const m = /^(\d{1,2})?(?:\/(\d{2,3}))?$/.exec(s);
        if (!s || !m || (!m[1] && !m[2])) return fail(f);
        take(f);
        if (m[1]) wt.pax = Number(m[1]);
        if (m[2]) wt.paxWt = Number(m[2]);
        return;
      }
      if (side === 'L' && n === 3) {
        if (!/^\d{1,4}$/.test(s)) return fail(f);
        wt.cargo = Number(take(f));
        return;
      }
      return;
    }
    case 'TAKEOFF':
    case 'APPROACH': {
      const to = f.page === 'TAKEOFF';
      if (n === 6) {
        if (side === 'L') return goPage(f, 'PERF');
        const ready = to ? toSpeedsReady(wt) : appSpeedsReady(wt);
        if (!ready) return fail(f, 'INCOMPLETE DATA');
        if (to) wt.toSent = true;
        else wt.appSent = true;
        return;
      }
      if (side === 'L' && n === 2) {
        const m = /^(\d{3})\/(\d{1,2})$|^(\d{1,2})$/.exec(s);
        if (!m) return fail(f);
        const w = take(f);
        const v = m[3] ? `000/${w.padStart(2, '0')}` : w;
        if (to) wt.toWind = v;
        else wt.appWind = v;
        if (to) wt.toSent = false;
        else wt.appSent = false;
        return;
      }
      if (side === 'R' && n === 1) {
        if (!/^-?\d{1,2}$/.test(s)) return fail(f);
        const v = Number(take(f));
        if (to) wt.toOat = v;
        else wt.appOat = v;
        if (to) wt.toSent = false;
        else wt.appSent = false;
        return;
      }
      if (side === 'R' && n === 2) {
        const m = /^(2\d|3[01])\.?(\d\d)$|^(9\d\d|10\d\d)$/.exec(s);
        if (!m) return fail(f);
        take(f);
        const v = m[3] ? m[3] : `${m[1]}.${m[2]}`;
        if (to) wt.toQnh = v;
        else wt.appQnh = v;
        if (to) wt.toSent = false;
        else wt.appSent = false;
        return;
      }
      return;
    }
    case 'TUN': {
      if (side === 'L' && n === 2) {
        if (!/^1(0[89]|1[0-7])\.\d{1,2}$/.test(s)) return fail(f);
        const [a, b] = take(f).split('.');
        f.nav1 = `${a}.${b.padEnd(2, '0')}`;
        return;
      }
      if (side === 'L' && n === 1) {
        if (!/^1(1[89]|[2-3]\d)\.\d{1,3}$/.test(s)) return fail(f);
        const [a, b] = take(f).split('.');
        f.com1 = `${a}.${b.padEnd(3, '0')}`;
        return;
      }
      if (side === 'L' && n === 6) return goPage(f, 'IDX');
      return;
    }
    case 'PROG':
      return;
    case 'DIR': {
      const legs = planLegs(f.act);
      if (n === 6) return;
      if (s) return directTo(f, s);
      const idx = f.activeLeg + (f.pageNum - 1) * 5 + (n - 1);
      if (legs[idx]) f.pendingDirect = idx;
      return;
    }
  }
}

function directTo(f: D, ident: string) {
  const i = directIndex(f as FmsState, ident);
  if (i < 0) return fail(f, findFix(ident) ? 'NOT IN FPLN' : 'NOT IN DATA BASE');
  take(f);
  f.pendingDirect = i;
}

function fplnLsk(f: D, side: 'L' | 'R', n: number, ctx: FmsContext) {
  const s = f.scratch;
  const del = s === 'DELETE';
  const plan = workingPlan(f as FmsState);
  if (f.pageNum === 1 && n <= 3) {
    if (n === 1 && side === 'L') {
      if (!s || del) return fail(f, del ? 'INVALID DELETE' : 'INVALID ENTRY');
      if (!findAirport(s)) return fail(f, 'NOT IN DATA BASE');
      take(f);
      const p = editPlan(f);
      if (p.origin !== s) Object.assign(p, { ...emptyPlan(), dest: p.dest, origin: s });
      return;
    }
    if (n === 1 && side === 'R') {
      if (!plan.origin) return fail(f, 'NO ORIGIN');
      if (del) {
        take(f);
        const p = editPlan(f);
        p.dest = null;
        p.approach = null;
        p.appTrans = null;
        return;
      }
      if (!findAirport(s)) return fail(f, s ? 'NOT IN DATA BASE' : 'INVALID ENTRY');
      take(f);
      const p = editPlan(f);
      if (p.dest !== s) {
        p.dest = s;
        p.approach = null;
        p.appTrans = null;
      }
      return;
    }
    if (n === 3 && side === 'L') {
      if (!plan.origin) return fail(f, 'NO ORIGIN');
      const rw = s.replace(/^RW/, '');
      if (!findAirport(plan.origin)?.runways.some((r) => r.id === rw)) return fail(f, 'NOT IN DATA BASE');
      take(f);
      editPlan(f).depRwy = rw;
      return;
    }
    return;
  }
  if (n === 6) {
    if (side === 'L' && f.mod) {
      f.mod = null;
      return;
    }
    if (side === 'R') return goPage(f, 'PERFINIT');
    return;
  }
  const rows = fplnRows(plan);
  const rowIdx = f.pageNum === 1 ? n - 4 : 2 + (f.pageNum - 2) * 5 + (n - 1);
  const row = rows[rowIdx];
  if (!row) return;
  if (row.kind === 'sid' || row.kind === 'app') return fail(f, del ? 'INVALID DELETE' : 'INVALID ENTRY');
  const ri = row.routeIndex!;
  if (del) {
    if (row.kind !== 'rte') return fail(f, 'INVALID DELETE');
    take(f);
    editPlan(f).route.splice(ri, 1);
    return;
  }
  if (!s) return;
  if (side === 'L') {
    // VIA: an airway that contains the previous fix.
    const aw = AIRWAYS[s];
    if (!aw) return fail(f, 'NOT IN DATA BASE');
    const prev = lastFixBefore(plan, ri);
    if (!prev || !aw.includes(prev)) return fail(f, 'INVALID ENTRY');
    take(f);
    const p = editPlan(f);
    if (row.kind === 'empty') p.route.push({ via: s, to: '' });
    else p.route[ri] = { via: s, to: '' };
    return;
  }
  // TO: a fix (direct) or the exit fix of the airway on this row.
  if (!findFix(s)) return fail(f, 'NOT IN DATA BASE');
  const p = editPlan(f);
  const entry = p.route[ri];
  if (entry && entry.via !== 'DIRECT') {
    const aw = AIRWAYS[entry.via] ?? [];
    const prev = lastFixBefore(plan, ri);
    if (!aw.includes(s) || (prev && aw.indexOf(s) <= aw.indexOf(prev))) {
      if (!f.mod || JSON.stringify(f.mod) === JSON.stringify(f.act)) f.mod = null;
      return fail(f, 'INVALID ENTRY');
    }
    take(f);
    entry.to = s;
    return;
  }
  take(f);
  if (row.kind === 'empty') p.route.push({ via: 'DIRECT', to: s });
  else p.route[ri] = { via: 'DIRECT', to: s };
  void ctx;
}

export function pressWt(state: FmsState, key: CduKey, ctx: FmsContext): FmsState {
  if (!ctx.powered) return state;
  return produce(state, (f) => {
    // A message sits over the scratchpad until cleared; typing still works underneath.
    const ch = charOfKey(key);
    if (ch !== undefined) {
      f.msg = null;
      if (f.scratch === 'DELETE') f.scratch = '';
      if (f.scratch.length < 24) f.scratch += ch;
      return;
    }
    const lsk = lskOf(key);
    if (lsk) {
      f.msg = null;
      handleLsk(f, lsk[0], lsk[1], ctx);
      return;
    }
    switch (key) {
      case 'CLR':
        if (f.msg) f.msg = null;
        else if (f.scratch === 'DELETE') f.scratch = '';
        else if (f.scratch) f.scratch = f.scratch.slice(0, -1);
        else f.scratch = 'DELETE';
        return;
      case 'IDX':
        return goPage(f, 'IDX');
      case 'FPLN':
        return goPage(f, 'FPLN');
      case 'LEGS':
        return goPage(f, 'LEGS');
      case 'DEPARR':
        return goPage(f, 'DEPARR');
      case 'PERF':
        return goPage(f, 'PERF');
      case 'TUN':
        return goPage(f, 'TUN');
      case 'DIR':
        f.pendingDirect = null;
        return goPage(f, 'DIR');
      case 'NEXT':
      case 'PREV': {
        const total = pageCount(f as FmsState);
        f.pageNum = key === 'NEXT' ? (f.pageNum % total) + 1 : ((f.pageNum + total - 2) % total) + 1;
        return;
      }
      case 'EXEC':
        if (f.pendingDirect != null) {
          startDirect(f, ctx);
          f.page = 'LEGS';
          f.pageNum = 1;
          return;
        }
        activatePlan(f);
        return;
      default:
        f.msg = 'NOT SIMULATED';
    }
  });
}

/** Physical keyboard → CDU key (when the CDU is focused): Enter is EXEC, Page Down / Up are NEXT / PREV. */
export function wtKeyboard(e: KeyboardEvent): CduKey | null {
  const k = e.key;
  if (k === 'Enter') return 'EXEC';
  if (k === 'PageDown') return 'NEXT';
  if (k === 'PageUp') return 'PREV';
  return typingKey(e) ?? lskFromKeyboard(e);
}

// ───────────────────────────── rendering ─────────────────────────────

const fmtAlt = (a?: AltConstraint) => (a ? `${a.ft >= 18000 ? `FL${a.ft / 100}` : a.ft}${a.kind === '@' ? '' : a.kind}` : '-----');

export function renderWt(f: FmsState, ctx: FmsContext): CduScreen {
  const { rows, set } = screenRows();
  const wt = wtOf(f);
  const perf = perfOf(ctx.aircraft);
  const plan = workingPlan(f);
  const modPfx = f.mod ? 'MOD' : 'ACT';
  const total = pageCount(f);
  let title: CduLine = {};
  const pageTag = (n = f.pageNum, t = total) => [sg(`${n}/${t}`, 'w', true)];

  switch (f.page) {
    case 'IDX':
      title = { center: [sg('INDEX')], right: pageTag() };
      if (f.pageNum === 1) {
        set(1, 'left', null, [sg('<MCDU MENU', 'd')]);
        set(2, 'left', null, [sg('<STATUS')]);
        set(3, 'left', null, [sg('<POS INIT')]);
        set(4, 'left', null, [sg('<VORDME CTL', 'd')]);
        set(5, 'left', null, [sg('<FIX', 'd')]);
        set(6, 'left', null, [sg('<HOLD', 'd')]);
        set(1, 'right', null, [sg('GNSS1 POS>', 'd')]);
        set(2, 'right', null, [sg('FREQUENCY>')]);
        set(3, 'right', null, [sg('FIX>', 'd')]);
        set(4, 'right', null, [sg('HOLD>', 'd')]);
        set(5, 'right', null, [sg('PROG>')]);
        set(6, 'right', null, [sg('SEC FPLN>', 'd')]);
      } else {
        set(1, 'left', null, [sg('<ROUTE MENU', 'd')]);
        set(2, 'left', null, [sg('<DATA LINK', 'd')]);
        set(1, 'right', null, [sg('DATABASE>', 'd')]);
      }
      break;
    case 'STATUS':
      title = { center: [sg('STATUS')], right: pageTag(1, 1) };
      set(1, 'left', [sg('NAV DATA', 'w', true)], [sg('TRAINER EXAMPLE', 'c')]);
      set(2, 'left', [sg('ACTIVE DATA BASE', 'w', true)], [sg('NOT FOR NAVIGATION', 'y')]);
      set(3, 'left', [sg('UTC', 'w', true)], [sg(new Date().toISOString().slice(11, 16) + 'Z', 'g')]);
      set(6, 'left', [sg('-------------------------', 'w', true)], [sg('<INDEX')]);
      set(6, 'right', null, [sg('POS INIT>')]);
      break;
    case 'POSINIT': {
      title = { center: [sg('POS INIT')], right: pageTag(1, 1) };
      set(1, 'left', [sg('FMS POS', 'w', true)], [sg(wt.pos ?? dashes(18), wt.pos ? 'g' : 'w')]);
      set(2, 'left', [sg('AIRPORT', 'w', true)], [sg(f.act.origin ?? dashes(5))]);
      set(3, 'left', [sg('PILOT/REF WPT', 'w', true)], [sg(dashes(5))]);
      set(4, 'left', [sg('GNSS1 POS', 'w', true)], [sg(formatLatLon(ctx.lat, ctx.lon), 'c')]);
      set(4, 'right', null, [sg('LOAD>', wt.posLoaded ? 'd' : 'w')]);
      if (wt.posLoaded) set(5, 'center', null, [sg('POS LOADED', 'g', true)]);
      set(6, 'left', [sg('-------------------------', 'w', true)], [sg('<INDEX')]);
      set(6, 'right', null, [sg('FPLN>')]);
      break;
    }
    case 'FPLN': {
      title = { left: [sg(`${modPfx} FPLN`, f.mod ? 'w' : 'c')], right: pageTag() };
      const all = fplnRows(plan);
      const legs = planLegs(plan);
      if (f.pageNum === 1) {
        set(1, 'left', [sg('ORIGIN', 'w', true)], [sg(plan.origin ?? boxes(4), plan.origin ? 'w' : 'a')]);
        set(1, 'right', [sg('DEST', 'w', true)], [sg(plan.dest ?? boxes(4), plan.dest ? 'w' : 'a')]);
        set(2, 'left', [sg('ROUTE', 'w', true)], [sg(dashes(10))]);
        set(2, 'right', [sg('DIST', 'w', true)], [sg(legs.length > 1 ? String(Math.round(planDistance(legs))) : '----')]);
        set(3, 'left', [sg('ORIG RWY', 'w', true)], [sg(plan.depRwy ? `RW${plan.depRwy}` : dashes(5))]);
      }
      const start = f.pageNum === 1 ? 0 : 2 + (f.pageNum - 2) * 5;
      const slots = f.pageNum === 1 ? [4, 5] : [1, 2, 3, 4, 5];
      slots.forEach((lsk, k) => {
        const r = all[start + k];
        if (!r) return;
        const lbl = lsk === slots[0] || r.kind === 'empty';
        if (r.kind === 'empty')
          set(lsk, 'left', [sg('VIA', 'w', true)], [sg(dashes(5))]), set(lsk, 'right', [sg('TO', 'w', true)], [sg(dashes(5))]);
        else {
          set(lsk, 'left', lbl ? [sg('VIA', 'w', true)] : null, [sg(r.via || 'DIRECT', r.kind === 'rte' ? 'w' : 'c')]);
          set(lsk, 'right', lbl ? [sg('TO', 'w', true)] : null, [sg(r.to || dashes(5), r.to ? 'w' : 'a')]);
        }
      });
      set(6, 'left', [sg('-------------------------', 'w', true)], [sg(f.mod ? '<CANCEL MOD' : '<SEC FPLN', f.mod ? 'w' : 'd')]);
      set(6, 'right', null, [sg('PERF INIT>')]);
      break;
    }
    case 'LEGS': {
      title = { left: [sg(`${modPfx} LEGS`, f.mod ? 'w' : 'c')], right: pageTag() };
      const legs = planLegs(plan);
      for (let k = 0; k < 5; k++) {
        const i = f.activeLeg + (f.pageNum - 1) * 5 + k;
        const leg = legs[i];
        if (!leg) {
          if (i === legs.length && legs.length) set(k + 1, 'center', null, [sg('----- END OF FPLN -----', 'w', true)]);
          continue;
        }
        const prev = legs[i - 1];
        const crs = prev ? `${String(Math.round(bearingDeg(prev, leg))).padStart(3, '0')}°` : '';
        const dist = prev ? `${Math.round(distanceNm(prev, leg))}NM` : '';
        const active = i === f.activeLeg && !f.mod;
        set(k + 1, 'left', [sg(`${crs}  ${dist}`, 'w', true)], [sg(leg.ident, active ? 'm' : 'w')]);
        set(k + 1, 'right', null, [sg(`${leg.spd ?? '---'}/${fmtAlt(leg.alt).padStart(6)}`, leg.alt ? 'c' : 'w')]);
      }
      set(6, 'left', [sg('-------------------------', 'w', true)], f.mod ? [sg('<CANCEL MOD')] : null);
      set(6, 'right', null, [sg('FPLN>')]);
      break;
    }
    case 'DEPARR': {
      title = { center: [sg('DEP/ARR INDEX')], right: pageTag(1, 1) };
      set(1, 'center', [sg('ACT FPLN', 'w', true)], [sg(plan.origin ?? '----', 'w')]);
      set(1, 'left', null, [sg('<DEP', plan.origin ? 'w' : 'd')]);
      set(1, 'right', null, [sg('ARR>', 'd')]);
      set(2, 'center', null, [sg(plan.dest ?? '----', 'w')]);
      set(2, 'right', null, [sg('ARR>', plan.dest ? 'w' : 'd')]);
      break;
    }
    case 'DEPART': {
      const ap = plan.origin ? findAirport(plan.origin) : undefined;
      title = { left: [sg(`${plan.origin ?? ''} DEPART`)], right: pageTag(1, 1) };
      if (ap) {
        const sids = SIDS[ap.ident] ?? [];
        ap.runways.slice(0, 5).forEach((r, i) => {
          const sel = plan.depRwy === r.id;
          set(i + 1, 'right', i === 0 ? [sg('RUNWAYS', 'w', true)] : null, [sg(`${sel ? (f.mod ? '<SEL> ' : '<ACT> ') : ''}RW${r.id}`, sel ? 'g' : 'w')]);
        });
        sids.slice(0, 5).forEach((s, i) => {
          const sel = plan.sid === s.name;
          set(i + 1, 'left', i === 0 ? [sg('DEPARTURES', 'w', true)] : null, [sg(`${s.name}${sel ? (f.mod ? ' <SEL>' : ' <ACT>') : ''}`, sel ? 'g' : 'w')]);
        });
        if (!sids.length) set(1, 'left', [sg('DEPARTURES', 'w', true)], [sg('NONE', 'd')]);
      }
      set(6, 'left', [sg('-------------------------', 'w', true)], [sg('<DEP/ARR IDX')]);
      set(6, 'right', null, [sg('FPLN>')]);
      break;
    }
    case 'ARRIVAL': {
      const ap = plan.dest ? findAirport(plan.dest) : undefined;
      title = { left: [sg(`${plan.dest ?? ''} ARRIVAL`)], right: pageTag(1, 1) };
      if (ap) {
        const apps = APPROACHES[ap.ident] ?? [];
        apps.slice(0, 5).forEach((a, i) => {
          const sel = plan.approach === a.name;
          set(i + 1, 'right', i === 0 ? [sg('APPROACHES', 'w', true)] : null, [sg(`${sel ? (f.mod ? '<SEL> ' : '<ACT> ') : ''}${a.name}`, sel ? 'g' : 'w')]);
        });
        set(1, 'left', [sg('STARS', 'w', true)], [sg('NONE', 'd')]);
        const a = apps.find((x) => x.name === (wt.arrSelApproach ?? plan.approach));
        a?.transitions.slice(0, 4).forEach((t, i) => {
          const sel = plan.approach === a.name && plan.appTrans === t.name;
          set(i + 2, 'left', i === 0 ? [sg('TRANS', 'w', true)] : null, [sg(`${t.name}${sel ? (f.mod ? ' <SEL>' : ' <ACT>') : ''}`, sel ? 'g' : 'w')]);
        });
      }
      set(6, 'left', [sg('-------------------------', 'w', true)], [sg('<DEP/ARR IDX')]);
      set(6, 'right', null, [sg('FPLN>')]);
      break;
    }
    case 'PERF':
      title = { center: [sg('PERFORMANCE MENU')], right: pageTag(1, 1) };
      set(1, 'left', null, [sg('<PERF INIT')]);
      set(2, 'left', null, [sg('<VNAV SETUP', 'd')]);
      set(3, 'left', null, [sg('<TAKEOFF')]);
      set(4, 'left', null, [sg('<APPROACH')]);
      set(1, 'right', null, [sg('FUEL MGMT>', 'd')]);
      set(2, 'right', null, [sg('FLT LOG>', 'd')]);
      break;
    case 'PERFINIT': {
      const w = wtWeights(f, ctx.fuelLb, perf);
      title = { center: [sg('ACT PERF INIT', 'c')], right: pageTag(1, 1) };
      set(1, 'left', [sg('BOW', 'w', true)], [sg(String(wt.bow), 'c')]);
      set(1, 'right', [sg('CRZ ALT', 'w', true)], [sg(f.crzAlt ? fmtAlt({ ft: f.crzAlt, kind: '@' }) : boxes(5), f.crzAlt ? 'w' : 'a')]);
      set(2, 'left', [sg('PASS/WT', 'w', true)], [sg(`${wt.pax}/${wt.paxWt}`)]);
      set(3, 'left', [sg('CARGO', 'w', true)], [sg(`${wt.cargo} LB`)]);
      set(3, 'right', [sg('= ZFW', 'w', true)], [sg(`${w.zfw} LB`)]);
      set(4, 'left', [sg('SENSED FUEL', 'w', true)], [sg(`${Math.round(ctx.fuelLb)} LB`, 'g')]);
      set(4, 'right', [sg('= GWT', 'w', true)], [sg(`${Math.round(w.gwt)} LB`)]);
      set(6, 'left', [sg('-------------------------', 'w', true)], [sg('<PERF MENU')]);
      set(6, 'right', null, [sg('TAKEOFF>')]);
      break;
    }
    case 'TAKEOFF':
    case 'APPROACH': {
      const to = f.page === 'TAKEOFF';
      const p = wt;
      const w = wtWeights(f, ctx.fuelLb, perf);
      title = { center: [sg(to ? 'TAKEOFF REF' : 'APPROACH REF')], right: pageTag(1, 1) };
      const apt = to ? f.act.origin : f.act.dest;
      const rwyId = to ? f.act.depRwy : approachOf(f.act)?.runway;
      set(1, 'left', [sg(`${apt ?? '----'}`, 'w', true)], [sg(rwyId ? `RW${rwyId}` : dashes(5))]);
      const wind = to ? p.toWind : p.appWind;
      const oat = to ? p.toOat : p.appOat;
      const qnh = to ? p.toQnh : p.appQnh;
      set(1, 'right', [sg('OAT', 'w', true)], [sg(oat != null ? `${oat}°C` : boxes(3), oat != null ? 'w' : 'a')]);
      set(2, 'left', [sg('WIND', 'w', true)], [sg(wind ? `${wind.replace('/', '°/')}KT` : boxes(6), wind ? 'w' : 'a')]);
      set(2, 'right', [sg('QNH', 'w', true)], [sg(qnh ?? boxes(5), qnh ? 'w' : 'a')]);
      set(3, 'left', [sg(to ? 'TO FLAPS' : 'LDG FLAPS', 'w', true)], [sg(to ? '15' : '35', 'g')]);
      set(3, 'right', [sg(to ? 'TOW' : 'LW', 'w', true)], [sg(`${Math.round(to ? w.gwt : w.lw)}`)]);
      const ready = to ? toSpeedsReady(p) : appSpeedsReady(p);
      if (to) {
        const v = takeoffSpeeds(perf, w.gwt);
        set(4, 'left', [sg('V1  VR  V2', 'w', true)], [sg(ready ? `${v.v1} ${v.vr} ${v.v2}` : '--- --- ---', ready ? 'g' : 'w')]);
        set(4, 'right', [sg('VT', 'w', true)], [sg(ready ? `${v.vt}` : '---', ready ? 'g' : 'w')]);
      } else {
        const v = landingSpeeds(perf, w.lw);
        set(4, 'left', [sg('VREF  VAPP', 'w', true)], [sg(ready ? `${v.vls}  ${v.vapp}` : '---  ---', ready ? 'g' : 'w')]);
      }
      set(5, 'center', null, [sg('EXAMPLE SPEEDS: VERIFY IN SIM', 'y', true)]);
      set(6, 'left', [sg('-------------------------', 'w', true)], [sg('<PERF MENU')]);
      const sent = to ? p.toSent : p.appSent;
      set(6, 'right', null, [sg(sent ? 'SENT' : 'SEND>', sent ? 'g' : ready ? 'w' : 'd')]);
      break;
    }
    case 'PROG': {
      title = { center: [sg('PROGRESS')], right: pageTag(1, 1) };
      const legs = planLegs(f.act);
      const to = legs[f.activeLeg];
      const here = { lat: ctx.lat, lon: ctx.lon };
      if (to) {
        const d = distanceNm(here, to);
        set(1, 'left', [sg('TO', 'w', true)], [sg(to.ident, 'm')]);
        set(1, 'right', [sg('DIST', 'w', true)], [sg(`${d.toFixed(1)} NM`)]);
        const dest = legs[legs.length - 1];
        let rem = d;
        for (let i = f.activeLeg + 1; i < legs.length; i++) rem += distanceNm(legs[i - 1], legs[i]);
        set(2, 'left', [sg('DEST', 'w', true)], [sg(dest.ident)]);
        set(2, 'right', [sg('DIST', 'w', true)], [sg(`${Math.round(rem)} NM`)]);
      } else set(1, 'left', [sg('TO', 'w', true)], [sg(dashes(5))]);
      set(3, 'left', [sg('FUEL', 'w', true)], [sg(`${Math.round(ctx.fuelLb)} LB`, 'g')]);
      set(3, 'right', [sg('GS', 'w', true)], [sg(`${Math.round(ctx.gsKt)} KT`, 'g')]);
      break;
    }
    case 'TUN':
      title = { center: [sg('TUNE')], right: pageTag(1, 1) };
      set(1, 'left', [sg('COM1', 'w', true)], [sg(f.com1, 'g')]);
      set(2, 'left', [sg('NAV1', 'w', true)], [sg(f.nav1, 'g')]);
      set(6, 'left', [sg('-------------------------', 'w', true)], [sg('<INDEX')]);
      break;
    case 'DIR': {
      title = { center: [sg('DIRECT TO')], right: pageTag() };
      const legs = planLegs(f.act);
      for (let k = 0; k < 5; k++) {
        const i = f.activeLeg + (f.pageNum - 1) * 5 + k;
        const leg = legs[i];
        if (!leg) continue;
        const sel = f.pendingDirect === i;
        set(k + 1, 'left', k === 0 ? [sg('WAYPOINTS', 'w', true)] : null, [sg(`<${leg.ident}${sel ? '  <SEL>' : ''}`, sel ? 'g' : 'w')]);
      }
      if (f.pendingDirect != null) set(6, 'center', null, [sg('PRESS EXEC TO GO DIRECT', 'y', true)]);
      break;
    }
  }

  const scratch = f.msg ? [sg(f.msg, 'y')] : [sg(f.scratch, f.scratch === 'DELETE' ? 'w' : 'w')];
  return { title, rows, scratch, exec: !!f.mod || f.pendingDirect != null };
}

/** The CJ4's FMS front end. */
export const WT_CDU: FmsFrontEnd<'wt'> = {
  key: 'wt',
  init: initialWtFms,
  press: pressWt,
  render: renderWt,
  keyboard: wtKeyboard,
  pad: {
    fn: [
      [
        ['IDX', 'IDX'],
        ['FPLN', 'FPLN'],
        ['LEGS', 'LEGS'],
        ['DEPARR', 'DEP ARR'],
        ['PERF', 'PERF'],
      ],
      [
        ['DIR', 'DIR'],
        ['TUN', 'TUN'],
        ['PREV', 'PREV'],
        ['NEXT', 'NEXT'],
        ['EXEC', 'EXEC'],
      ],
    ],
    num: [
      ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['7', '7'], ['8', '8'], ['9', '9'],
      ['DOT', '.'], ['0', '0'], ['PLUSMINUS', '+/-'], ['DIV', '/'], ['SP', 'SP'], ['CLR', 'CLR'],
    ],
    help: 'Keys: letters/digits · / . - · Space · Backspace = CLR · Enter = EXEC · F1–F6 = 1L–6L · Shift+F1–F6 = 1R–6R · PgUp/PgDn = PREV/NEXT',
  },
  scratchBox: true,
};
