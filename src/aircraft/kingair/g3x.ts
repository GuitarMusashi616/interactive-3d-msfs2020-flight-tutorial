/**
 * The King Air's Garmin G3X Touch flight plan pages (FPL, PROC, DIRECT TO, weights and V-speed bugs,
 * radios), shown in a pane of the MFD and worked by touch: each of the pane's rows is a touch field
 * (the left / right half are the `L1`…`R6` keys), the page buttons sit under it, and text is typed on
 * the keyboard pane (or the computer's keyboard) before the field is touched. Unlike the CJ4's CDU
 * there is no MOD / EXEC: a change goes into the active flight plan at once, as on the real G3X.
 * Simplified for the trainer; the flight plan itself is the shared FMS core (src/fms/plan.ts).
 */
import { produce, type Draft } from 'immer';
import { APPROACHES, AIRWAYS, SIDS, bearingDeg, distanceNm, findAirport, findFix } from '../../sim/navdb';
import {
  activatePlan,
  approachOf,
  directIndex,
  editPlan,
  emptyPlan,
  lastFixBefore,
  planLegs,
  selectApproach,
  selectRunway,
  selectTransition,
  sidOf,
  startDirect,
} from '../../fms/plan';
import { landingSpeeds, perfOf, takeoffSpeeds, tripFuel, type PerfTables } from '../../fms/perf';
import { charOfKey, dashes, goPage, lskFromKeyboard, lskOf, screenRows, sg, take, typingKey } from '../../fms/unit';
import type { CduKey, CduLine, CduScreen, FmsContext, FmsFrontEnd, FmsState, Plan } from '../../fms/types';

export type G3xPage = 'FPL' | 'PROC' | 'DEP' | 'APR' | 'DIR' | 'VSPD' | 'RADIO';

/** The G3X's own entries (`fms.g3x`): weights and the V-speed bugs. */
export interface G3xFms {
  /** Basic operating weight (empty + crew), lb. */
  bow: number;
  pax: number;
  paxWt: number;
  cargo: number;
  /** Takeoff (VR, V2) and landing (VREF, VAPP) bugs shown on the PFD airspeed tape. */
  toSent: boolean;
  appSent: boolean;
  /** Approach picked on the APR page, whose transitions are listed. */
  aprSel: string | null;
}

export const initialG3x = (): G3xFms => ({ bow: 10100, pax: 0, paxWt: 170, cargo: 0, toSent: false, appSent: false, aprSel: null });

export const g3xOf = <T extends { g3x?: unknown }>(f: T) => f.g3x as NonNullable<T['g3x']>;

/** Weights (lb) from the weight entries and the fuel on board. */
export function g3xWeights(f: FmsState, fuelLb: number, perf: PerfTables) {
  const w = g3xOf(f);
  const zfw = w.bow + w.pax * w.paxWt + w.cargo;
  const gwt = zfw + fuelLb;
  return { zfw, gwt, lw: gwt - Math.round(tripFuel(perf, f.act)) };
}

type D = Draft<FmsState>;

const fail = (f: D, msg = 'INVALID ENTRY') => void (f.msg = msg);

/** Route rows per FPL page (rows 3–5). */
const ROUTE_ROWS = 3;

function pageCount(f: FmsState): number {
  if (f.page === 'FPL') return Math.max(1, Math.ceil((f.act.route.length + 1) / ROUTE_ROWS));
  if (f.page === 'DIR') return Math.max(1, Math.ceil((planLegs(f.act).length - f.activeLeg) / 5));
  return 1;
}

/** A change goes straight into the active plan, still flying to the same waypoint. */
function edit(f: D, change: (p: Draft<Plan>) => void) {
  change(editPlan(f));
  activatePlan(f);
}

function parseAlt(s: string): number | null {
  const m = /^(FL)?(\d{2,5})$/.exec(s);
  if (!m) return null;
  let ft = Number(m[2]);
  if (m[1] || ft < 1000) ft *= 100;
  return ft > 35000 ? null : ft;
}

function fplLsk(f: D, side: 'L' | 'R', n: number) {
  const s = f.scratch;
  const plan = f.act as Plan;
  if (n === 1 && side === 'L') {
    if (!s) return fail(f, 'ENTER AN AIRPORT');
    if (!findAirport(s)) return fail(f, 'NOT IN DATABASE');
    take(f);
    return edit(f, (p) => {
      if (p.origin !== s) Object.assign(p, { ...emptyPlan(), dest: p.dest, origin: s });
    });
  }
  if (n === 1 && side === 'R') {
    if (!plan.origin) return fail(f, 'NO ORIGIN');
    if (!findAirport(s)) return fail(f, s ? 'NOT IN DATABASE' : 'ENTER AN AIRPORT');
    take(f);
    return edit(f, (p) => {
      if (p.dest !== s) Object.assign(p, { dest: s, approach: null, appTrans: null });
    });
  }
  if (n === 2) {
    if (side === 'R' || !s) return plan.origin ? goPage(f, 'DEP') : fail(f, 'NO ORIGIN');
    const rw = s.replace(/^RW/, '');
    const ap = plan.origin ? findAirport(plan.origin) : undefined;
    if (!ap?.runways.some((r) => r.id === rw)) return fail(f, 'NOT IN DATABASE');
    take(f);
    return edit(f, (p) => selectRunway(p, ap, rw));
  }
  if (n === 6) {
    if (side === 'R') return plan.dest ? goPage(f, 'APR') : fail(f, 'NO DESTINATION');
    if (!s) return;
    const ft = parseAlt(s);
    if (ft == null) return fail(f);
    take(f);
    f.crzAlt = ft;
    return;
  }
  // Rows 3–5: the route (VIA on the left, TO on the right).
  const ri = (f.pageNum - 1) * ROUTE_ROWS + (n - 3);
  if (ri > plan.route.length || !s) return;
  if (!plan.origin) return fail(f, 'NO ORIGIN');
  if (s === 'DELETE' || s === 'DEL') {
    if (ri >= plan.route.length) return fail(f, 'INVALID DELETE');
    take(f);
    return edit(f, (p) => void p.route.splice(ri, 1));
  }
  if (side === 'L') {
    const aw = AIRWAYS[s];
    if (!aw) return fail(f, 'NOT IN DATABASE');
    const prev = lastFixBefore(plan, ri);
    if (!prev || !aw.includes(prev)) return fail(f, `${prev ?? 'ENTRY'} NOT ON ${s}`);
    take(f);
    return edit(f, (p) => {
      if (ri === p.route.length) p.route.push({ via: s, to: '' });
      else p.route[ri] = { via: s, to: '' };
    });
  }
  if (!findFix(s)) return fail(f, 'NOT IN DATABASE');
  const entry = plan.route[ri];
  if (entry && entry.via !== 'DIRECT') {
    const aw = AIRWAYS[entry.via] ?? [];
    const prev = lastFixBefore(plan, ri);
    if (!aw.includes(s) || (prev && aw.indexOf(s) <= aw.indexOf(prev))) return fail(f, `${s} NOT ON ${entry.via}`);
    take(f);
    return edit(f, (p) => void (p.route[ri].to = s));
  }
  take(f);
  edit(f, (p) => {
    if (ri === p.route.length) p.route.push({ via: 'DIRECT', to: s });
    else p.route[ri] = { via: 'DIRECT', to: s };
  });
}

function directTo(f: D, ident: string) {
  const i = directIndex(f as FmsState, ident);
  if (i < 0) return fail(f, findFix(ident) ? 'NOT IN FLIGHT PLAN' : 'NOT IN DATABASE');
  take(f);
  f.pendingDirect = i;
}

function activateDirect(f: D, ctx: FmsContext) {
  if (f.pendingDirect == null) return fail(f, 'SELECT A WAYPOINT');
  startDirect(f, ctx);
  goPage(f, 'FPL');
}

function handleLsk(f: D, side: 'L' | 'R', n: number, ctx: FmsContext) {
  const s = f.scratch;
  const g = g3xOf(f);
  const plan = f.act as Plan;
  switch (f.page as G3xPage) {
    case 'FPL':
      return fplLsk(f, side, n);
    case 'PROC':
      if (n === 1) return plan.origin ? goPage(f, 'DEP') : fail(f, 'NO ORIGIN');
      if (n === 2) {
        if (!plan.dest) return fail(f, 'NO DESTINATION');
        g.aprSel = plan.approach;
        return goPage(f, 'APR');
      }
      return;
    case 'DEP': {
      const ap = plan.origin ? findAirport(plan.origin) : undefined;
      if (!ap) return;
      if (n === 6) return goPage(f, side === 'L' ? 'PROC' : 'FPL');
      if (side === 'R') {
        const rw = ap.runways[n - 1];
        if (rw) edit(f, (p) => selectRunway(p, ap, rw.id));
        return;
      }
      const sid = (SIDS[ap.ident] ?? [])[n - 1];
      if (!sid) return;
      if (plan.depRwy && !sid.runways.includes(plan.depRwy)) return fail(f, `NOT FOR RW${plan.depRwy}`);
      return edit(f, (p) => void (p.sid = sid.name));
    }
    case 'APR': {
      const ap = plan.dest ? findAirport(plan.dest) : undefined;
      if (!ap) return;
      if (n === 6) return goPage(f, side === 'L' ? 'PROC' : 'FPL');
      const apps = APPROACHES[ap.ident] ?? [];
      if (side === 'L') {
        const a = apps[n - 1];
        if (!a) return;
        g.aprSel = a.name;
        return edit(f, (p) => selectApproach(p, a));
      }
      const a = apps.find((x) => x.name === (g.aprSel ?? plan.approach));
      const tr = a?.transitions[n - 1];
      if (a && tr) edit(f, (p) => selectTransition(p, a, tr.name));
      return;
    }
    case 'DIR': {
      if (n === 6) return side === 'R' ? activateDirect(f, ctx) : goPage(f, 'FPL');
      if (s) return directTo(f, s);
      const idx = f.activeLeg + (f.pageNum - 1) * 5 + (n - 1);
      if (planLegs(plan)[idx]) f.pendingDirect = idx;
      return;
    }
    case 'VSPD': {
      if (side === 'L' && n === 2) {
        if (!/^\d{1,2}$/.test(s)) return fail(f);
        g.pax = Number(take(f));
        return;
      }
      if (side === 'L' && n === 3) {
        if (!/^\d{1,4}$/.test(s)) return fail(f);
        g.cargo = Number(take(f));
        return;
      }
      if (side === 'R' && n === 5) return void (g.toSent = !g.toSent);
      if (side === 'R' && n === 6) return void (g.appSent = !g.appSent);
      return;
    }
    case 'RADIO': {
      if (side === 'L' && n === 2) {
        if (!/^1(0[89]|1[0-7])\.\d{1,2}$/.test(s)) return fail(f, 'INVALID FREQUENCY');
        const [a, b] = take(f).split('.');
        f.nav1 = `${a}.${b.padEnd(2, '0')}`;
        return;
      }
      if (side === 'L' && n === 1) {
        if (!/^1(1[89]|[2-3]\d)\.\d{1,3}$/.test(s)) return fail(f, 'INVALID FREQUENCY');
        const [a, b] = take(f).split('.');
        f.com1 = `${a}.${b.padEnd(3, '0')}`;
        return;
      }
      return;
    }
  }
}

export function pressG3x(state: FmsState, key: CduKey, ctx: FmsContext): FmsState {
  if (!ctx.powered) return state;
  return produce(state, (f) => {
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
    switch (key) {
      case 'CLR':
        if (f.msg) f.msg = null;
        else f.scratch = f.scratch.slice(0, -1);
        return;
      case 'FPLN':
        return goPage(f, 'FPL');
      case 'PROC':
        return goPage(f, 'PROC');
      case 'PERF':
        return goPage(f, 'VSPD');
      case 'TUN':
        return goPage(f, 'RADIO');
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
        // The ACTIVATE button of the DIRECT TO page.
        if (f.page === 'DIR') return activateDirect(f, ctx);
        return;
      default:
        f.msg = 'NOT SIMULATED';
    }
  });
}

/** Computer keyboard → G3X key: Enter activates a DIRECT TO, Page Down / Up page through lists. */
export function g3xKeyboard(e: KeyboardEvent): CduKey | null {
  if (e.key === 'Enter') return 'EXEC';
  if (e.key === 'PageDown') return 'NEXT';
  if (e.key === 'PageUp') return 'PREV';
  return typingKey(e) ?? lskFromKeyboard(e);
}

// ───────────────────────────── rendering ─────────────────────────────

const fl = (ft: number) => (ft >= 18000 ? `FL${ft / 100}` : `${ft} FT`);

export function renderG3x(f: FmsState, ctx: FmsContext): CduScreen {
  const { rows, set } = screenRows();
  const g = g3xOf(f);
  const plan = f.act;
  const total = pageCount(f);
  const tag = [sg(`${f.pageNum}/${total}`, 'w', true)];
  let title: CduLine = {};
  const lbl = (t: string) => [sg(t, 'w', true)];

  switch (f.page as G3xPage) {
    case 'FPL': {
      title = { left: [sg('ACTIVE FLIGHT PLAN', 'c')], right: tag };
      set(1, 'left', lbl('ORIGIN'), [sg(plan.origin ?? '_____', plan.origin ? 'w' : 'c')]);
      set(1, 'right', lbl('DESTINATION'), [sg(plan.dest ?? '_____', plan.dest ? 'w' : 'c')]);
      const sid = sidOf(plan);
      set(2, 'left', lbl('DEP RWY'), [sg(plan.depRwy ? `RW${plan.depRwy}` : '----', plan.depRwy ? 'w' : 'd')]);
      set(2, 'right', lbl('DEPARTURE'), [sg(sid ? `${sid.name} >` : 'SELECT >', sid ? 'g' : 'c')]);
      for (let k = 0; k < ROUTE_ROWS; k++) {
        const ri = (f.pageNum - 1) * ROUTE_ROWS + k;
        const e = plan.route[ri];
        if (e) {
          set(3 + k, 'left', k === 0 ? lbl('VIA') : null, [sg(e.via, e.via === 'DIRECT' ? 'w' : 'c')]);
          set(3 + k, 'right', k === 0 ? lbl('TO') : null, [sg(e.to || dashes(5), e.to ? 'w' : 'a')]);
        } else if (ri === plan.route.length && plan.origin) {
          set(3 + k, 'left', k === 0 ? lbl('VIA') : null, [sg('+ AIRWAY', 'c')]);
          set(3 + k, 'right', k === 0 ? lbl('TO') : null, [sg('+ WAYPOINT', 'c')]);
        }
      }
      const app = approachOf(plan);
      set(6, 'left', lbl('CRUISE ALT'), [sg(f.crzAlt ? fl(f.crzAlt) : '-----', f.crzAlt ? 'w' : 'd')]);
      set(6, 'right', lbl('APPROACH'), [sg(app ? `${app.name} >` : 'SELECT >', app ? 'g' : 'c')]);
      break;
    }
    case 'PROC': {
      title = { left: [sg('PROCEDURES', 'c')] };
      const sid = sidOf(plan);
      const app = approachOf(plan);
      set(1, 'left', lbl(plan.origin ?? '----'), [sg('SELECT DEPARTURE', plan.origin ? 'w' : 'd')]);
      set(1, 'right', lbl('LOADED'), [sg(sid ? `${sid.name} RW${plan.depRwy ?? ''}` : 'NONE', sid ? 'g' : 'd')]);
      set(2, 'left', lbl(plan.dest ?? '----'), [sg('SELECT APPROACH', plan.dest ? 'w' : 'd')]);
      set(2, 'right', lbl('LOADED'), [sg(app ? `${app.name}` : 'NONE', app ? 'g' : 'd')]);
      set(3, 'left', lbl('ARRIVAL'), [sg('NONE IN DATABASE', 'd')]);
      break;
    }
    case 'DEP': {
      const ap = plan.origin ? findAirport(plan.origin) : undefined;
      title = { left: [sg(`${plan.origin ?? ''} DEPARTURE`, 'c')] };
      if (ap) {
        ap.runways.slice(0, 5).forEach((r, i) => {
          const on = plan.depRwy === r.id;
          set(i + 1, 'right', i === 0 ? lbl('RUNWAY') : null, [sg(`RW${r.id}`, on ? 'g' : 'w')]);
        });
        const sids = SIDS[ap.ident] ?? [];
        sids.slice(0, 5).forEach((x, i) => {
          const on = plan.sid === x.name;
          const ok = !plan.depRwy || x.runways.includes(plan.depRwy);
          set(i + 1, 'left', i === 0 ? lbl('DEPARTURE') : null, [sg(x.name, on ? 'g' : ok ? 'w' : 'd')]);
        });
        if (!sids.length) set(1, 'left', lbl('DEPARTURE'), [sg('NONE', 'd')]);
      }
      set(6, 'left', null, [sg('< PROC', 'w')]);
      set(6, 'right', null, [sg('FPL >', 'w')]);
      break;
    }
    case 'APR': {
      const ap = plan.dest ? findAirport(plan.dest) : undefined;
      title = { left: [sg(`${plan.dest ?? ''} APPROACH`, 'c')] };
      if (ap) {
        const apps = APPROACHES[ap.ident] ?? [];
        apps.slice(0, 5).forEach((a, i) => {
          const on = plan.approach === a.name;
          set(i + 1, 'left', i === 0 ? lbl('APPROACH') : null, [sg(a.name, on ? 'g' : 'w')]);
        });
        const a = apps.find((x) => x.name === (g.aprSel ?? plan.approach));
        a?.transitions.slice(0, 5).forEach((t, i) => {
          const on = plan.approach === a.name && plan.appTrans === t.name;
          set(i + 1, 'right', i === 0 ? lbl('TRANSITION') : null, [sg(t.name, on ? 'g' : 'w')]);
        });
      }
      set(6, 'left', null, [sg('< PROC', 'w')]);
      set(6, 'right', null, [sg('FPL >', 'w')]);
      break;
    }
    case 'DIR': {
      title = { left: [sg('DIRECT TO', 'c')], right: tag };
      const legs = planLegs(plan);
      for (let k = 0; k < 5; k++) {
        const i = f.activeLeg + (f.pageNum - 1) * 5 + k;
        const leg = legs[i];
        if (!leg) continue;
        const on = f.pendingDirect === i;
        const d = Math.round(distanceNm(ctx, leg));
        const brg = String(Math.round(bearingDeg(ctx, leg)) % 360 || 360).padStart(3, '0');
        set(k + 1, 'left', k === 0 ? lbl('FLIGHT PLAN WAYPOINT') : null, [sg(leg.ident, on ? 'g' : i === f.activeLeg ? 'm' : 'w')]);
        set(k + 1, 'right', null, [sg(`${brg}°  ${d} NM`, on ? 'g' : 'w', true)]);
      }
      set(6, 'left', null, [sg('< CANCEL', 'w')]);
      set(6, 'right', null, [sg('ACTIVATE', f.pendingDirect != null ? 'g' : 'd')]);
      break;
    }
    case 'VSPD': {
      const perf = perfOf(ctx.aircraft);
      const w = g3xWeights(f, ctx.fuelLb, perf);
      const to = takeoffSpeeds(perf, w.gwt);
      const ldg = landingSpeeds(perf, w.lw);
      title = { left: [sg('WEIGHT & V-SPEEDS', 'c')] };
      set(1, 'left', lbl('BASIC OPERATING WT'), [sg(`${g.bow} LB`)]);
      set(2, 'left', lbl('PASSENGERS'), [sg(`${g.pax} x ${g.paxWt} LB`)]);
      set(3, 'left', lbl('CARGO'), [sg(`${g.cargo} LB`)]);
      set(4, 'left', lbl('FUEL ON BOARD'), [sg(`${Math.round(ctx.fuelLb)} LB`, 'g')]);
      set(5, 'left', lbl('TAKEOFF WEIGHT'), [sg(`${Math.round(w.gwt)} LB`)]);
      set(6, 'left', lbl('LANDING WEIGHT'), [sg(`${Math.round(w.lw)} LB`)]);
      set(1, 'right', lbl('VR'), [sg(`${to.vr} KT`, 'c')]);
      set(2, 'right', lbl('V2'), [sg(`${to.v2} KT`, 'c')]);
      set(3, 'right', lbl('VREF'), [sg(`${ldg.vls} KT`, 'c')]);
      set(4, 'right', lbl('VAPP'), [sg(`${ldg.vapp} KT`, 'c')]);
      set(5, 'right', lbl('TAKEOFF BUGS'), [sg(g.toSent ? 'ON' : 'OFF', g.toSent ? 'g' : 'w')]);
      set(6, 'right', lbl('LANDING BUGS'), [sg(g.appSent ? 'ON' : 'OFF', g.appSent ? 'g' : 'w')]);
      break;
    }
    case 'RADIO':
      title = { left: [sg('RADIOS', 'c')] };
      set(1, 'left', lbl('COM1 ACTIVE'), [sg(f.com1, 'g')]);
      set(2, 'left', lbl('NAV1 ACTIVE'), [sg(f.nav1, 'g')]);
      set(1, 'right', lbl('COM1 STBY'), [sg('121.500', 'c')]);
      set(2, 'right', lbl('NAV1 STBY'), [sg('110.00', 'c')]);
      break;
  }
  const scratch = f.msg ? [sg(f.msg, 'y')] : [sg(f.scratch ? `${f.scratch}_` : '', 'c')];
  return { title, rows, scratch, exec: f.page === 'DIR' && f.pendingDirect != null };
}

/** The King Air's FMS front end (G3X Touch). */
export const G3X: FmsFrontEnd<'g3x'> = {
  key: 'g3x',
  init: initialG3x,
  press: pressG3x,
  render: renderG3x,
  keyboard: g3xKeyboard,
  pad: {
    fn: [
      [
        ['FPLN', 'FPL'],
        ['PROC', 'PROC'],
        ['DIR', 'D→'],
        ['PERF', 'V-SPD'],
        ['TUN', 'RADIO'],
      ],
      [
        ['PREV', '◀'],
        ['NEXT', '▶'],
        ['EXEC', 'ACTIVATE'],
        ['CLR', 'BKSP'],
      ],
    ],
    num: [
      ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['7', '7'], ['8', '8'], ['9', '9'],
      ['DOT', '.'], ['0', '0'], ['DIV', '/'], ['SP', 'SP'], ['CLR', 'BKSP'],
    ],
    help: 'Type on your keyboard, then touch the field (F1–F6 = left fields 1–6, Shift+F1–F6 = right) · Backspace = BKSP · Enter = ACTIVATE · PgUp/PgDn = pages',
  },
  scratchBox: true,
};
