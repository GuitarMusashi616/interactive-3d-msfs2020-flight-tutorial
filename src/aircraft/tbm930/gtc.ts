/**
 * The Garmin GTC 580 touch controller of the TBM 930's G3000: the FMS front end of the TBM. Simplified:
 * a grid of touch buttons (the line-select keys L1–L6 / R1–R6 of the shared FMS model), a keypad for
 * data entry, BACK / HOME, and the PFD / MFD / NAV-COM mode keys of the bezel. As on the real unit, a
 * change to the flight plan is active at once (no MOD / EXEC): only a DIRECT TO waits for ACTIVATE.
 * The flight plan itself is the shared FMS core (src/fms/plan.ts); this file has only the GTC's pages
 * and its own entries (`fms.gtc`). Pure functions: (state, key, context) → new state.
 */
import { produce, type Draft } from 'immer';
import { APPROACHES, AIRWAYS, SIDS, bearingDeg, distanceNm, findAirport, findFix } from '../../sim/navdb';
import {
  activatePlan,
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
} from '../../fms/plan';
import { landingSpeeds, perfOf, takeoffSpeeds, tripFuel, type PerfTables } from '../../fms/perf';
import { charOfKey, goPage, lskFromKeyboard, lskOf, screenRows, sg, take, typingKey } from '../../fms/unit';
import type { AltConstraint, CduKey, CduLine, CduScreen, FmsContext, FmsFrontEnd, FmsState, Plan, Seg } from '../../fms/types';

export type GtcPage = 'HOME' | 'PFDHOME' | 'FPLN' | 'PROC' | 'DEPART' | 'ARRIVE' | 'DIR' | 'TUN' | 'SPDBUG' | 'WF' | 'MINS' | 'UTIL';

/** A field waiting for the keypad: its page and name (`via3` / `to3` = route entry 3). */
export interface GtcField {
  page: string;
  id: string;
}

/** The GTC's own entries (`fms.gtc`). */
export interface GtcFms {
  /** Field selected for keypad entry (touched; ENTER puts the keypad text in it). */
  field: GtcField | null;
  /** Pages to go BACK to. */
  hist: string[];
  /** Weight and fuel (lb): basic empty weight, pilot and passengers, cargo; FOB synchronised to the gauges. */
  bew: number;
  pax: number;
  cargo: number;
  fobSync: boolean;
  /** Speed bugs shown on the PFD airspeed tape. */
  toBugs: boolean;
  appBugs: boolean;
  /** BARO minimums (ft), or null. */
  minimums: number | null;
  /** Approach chosen on the APPROACH page, waiting for a transition. */
  arrSel: string | null;
}

export const initialGtcFms = (): GtcFms => ({
  field: null,
  hist: [],
  bew: 4630,
  pax: 0,
  cargo: 0,
  fobSync: false,
  toBugs: false,
  appBugs: false,
  minimums: null,
  arrSel: null,
});

/** The GTC section of an FMS state (or draft) of an aircraft with this front end. */
export const gtcOf = <T extends { gtc?: unknown }>(f: T) => f.gtc as NonNullable<T['gtc']>;

// ───────────────────────────── weights and speeds ─────────────────────────────

/** Weights (lb) from the WEIGHT AND FUEL entries and the fuel on board. */
export function gtcWeights(f: FmsState, fuelLb: number, perf: PerfTables) {
  const w = gtcOf(f);
  const zfw = w.bew + w.pax + w.cargo;
  const gwt = zfw + fuelLb;
  return { zfw, gwt, lw: gwt - Math.round(tripFuel(perf, f.act)) };
}

/** The speed bugs (kt) for the weights: VR, VX, VY and VAPP (EXAMPLE values from perf tables). */
export function gtcBugs(f: FmsState, fuelLb: number, perf: PerfTables) {
  const w = gtcWeights(f, fuelLb, perf);
  const to = takeoffSpeeds(perf, w.gwt);
  const app = landingSpeeds(perf, w.lw);
  return { vr: to.vr, vx: to.v2, vy: to.v2 + 24, vref: app.vls, vapp: app.vapp };
}

// ───────────────────────────── key handling ─────────────────────────────

type D = Draft<FmsState>;

const fail = (f: D, msg = 'INVALID ENTRY') => void (f.msg = msg);

function go(f: D, page: GtcPage) {
  const g = gtcOf(f);
  if (f.page !== page) g.hist.push(f.page);
  if (g.hist.length > 8) g.hist.shift();
  g.field = null;
  goPage(f, page);
}

/** The flight plan page shows three route rows per page. */
const ROUTE_ROWS = 3;

function pageCount(f: FmsState): number {
  if (f.page === 'FPLN') return Math.max(1, Math.ceil((f.act.route.length + 1) / ROUTE_ROWS));
  if (f.page === 'DIR') return Math.max(1, Math.ceil((planLegs(f.act).length - f.activeLeg) / 5));
  return 1;
}

function parseAlt(s: string): AltConstraint | null {
  const m = /^(FL)?(\d{2,5})$/.exec(s);
  if (!m) return null;
  let ft = Number(m[2]);
  if (m[1] || ft < 1000) ft *= 100;
  if (ft > 31000) return null;
  return { ft, kind: '@' };
}

/** Edits are active at once on the GTC. */
function edit(f: D, change: (p: Draft<Plan>) => void) {
  change(editPlan(f));
  activatePlan(f);
}

/** Fields: what each one does with the keypad text (an error message, or nothing when it was taken). */
function enter(f: D, field: GtcField, text: string, ctx: FmsContext): string | void {
  const g = gtcOf(f);
  const plan = f.act;
  const route = /^(via|to)(\d+)$/.exec(field.id);
  if (route) {
    const ri = Number(route[2]);
    const entry = plan.route[ri];
    if (route[1] === 'via') {
      // LOAD AIRWAY: an airway that contains the waypoint before this row.
      const aw = AIRWAYS[text];
      if (!aw) return 'NOT IN DATA BASE';
      const prev = lastFixBefore(plan, ri);
      if (!prev || !aw.includes(prev)) return `${text} DOES NOT CONTAIN ${prev ?? 'THE LAST WAYPOINT'}`;
      edit(f, (p) => (entry ? (p.route[ri] = { via: text, to: '' }) : p.route.push({ via: text, to: '' })));
      return;
    }
    if (!findFix(text)) return 'NOT IN DATA BASE';
    if (entry && entry.via !== 'DIRECT') {
      // The exit waypoint of the airway on this row.
      const aw = AIRWAYS[entry.via] ?? [];
      const prev = lastFixBefore(plan, ri);
      if (!aw.includes(text) || (prev && aw.indexOf(text) <= aw.indexOf(prev))) return `NOT ON ${entry.via} AFTER ${prev}`;
      edit(f, (p) => (p.route[ri].to = text));
      return;
    }
    edit(f, (p) => (entry ? (p.route[ri] = { via: 'DIRECT', to: text }) : p.route.push({ via: 'DIRECT', to: text })));
    return;
  }
  switch (field.id) {
    case 'origin':
      if (!findAirport(text)) return 'NOT IN DATA BASE';
      edit(f, (p) => {
        if (p.origin !== text) Object.assign(p, { ...emptyPlan(), dest: p.dest, origin: text });
      });
      return;
    case 'dest':
      if (!plan.origin) return 'ENTER THE ORIGIN FIRST';
      if (!findAirport(text)) return 'NOT IN DATA BASE';
      edit(f, (p) => {
        if (p.dest === text) return;
        p.dest = text;
        p.approach = null;
        p.appTrans = null;
      });
      return;
    case 'crz': {
      const a = parseAlt(text);
      if (!a) return 'INVALID ENTRY';
      f.crzAlt = a.ft;
      return;
    }
    case 'dir': {
      const i = directIndex(f as FmsState, text);
      if (i < 0) return findFix(text) ? 'NOT IN THE FLIGHT PLAN' : 'NOT IN DATA BASE';
      f.pendingDirect = i;
      return;
    }
    case 'com1':
      if (!/^1(1[89]|[2-3]\d)\.\d{1,3}$/.test(text)) return 'INVALID FREQUENCY';
      f.com1 = `${text.split('.')[0]}.${text.split('.')[1].padEnd(3, '0')}`;
      return;
    case 'nav1':
      if (!/^1(0[89]|1[0-7])\.\d{1,2}$/.test(text)) return 'INVALID FREQUENCY';
      f.nav1 = `${text.split('.')[0]}.${text.split('.')[1].padEnd(2, '0')}`;
      return;
    case 'pax':
    case 'cargo':
      if (!/^\d{1,4}$/.test(text) || Number(text) > (field.id === 'pax' ? 1500 : 400)) return 'INVALID WEIGHT';
      g[field.id] = Number(text);
      g.toBugs = g.appBugs = false;
      return;
    case 'mins':
      if (!/^\d{1,5}$/.test(text)) return 'INVALID ENTRY';
      g.minimums = Number(text);
      return;
  }
  void ctx;
  return 'INVALID ENTRY';
}

/** Touch a field: it waits for the keypad, or takes what was typed already. */
function touchField(f: D, id: string, ctx: FmsContext) {
  const g = gtcOf(f);
  const field = { page: f.page, id };
  if (f.scratch) {
    const err = enter(f, field, f.scratch, ctx);
    if (err) return fail(f, err);
    take(f);
    g.field = null;
    return;
  }
  g.field = g.field?.id === id ? null : field;
}

function handleLsk(f: D, side: 'L' | 'R', n: number, ctx: FmsContext) {
  const g = gtcOf(f);
  const plan = f.act;
  const k = `${side}${n}`;
  const nav: Partial<Record<string, GtcPage>> = {};
  switch (f.page) {
    case 'HOME':
      Object.assign(nav, { L1: 'FPLN', R1: 'PROC', L2: 'DIR', R2: 'TUN', L3: 'WF', R3: 'PFDHOME', R5: 'UTIL' });
      break;
    case 'PFDHOME':
      Object.assign(nav, { L1: 'SPDBUG', R1: 'MINS', R3: 'HOME' });
      break;
    case 'PROC':
      Object.assign(nav, { L1: 'DEPART', L3: 'ARRIVE', R1: 'FPLN' });
      break;
    case 'FPLN': {
      if (k === 'L1') return touchField(f, 'origin', ctx);
      if (k === 'R1') return touchField(f, 'dest', ctx);
      if (k === 'L2') return plan.origin ? go(f, 'DEPART') : fail(f, 'ENTER THE ORIGIN FIRST');
      if (k === 'R2') {
        if (!plan.dest) return fail(f, 'ENTER THE DESTINATION FIRST');
        g.arrSel = plan.approach;
        return go(f, 'ARRIVE');
      }
      if (k === 'R6') return touchField(f, 'crz', ctx);
      if (n >= 3 && n <= 5) {
        if (!plan.origin) return fail(f, 'ENTER THE ORIGIN FIRST');
        const ri = (f.pageNum - 1) * ROUTE_ROWS + (n - 3);
        if (ri > plan.route.length) return;
        if (side === 'R' && plan.route[ri] && plan.route[ri].via !== 'DIRECT' && !plan.route[ri].to) return touchField(f, `to${ri}`, ctx);
        return touchField(f, `${side === 'L' ? 'via' : 'to'}${ri}`, ctx);
      }
      return;
    }
    case 'DEPART': {
      const ap = plan.origin ? findAirport(plan.origin) : undefined;
      if (!ap || n === 6) return;
      if (side === 'R') {
        const rw = ap.runways[n - 1];
        if (rw) edit(f, (p) => selectRunway(p, ap, rw.id));
        return;
      }
      const sid = (SIDS[ap.ident] ?? [])[n - 1];
      if (sid) edit(f, (p) => (p.sid = sid.name));
      return;
    }
    case 'ARRIVE': {
      const ap = plan.dest ? findAirport(plan.dest) : undefined;
      if (!ap || n === 6) return;
      const apps = APPROACHES[ap.ident] ?? [];
      if (side === 'R') {
        const a = apps[n - 1];
        if (!a) return;
        edit(f, (p) => selectApproach(p, a));
        g.arrSel = a.name;
        return;
      }
      const a = apps.find((x) => x.name === (g.arrSel ?? plan.approach));
      const tr = a?.transitions[n - 2];
      if (a && tr) edit(f, (p) => selectTransition(p, a, tr.name));
      return;
    }
    case 'DIR': {
      if (k === 'R6') {
        if (f.pendingDirect == null) return fail(f, 'SELECT A WAYPOINT FIRST');
        startDirect(f, ctx);
        g.hist = [];
        goPage(f, 'FPLN');
        return;
      }
      if (k === 'L6') return touchField(f, 'dir', ctx);
      if (side === 'L' && n <= 5) {
        const idx = f.activeLeg + (f.pageNum - 1) * 5 + (n - 1);
        if (planLegs(f.act)[idx]) f.pendingDirect = idx;
      }
      return;
    }
    case 'TUN':
      if (k === 'L1') return touchField(f, 'com1', ctx);
      if (k === 'L2') return touchField(f, 'nav1', ctx);
      return;
    case 'WF':
      if (k === 'L2') return touchField(f, 'pax', ctx);
      if (k === 'L3') return touchField(f, 'cargo', ctx);
      if (k === 'R5') {
        g.fobSync = true;
        g.toBugs = g.appBugs = false;
      }
      return;
    case 'SPDBUG':
      if (k === 'L5' || k === 'R5') {
        if (!g.fobSync) return fail(f, 'SET WEIGHT AND FUEL FIRST');
        if (k === 'L5') g.toBugs = !g.toBugs;
        else g.appBugs = !g.appBugs;
      }
      return;
    case 'MINS':
      if (k === 'L1') return touchField(f, 'mins', ctx);
      return;
  }
  const to = nav[k];
  if (to) return go(f, to);
  fail(f, 'NOT AVAILABLE IN THIS TRAINER');
}

export function pressGtc(state: FmsState, key: CduKey, ctx: FmsContext): FmsState {
  if (!ctx.powered) return state;
  return produce(state, (f) => {
    const g = gtcOf(f);
    const ch = charOfKey(key);
    if (ch !== undefined) {
      f.msg = null;
      if (f.scratch.length < 20) f.scratch += ch;
      return;
    }
    const lsk = lskOf(key);
    if (lsk) {
      f.msg = null;
      handleLsk(f, lsk[0], lsk[1], ctx);
      return;
    }
    f.msg = null;
    switch (key) {
      case 'CLR':
        if (f.scratch) f.scratch = f.scratch.slice(0, -1);
        else g.field = null;
        return;
      case 'ENT': {
        if (!g.field) return fail(f, f.scratch ? 'TOUCH THE FIELD TO ENTER IT IN' : 'TOUCH A FIELD FIRST');
        const err = enter(f, g.field, f.scratch, ctx);
        if (err) return fail(f, err);
        take(f);
        g.field = null;
        return;
      }
      case 'BACK': {
        if (g.field || f.scratch) {
          g.field = null;
          f.scratch = '';
          return;
        }
        const prev = g.hist.pop() ?? 'HOME';
        goPage(f, prev);
        return;
      }
      case 'HOME':
        return go(f, 'HOME');
      case 'PFDHOME':
        return go(f, 'PFDHOME');
      case 'TUN':
        return go(f, 'TUN');
      case 'NEXT':
      case 'PREV': {
        const total = pageCount(f as FmsState);
        f.pageNum = key === 'NEXT' ? Math.min(total, f.pageNum + 1) : Math.max(1, f.pageNum - 1);
        return;
      }
      default:
        f.msg = 'NOT ON THE GTC';
    }
  });
}

/** Physical keyboard → GTC key (when the GTC is focused): Enter is ENTER, Escape BACK, Page Down / Up scroll. */
export function gtcKeyboard(e: KeyboardEvent): CduKey | null {
  const k = e.key;
  if (k === 'Enter') return 'ENT';
  if (k === 'Home') return 'HOME';
  if (k === 'PageDown') return 'NEXT';
  if (k === 'PageUp') return 'PREV';
  return typingKey(e) ?? lskFromKeyboard(e);
}

// ───────────────────────────── rendering ─────────────────────────────

/**
 * The screen: each row's `label` is a touch button's caption and `data` its value. Colours: cyan values,
 * white plain, magenta the active waypoint, grey ('d') an inactive button; a yellow caption marks the
 * field waiting for the keypad. `scratch` is the keypad's entry line.
 */
const FIELD_NAMES: Record<string, string> = {
  origin: 'ORIGIN',
  dest: 'DESTINATION',
  crz: 'CRUISE ALTITUDE',
  dir: 'DIRECT TO',
  com1: 'COM1',
  nav1: 'NAV1',
  pax: 'PILOT & PASSENGERS LB',
  cargo: 'CARGO LB',
  mins: 'BARO MINIMUMS FT',
};
const fieldName = (id: string) => FIELD_NAMES[id] ?? (id.startsWith('via') ? 'AIRWAY' : 'WAYPOINT');

const fmtAlt = (ft: number) => (ft >= 18000 ? `FL${Math.round(ft / 100)}` : `${ft.toLocaleString('en-US')} FT`);
const lb = (v: number) => `${Math.round(v).toLocaleString('en-US')} LB`;

export function renderGtc(f: FmsState, ctx: FmsContext): CduScreen {
  const { rows, set } = screenRows();
  const g = gtcOf(f);
  const perf = perfOf(ctx.aircraft);
  const plan = f.act;
  const total = pageCount(f);
  /** A touch button: caption, value (or none), and its colours. */
  const btn = (n: number, side: 'left' | 'right', caption: string, value: string | null = null, vc: Seg['c'] = 'c', dim = false) => {
    const sel = g.field?.page === f.page && g.field.id === fieldIdAt(f, side, n);
    set(n, side, [sg(caption, sel ? 'y' : dim ? 'd' : 'w', true)], [sg(value ?? '', dim ? 'd' : vc)]);
  };
  let title = '';

  switch (f.page) {
    case 'HOME':
      title = 'MFD HOME';
      btn(1, 'left', 'FLIGHT PLAN');
      btn(1, 'right', 'PROC');
      btn(2, 'left', 'DIRECT TO');
      btn(2, 'right', 'NAV/COM');
      btn(3, 'left', 'WEIGHT AND FUEL');
      btn(3, 'right', 'PFD HOME');
      btn(4, 'left', 'NEAREST', null, 'c', true);
      btn(4, 'right', 'WAYPOINT INFO', null, 'c', true);
      btn(5, 'left', 'AIRCRAFT SYSTEMS', null, 'c', true);
      btn(5, 'right', 'UTILITIES');
      btn(6, 'left', 'CHARTS', null, 'c', true);
      btn(6, 'right', 'CHECKLIST', null, 'c', true);
      break;
    case 'PFDHOME':
      title = 'PFD HOME';
      btn(1, 'left', 'SPEED BUGS', g.toBugs || g.appBugs ? 'ON' : 'OFF', g.toBugs || g.appBugs ? 'g' : 'w');
      btn(1, 'right', 'MINIMUMS', g.minimums != null ? `BARO ${g.minimums}` : 'OFF');
      btn(2, 'left', 'TIMERS', null, 'c', true);
      btn(2, 'right', 'PFD MAP SETTINGS', null, 'c', true);
      btn(3, 'left', 'SENSORS', null, 'c', true);
      btn(3, 'right', 'MFD HOME');
      break;
    case 'PROC':
      title = 'PROCEDURES';
      btn(1, 'left', 'DEPARTURE', sidOf(plan)?.name ?? (plan.depRwy ? `RW${plan.depRwy}` : '–'));
      btn(2, 'left', 'ARRIVAL', 'NONE', 'c', true);
      btn(3, 'left', 'APPROACH', plan.approach ?? '–');
      btn(1, 'right', 'FLIGHT PLAN');
      break;
    case 'FPLN': {
      title = 'ACTIVE FLIGHT PLAN';
      const legs = planLegs(plan);
      btn(1, 'left', 'ORIGIN', plan.origin ?? '____', plan.origin ? 'c' : 'a');
      btn(1, 'right', 'DESTINATION', plan.dest ?? '____', plan.dest ? 'c' : 'a');
      btn(2, 'left', 'DEPARTURE', plan.depRwy ? `RW${plan.depRwy}${plan.sid ? ` ${plan.sid}` : ''}` : 'SELECT', plan.depRwy ? 'c' : 'w', !plan.origin);
      btn(2, 'right', 'APPROACH', plan.approach ? `${plan.approach}${plan.appTrans ? ` ${plan.appTrans}` : ''}` : 'SELECT', plan.approach ? 'c' : 'w', !plan.dest);
      for (let k = 0; k < ROUTE_ROWS; k++) {
        const ri = (f.pageNum - 1) * ROUTE_ROWS + k;
        const e = plan.route[ri];
        if (ri > plan.route.length) continue;
        if (!e) {
          btn(3 + k, 'left', 'LOAD AIRWAY', null, 'c', !plan.origin);
          btn(3 + k, 'right', 'ADD WAYPOINT', null, 'c', !plan.origin);
          continue;
        }
        btn(3 + k, 'left', 'AIRWAY', e.via === 'DIRECT' ? 'DIRECT' : e.via, e.via === 'DIRECT' ? 'w' : 'c');
        const active = legs[f.activeLeg]?.ident === e.to && !!e.to;
        btn(3 + k, 'right', e.via !== 'DIRECT' && !e.to ? 'EXIT' : 'WAYPOINT', e.to || '____', active ? 'm' : e.to ? 'c' : 'a');
      }
      const dist = legs.length > 1 ? `${Math.round(planDistance(legs))} NM` : '–';
      set(6, 'left', [sg(`DIST ${dist}  ${f.pageNum}/${total}`, 'w', true)], [sg(legs[f.activeLeg] && f.activeLeg > 0 ? `→ ${legs[f.activeLeg].ident}` : '', 'm')]);
      btn(6, 'right', 'CRUISE ALT', f.crzAlt ? fmtAlt(f.crzAlt) : '____', f.crzAlt ? 'c' : 'a');
      break;
    }
    case 'DEPART': {
      const ap = plan.origin ? findAirport(plan.origin) : undefined;
      title = `DEPARTURE ${plan.origin ?? ''}`;
      if (ap) {
        ap.runways.slice(0, 5).forEach((r, i) => btn(i + 1, 'right', i ? '' : 'RUNWAY', `RW${r.id}${plan.depRwy === r.id ? ' ✓' : ''}`, plan.depRwy === r.id ? 'g' : 'w'));
        const sids = SIDS[ap.ident] ?? [];
        sids.slice(0, 5).forEach((s, i) => btn(i + 1, 'left', i ? '' : 'DEPARTURE', `${s.name}${plan.sid === s.name ? ' ✓' : ''}`, plan.sid === s.name ? 'g' : 'w'));
        if (!sids.length) set(1, 'left', [sg('DEPARTURE', 'd', true)], [sg('NONE', 'd')]);
      }
      break;
    }
    case 'ARRIVE': {
      const ap = plan.dest ? findAirport(plan.dest) : undefined;
      title = `APPROACH ${plan.dest ?? ''}`;
      if (ap) {
        const apps = APPROACHES[ap.ident] ?? [];
        apps.slice(0, 5).forEach((a, i) => btn(i + 1, 'right', i ? '' : 'APPROACH', `${a.name}${plan.approach === a.name ? ' ✓' : ''}`, plan.approach === a.name ? 'g' : 'w'));
        set(1, 'left', [sg('ARRIVAL', 'd', true)], [sg('NONE', 'd')]);
        const a = apps.find((x) => x.name === (g.arrSel ?? plan.approach));
        a?.transitions.slice(0, 4).forEach((t, i) => {
          const sel = plan.approach === a.name && plan.appTrans === t.name;
          btn(i + 2, 'left', i ? '' : 'TRANSITION', `${t.name}${sel ? ' ✓' : ''}`, sel ? 'g' : 'w');
        });
      }
      break;
    }
    case 'DIR': {
      title = 'DIRECT TO';
      const legs = planLegs(f.act);
      for (let k = 0; k < 5; k++) {
        const i = f.activeLeg + (f.pageNum - 1) * 5 + k;
        const leg = legs[i];
        if (!leg) continue;
        const prev = legs[i - 1];
        const sel = f.pendingDirect === i;
        btn(k + 1, 'left', k ? '' : 'FLIGHT PLAN WAYPOINTS', `${leg.ident}${sel ? ' ✓' : ''}`, sel ? 'g' : i === f.activeLeg ? 'm' : 'w');
        if (prev) set(k + 1, 'right', [sg('', 'w', true)], [sg(`${String(Math.round(bearingDeg(prev, leg))).padStart(3, '0')}°  ${Math.round(distanceNm(prev, leg))} NM`, 'd')]);
      }
      btn(6, 'left', 'WAYPOINT', null);
      btn(6, 'right', 'ACTIVATE', null, 'c', f.pendingDirect == null);
      break;
    }
    case 'TUN':
      title = 'NAV/COM';
      btn(1, 'left', 'COM1 ACTIVE', f.com1, 'g');
      btn(2, 'left', 'NAV1 ACTIVE', f.nav1, 'g');
      btn(1, 'right', 'COM2', '121.500', 'c', true);
      btn(2, 'right', 'NAV2', '110.00', 'c', true);
      btn(3, 'left', 'XPDR', '1200  ALT', 'g', true);
      break;
    case 'WF': {
      const w = gtcWeights(f, ctx.fuelLb, perf);
      title = 'WEIGHT AND FUEL';
      set(1, 'left', [sg('BASIC EMPTY WEIGHT', 'w', true)], [sg(lb(g.bew), 'w')]);
      btn(2, 'left', 'PILOT & PASSENGERS', lb(g.pax));
      btn(3, 'left', 'CARGO', lb(g.cargo));
      set(1, 'right', [sg('ZERO FUEL WEIGHT', 'w', true)], [sg(lb(w.zfw), 'w')]);
      set(2, 'right', [sg('FUEL ON BOARD', 'w', true)], [sg(g.fobSync ? lb(ctx.fuelLb) : '____', g.fobSync ? 'g' : 'a')]);
      set(3, 'right', [sg('GROSS WEIGHT', 'w', true)], [sg(g.fobSync ? lb(w.gwt) : '____', g.fobSync ? (w.gwt > 7394 ? 'a' : 'w') : 'a')]);
      set(4, 'right', [sg('EST LANDING WEIGHT', 'w', true)], [sg(g.fobSync ? lb(w.lw) : '____', 'w')]);
      btn(5, 'right', 'FOB SYNC', g.fobSync ? 'SYNCED' : 'TOUCH', g.fobSync ? 'g' : 'w');
      set(6, 'center', null, [sg('EXAMPLE WEIGHTS – MAX TAKEOFF 7,394 LB', 'y', true)]);
      break;
    }
    case 'SPDBUG': {
      title = 'SPEED BUGS';
      const b = g.fobSync ? gtcBugs(f, ctx.fuelLb, perf) : null;
      const v = (x?: number) => (b && x ? `${x} KT` : '___');
      set(1, 'left', [sg('VR', 'w', true)], [sg(v(b?.vr), b ? 'c' : 'd')]);
      set(2, 'left', [sg('VX', 'w', true)], [sg(v(b?.vx), b ? 'c' : 'd')]);
      set(3, 'left', [sg('VY', 'w', true)], [sg(v(b?.vy), b ? 'c' : 'd')]);
      set(1, 'right', [sg('VREF', 'w', true)], [sg(v(b?.vref), b ? 'c' : 'd')]);
      set(2, 'right', [sg('VAPP', 'w', true)], [sg(v(b?.vapp), b ? 'c' : 'd')]);
      btn(5, 'left', 'TAKEOFF BUGS', g.toBugs ? 'ON' : 'OFF', g.toBugs ? 'g' : 'w', !g.fobSync);
      btn(5, 'right', 'LANDING BUGS', g.appBugs ? 'ON' : 'OFF', g.appBugs ? 'g' : 'w', !g.fobSync);
      set(6, 'center', null, [sg(g.fobSync ? 'EXAMPLE SPEEDS FROM THE WEIGHT' : 'SET WEIGHT AND FUEL FIRST', 'y', true)]);
      break;
    }
    case 'MINS':
      title = 'MINIMUMS';
      btn(1, 'left', 'BARO', g.minimums != null ? `${g.minimums} FT` : 'OFF', g.minimums != null ? 'c' : 'w');
      break;
    case 'UTIL':
      title = 'UTILITIES';
      set(1, 'left', [sg('NAV DATABASE', 'w', true)], [sg('TRAINER EXAMPLE', 'c')]);
      set(2, 'left', [sg('STATUS', 'w', true)], [sg('NOT FOR NAVIGATION', 'y')]);
      set(3, 'left', [sg('UTC', 'w', true)], [sg(new Date().toISOString().slice(11, 16) + 'Z', 'g')]);
      break;
  }

  const scratch = f.msg
    ? [sg(f.msg, 'y')]
    : g.field
      ? [sg(`${fieldName(g.field.id)}: `, 'w', true), sg(`${f.scratch}_`, 'c')]
      : [sg(f.scratch, 'c')];
  const titleLine: CduLine = { left: [sg(title)], right: total > 1 ? [sg(`${f.pageNum}/${total}`, 'w', true)] : undefined };
  return { title: titleLine, rows, scratch, exec: f.pendingDirect != null };
}

/** The field a button of the page stands for (to show it selected). */
function fieldIdAt(f: FmsState, side: 'left' | 'right', n: number): string | null {
  const L = side === 'left';
  switch (f.page) {
    case 'FPLN':
      if (n === 1) return L ? 'origin' : 'dest';
      if (n === 6) return L ? null : 'crz';
      if (n >= 3 && n <= 5) return `${L ? 'via' : 'to'}${(f.pageNum - 1) * ROUTE_ROWS + (n - 3)}`;
      return null;
    case 'TUN':
      return L ? (n === 1 ? 'com1' : n === 2 ? 'nav1' : null) : null;
    case 'WF':
      return L ? (n === 2 ? 'pax' : n === 3 ? 'cargo' : null) : null;
    case 'MINS':
      return L && n === 1 ? 'mins' : null;
    case 'DIR':
      return L && n === 6 ? 'dir' : null;
  }
  return null;
}

/** The keypad of the GTC screen, as drawn and as clickable boxes (src/aircraft/tbm930/cockpit.ts). */
export const GTC_KEYPAD: (CduKey | null)[][] = [
  ['A', 'B', 'C', 'D', 'E', 'F'],
  ['G', 'H', 'I', 'J', 'K', 'L'],
  ['M', 'N', 'O', 'P', 'Q', 'R'],
  ['S', 'T', 'U', 'V', 'W', 'X'],
  ['Y', 'Z', 'DOT', 'DIV', 'PLUSMINUS', 'SP'],
  ['1', '2', '3', '4', '5', 'CLR'],
  ['6', '7', '8', '9', '0', null],
];
/** Bottom bar keys, left to right (ENTER sits under the keypad). */
export const GTC_BAR: CduKey[] = ['BACK', 'HOME', 'PREV', 'NEXT', 'ENT'];

/** The TBM 930's FMS front end. */
export const GTC: FmsFrontEnd<'gtc'> = {
  key: 'gtc',
  init: initialGtcFms,
  press: pressGtc,
  render: renderGtc,
  keyboard: gtcKeyboard,
  pad: {
    fn: [
      [
        ['HOME', 'MFD HOME'],
        ['PFDHOME', 'PFD HOME'],
        ['TUN', 'NAV/COM'],
        ['BACK', 'BACK'],
        ['ENT', 'ENTER'],
      ],
      [
        ['PREV', '▲'],
        ['NEXT', '▼'],
      ],
    ],
    num: [
      ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['7', '7'], ['8', '8'], ['9', '9'],
      ['DOT', '.'], ['0', '0'], ['PLUSMINUS', '-'], ['DIV', '/'], ['SP', 'SP'], ['CLR', 'BKSP'],
    ],
    help: 'Keys: letters/digits · / . - · Space · Backspace = BKSP · Enter = ENTER · F1–F6 = left buttons · Shift+F1–F6 = right buttons · PgUp/PgDn = ▲/▼ · Home = MFD HOME',
  },
  scratchBox: true,
};
