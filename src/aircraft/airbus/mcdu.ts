/**
 * Airbus MCDU (FMGC pages): the FMS front end of the A320 and the A380 (whose MFD shows the same pages,
 * see a380/mfd.ts). Modelled loosely on the Airbus / iniBuilds A320neo V2 MCDU and deliberately
 * simplified: INIT A / INIT B, F-PLN with lateral revisions (DEPARTURE, ARRIVAL, AIRWAYS), a temporary
 * flight plan with ERASE / INSERT*, PERF pages per flight phase, RAD NAV, PROG and DIR TO. The flight
 * plan itself is the shared FMS core (src/fms/plan.ts); this file has the pages and the MCDU's own
 * entries (`fms.mcdu`). Pure functions: (state, key, context) → new state. EXAMPLE data only.
 */
import { produce, type Draft } from 'immer';
import { abWeights, airbusSpec, type AirbusSpec } from './spec';
import { APPROACHES, AIRWAYS, SIDS, bearingDeg, distanceNm, findAirport, findFix, formatLatLon } from '../../sim/navdb';
import {
  activatePlan,
  approachOf,
  directIndex,
  editPlan,
  emptyPlan,
  planDistance,
  planLegs,
  selectApproach,
  selectRunway,
  selectTransition,
  sidOf,
  startDirect,
  workingPlan,
} from '../../fms/plan';
import { landingSpeeds, perfOf } from '../../fms/perf';
import { boxes as box, charOfKey, goPage, lskFromKeyboard, lskOf, screenRows, sg, take, typingKey } from '../../fms/unit';
import type { AltConstraint, CduKey, CduLine, CduScreen, Color, FmsContext, FmsFrontEnd, FmsState, Leg, Plan } from '../../fms/types';

export type McduPage =
  | 'MENU'
  | 'INIT'
  | 'INITB'
  | 'AFPLN'
  | 'LATREV'
  | 'DEPARTURE'
  | 'ARRIVALA'
  | 'AIRWAYS'
  | 'PERFTO'
  | 'PERFCLB'
  | 'PERFCRZ'
  | 'PERFDES'
  | 'PERFAPPR'
  | 'RADNAV'
  | 'APROG'
  | 'ADIR'
  | 'DATA'
  | 'AIRPORTPG'
  | 'FUELPRED'
  | 'SECFPLN';

/** The MCDU's own entries (`fms.mcdu`): INIT / PERF data (weights in tonnes, speeds in kt) and page state. */
export interface McduFms {
  irsAccepted?: boolean;
  com2?: string;
  squawk?: string;
  mfdMenu?: number;
  mfdEdit?: { key: CduKey; text: string };
  alternate?: string;
  passengers?: number;
  taxiFuel?: number;
  takeoffCg?: number;
  takeoffShift?: number;
  thrustReduction?: number;
  acceleration?: number;
  engineOutAccel?: number;
  transitionAlt?: number;
  fltNbr: string | null;
  ci: number | null;
  crzTemp: number | null;
  zfw: number | null;
  zfwcg: number | null;
  block: number | null;
  v1: number | null;
  vr: number | null;
  v2: number | null;
  flex: number | null;
  toConf: number | null;
  ths: string | null;
  apprQnh: string | null;
  apprTemp: number | null;
  apprWind: string | null;
  dh: number | null;
  /** 3 = CONF 3, 4 = FULL. */
  ldgConf: number;
  /** Waypoint ident of the open lateral revision, and its row kind. */
  latRev: string | null;
  latRevKind: 'origin' | 'wpt' | 'dest' | null;
  /** DEPARTURE / ARRIVAL page list: what is listed. */
  depTab: 'RWY' | 'SID' | 'TRANS';
  arrTab: 'APPR' | 'VIA' | 'STAR';
  /** Approach selected on the ARRIVAL page, waiting for a transition. */
  arrSelApproach: string | null;
  /** AIRWAYS page entry being built. */
  awyVia: string | null;
  /** F-PLN page scroll (rows). */
  scroll: number;
  /** Flight phase, for the PERF key and managed speeds. */
  phase: 'PREFLIGHT' | 'TAKEOFF' | 'CLIMB' | 'CRUISE' | 'DESCENT' | 'APPROACH' | 'DONE';
  /** LS frequency entered manually on RAD NAV (else autotuned from the approach). */
  lsManual: boolean;
}

export const initialMcduFms = (): McduFms => ({
  fltNbr: null,
  ci: null,
  crzTemp: null,
  zfw: null,
  zfwcg: null,
  block: null,
  v1: null,
  vr: null,
  v2: null,
  flex: null,
  toConf: null,
  ths: null,
  apprQnh: null,
  apprTemp: null,
  apprWind: null,
  dh: null,
  ldgConf: 4,
  latRev: null,
  latRevKind: null,
  depTab: 'RWY',
  arrTab: 'APPR',
  arrSelApproach: null,
  awyVia: null,
  scroll: 0,
  phase: 'PREFLIGHT',
  lsManual: false,
});

/** The MCDU section of an FMS state (or draft) of an Airbus. */
export const mcduOf = <T extends { mcdu?: unknown }>(f: T) => f.mcdu as NonNullable<T['mcdu']>;

type D = Draft<FmsState>;
const LB = 0.45359237;

// ───────────────────────────── helpers ─────────────────────────────

const fail = (f: D, msg = 'FORMAT ERROR') => void (f.msg = msg);
const go = (f: D, page: McduPage, num = 1) => goPage(f, page, num);

function parseFl(s: string, spec: AirbusSpec): number | null {
  const m = /^(FL)?(\d{2,3})$/.exec(s);
  if (!m) return null;
  const ft = Number(m[2]) * 100;
  return ft >= 1000 && ft <= spec.maxFl * 100 ? ft : null;
}

export interface FplnRowA {
  kind: 'origin' | 'wpt' | 'disc' | 'dest' | 'end';
  leg?: Leg;
  ident: string;
  legIndex?: number;
}

/** F-PLN rows: legs, with a discontinuity where the en-route part does not join the arrival. */
export function abFplnRows(plan: Plan): FplnRowA[] {
  const legs = planLegs(plan);
  if (!legs.length) return [];
  const rows: FplnRowA[] = [];
  const app = approachOf(plan);
  const tr = app?.transitions.find((t) => t.name === plan.appTrans);
  const arrivalStart = tr?.legs[0]?.ident ?? app?.legs[0]?.ident ?? plan.dest;
  const enrouteLast = (() => {
    const lastRoute = [...plan.route].reverse().find((r) => r.to);
    if (lastRoute) return lastRoute.to;
    const sid = sidOf(plan);
    if (sid) return sid.legs[sid.legs.length - 1].ident;
    return legs[0].ident;
  })();
  legs.forEach((l, i) => {
    const kind: FplnRowA['kind'] = i === 0 ? 'origin' : i === legs.length - 1 && (l.src === 'dest' || l.src === 'app') ? 'dest' : 'wpt';
    rows.push({ kind, leg: l, ident: l.ident, legIndex: i });
    const joins = arrivalStart === enrouteLast || (tr && tr.legs.length === 0 && !app) || false;
    if (l.ident === enrouteLast && !joins && i < legs.length - 1 && (app ? l.src !== 'app' : true)) {
      if (!app || tr?.legs[0]?.ident !== enrouteLast) rows.push({ kind: 'disc', ident: '' });
    }
  });
  rows.push({ kind: 'end', ident: '' });
  return rows;
}

// ───────────────────────────── LSK handling ─────────────────────────────

function lsk(f: D, side: 'L' | 'R', n: number, ctx: FmsContext) {
  const s = f.scratch;
  const clr = s === 'CLR';
  const plan = workingPlan(f as FmsState);
  const ab = mcduOf(f);
  const spec = airbusSpec(ctx.aircraft);
  switch (f.page) {
    case 'MENU':
      if (side === 'L' && n === 1) return go(f, 'INIT');
      return fail(f, 'NOT ALLOWED');
    case 'INIT': {
      if (side === 'R' && n === 1) {
        const m = /^([A-Z]{4})\/([A-Z]{4})$/.exec(s);
        if (!m) return fail(f);
        if (!findAirport(m[1]) || !findAirport(m[2])) return fail(f, 'NOT IN DATABASE');
        take(f);
        // On the Airbus, FROM/TO builds the active flight plan at once.
        f.act = { ...emptyPlan(), origin: m[1], dest: m[2] };
        f.mod = null;
        f.activeLeg = 0;
        f.direct = null;
        return;
      }
      if (side === 'L' && n === 3) {
        if (!/^[A-Z0-9]{1,8}$/.test(s)) return fail(f);
        ab.fltNbr = take(f);
        return;
      }
      if (side === 'L' && n === 5) {
        if (!/^\d{1,3}$/.test(s)) return fail(f);
        ab.ci = Number(take(f));
        return;
      }
      if (side === 'L' && n === 6) {
        const [fl, temp] = s.split('/');
        const ft = parseFl(fl, spec);
        if (!ft) return fail(f, 'ENTRY OUT OF RANGE');
        if (temp && !/^-?\d{1,2}$/.test(temp)) return fail(f);
        take(f);
        f.crzAlt = ft;
        ab.crzTemp = temp ? Number(temp) : Math.round(15 - (ft / 1000) * 1.98);
        return;
      }
      if (side === 'R' && n === 3) return fail(f, 'NOT AVAILABLE');
      if (side === 'R' && n === 2) return fail(f, 'NOT AVAILABLE');
      return;
    }
    case 'INITB': {
      if (side === 'R' && n === 1) {
        const m = /^(\d{2,3}(?:\.\d)?)?(?:\/(\d{1,2}(?:\.\d)?))?$/.exec(s);
        if (!s || !m || (!m[1] && !m[2])) return fail(f);
        const zfw = m[1] ? Number(m[1]) : ab.zfw;
        if (zfw != null && (zfw < spec.zfwMin || zfw > spec.zfwMax)) return fail(f, 'ENTRY OUT OF RANGE');
        take(f);
        ab.zfw = zfw;
        if (m[2]) ab.zfwcg = Number(m[2]);
        else if (ab.zfwcg == null) ab.zfwcg = 25;
        return;
      }
      if (side === 'R' && n === 2) {
        if (!/^\d{1,3}(\.\d)?$/.test(s)) return fail(f);
        const v = Number(s);
        if (v < 1 || v > spec.blockMax) return fail(f, 'ENTRY OUT OF RANGE');
        take(f);
        ab.block = v;
        return;
      }
      return;
    }
    case 'AFPLN':
      return fplnLsk(f, side, n, ctx);
    case 'LATREV': {
      if (n === 6 && side === 'L') return go(f, 'AFPLN');
      if (ab.latRevKind === 'origin' && side === 'L' && n === 1) {
        ab.depTab = plan.depRwy ? 'SID' : 'RWY';
        return go(f, 'DEPARTURE');
      }
      if (ab.latRevKind === 'dest' && side === 'R' && n === 1) {
        ab.arrTab = 'APPR';
        ab.arrSelApproach = plan.approach;
        return go(f, 'ARRIVALA');
      }
      if (ab.latRevKind !== 'dest' && side === 'R' && n === 5) {
        ab.awyVia = null;
        return go(f, 'AIRWAYS');
      }
      if (ab.latRevKind !== 'dest' && side === 'R' && n === 3) {
        // NEXT WPT: insert a fix after the revised waypoint, as a DIRECT leg.
        if (!findFix(s)) return fail(f, 'NOT IN DATABASE');
        const p = editPlan(f);
        const at = p.route.findIndex((r) => r.to === ab.latRev);
        p.route.splice(at + 1, 0, { via: 'DIRECT', to: take(f) });
        return go(f, 'AFPLN');
      }
      return fail(f, 'NOT ALLOWED');
    }
    case 'DEPARTURE': {
      const ap = plan.origin ? findAirport(plan.origin) : undefined;
      if (!ap) return;
      if (n === 6) {
        if (side === 'L') {
          if (f.mod) f.mod = null;
          return go(f, 'AFPLN');
        }
        if (f.mod) return insertTmpy(f, ctx);
        return;
      }
      if (side !== 'L' || n < 2) return;
      const i = n - 2 + ab.scroll;
      if (ab.depTab === 'RWY') {
        const rw = ap.runways[i];
        if (!rw) return;
        selectRunway(editPlan(f), ap, rw.id);
        ab.depTab = 'SID';
        ab.scroll = 0;
        return;
      }
      if (ab.depTab === 'SID') {
        const list = SIDS[ap.ident] ?? [];
        if (i === list.length) {
          editPlan(f).sid = null; // NO SID
          ab.depTab = 'TRANS';
          return;
        }
        const sid = list[i];
        if (!sid) return;
        editPlan(f).sid = sid.name;
        ab.depTab = 'TRANS';
        return;
      }
      return; // TRANS: only "NO TRANS"
    }
    case 'ARRIVALA': {
      const ap = plan.dest ? findAirport(plan.dest) : undefined;
      if (!ap) return;
      const apps = APPROACHES[ap.ident] ?? [];
      if (n === 6) {
        if (side === 'L') {
          if (f.mod) f.mod = null;
          return go(f, 'AFPLN');
        }
        if (f.mod) return insertTmpy(f, ctx);
        return;
      }
      if (side !== 'L' || n < 2) return;
      const i = n - 2;
      if (ab.arrTab === 'APPR') {
        const a = apps[i];
        if (!a) return;
        selectApproach(editPlan(f), a);
        ab.arrSelApproach = a.name;
        ab.arrTab = 'VIA';
        return;
      }
      if (ab.arrTab === 'VIA') {
        const a = apps.find((x) => x.name === (ab.arrSelApproach ?? plan.approach));
        const tr = a?.transitions[i];
        if (!a || !tr) return;
        selectTransition(editPlan(f), a, tr.name);
        ab.arrTab = 'STAR';
        return;
      }
      return; // STAR: only "NO STAR"
    }
    case 'AIRWAYS': {
      if (n === 6) {
        if (side === 'L') {
          f.mod = null;
          return go(f, 'AFPLN');
        }
        if (f.mod) return insertTmpy(f, ctx);
        return;
      }
      if (n !== 1) return;
      const from = ab.latRev;
      if (side === 'L') {
        const aw = AIRWAYS[s];
        if (!aw) return fail(f, 'NOT IN DATABASE');
        if (!from || !aw.includes(from)) return fail(f, 'NOT ALLOWED');
        ab.awyVia = take(f);
        return;
      }
      if (!ab.awyVia) return fail(f, 'NOT ALLOWED');
      const aw = AIRWAYS[ab.awyVia] ?? [];
      if (!aw.includes(s) || aw.indexOf(s) <= aw.indexOf(from ?? '')) return fail(f, 'NOT ALLOWED');
      const p = editPlan(f);
      const at = p.route.findIndex((r) => r.to === from);
      p.route.splice(at + 1, 0, { via: ab.awyVia, to: take(f) });
      return;
    }
    case 'PERFTO': {
      if (n === 6 && side === 'R') return go(f, 'PERFCLB');
      const spd = (put: (v: number) => void) => {
        if (clr) {
          take(f);
          put(NaN);
          return;
        }
        if (!/^\d{2,3}$/.test(s)) return fail(f);
        const v = Number(s);
        if (v < 90 || v > 350) return fail(f, 'ENTRY OUT OF RANGE');
        take(f);
        put(v);
      };
      if (side === 'L' && n === 1) return spd((v) => (ab.v1 = Number.isNaN(v) ? null : v));
      if (side === 'L' && n === 2) return spd((v) => (ab.vr = Number.isNaN(v) ? null : v));
      if (side === 'L' && n === 3) return spd((v) => (ab.v2 = Number.isNaN(v) ? null : v));
      if (side === 'R' && n === 3) {
        const m = /^([123])?(?:\/((?:UP|DN)\d(?:\.\d)?))?$/.exec(s);
        if (!s || !m || (!m[1] && !m[2])) return fail(f);
        take(f);
        if (m[1]) ab.toConf = Number(m[1]);
        ab.ths = m[2] ?? ab.ths ?? 'UP0.0';
        return;
      }
      if (side === 'R' && n === 4) {
        if (!/^\d{1,2}$/.test(s)) return fail(f);
        const v = Number(s);
        if (v > spec.flexMax) return fail(f, 'ENTRY OUT OF RANGE');
        take(f);
        ab.flex = v;
        return;
      }
      return;
    }
    case 'PERFCLB':
      if (n === 6 && side === 'R') return go(f, 'PERFCRZ');
      if (n === 6 && side === 'L') return go(f, 'PERFTO');
      return;
    case 'PERFCRZ':
      if (n === 6 && side === 'R') return go(f, 'PERFDES');
      if (n === 6 && side === 'L') return go(f, 'PERFCLB');
      return;
    case 'PERFDES':
      if (n === 6 && side === 'R') return go(f, 'PERFAPPR');
      if (n === 6 && side === 'L') return go(f, 'PERFCRZ');
      return;
    case 'PERFAPPR': {
      if (n === 6 && side === 'L') return go(f, 'PERFDES');
      if (side === 'L' && n === 1) {
        const m = /^(9\d\d|10\d\d)$|^(2\d|3[01])\.?(\d\d)$/.exec(s);
        if (!m) return fail(f);
        take(f);
        ab.apprQnh = m[1] ?? `${m[2]}.${m[3]}`;
        return;
      }
      if (side === 'L' && n === 2) {
        if (!/^-?\d{1,2}$/.test(s)) return fail(f);
        ab.apprTemp = Number(take(f));
        return;
      }
      if (side === 'L' && n === 3) {
        const m = /^(\d{3})\/(\d{1,3})$/.exec(s);
        if (!m) return fail(f);
        take(f);
        ab.apprWind = `${m[1]}/${m[2].padStart(2, '0')}`;
        return;
      }
      if (side === 'R' && n === 3) {
        if (!/^\d{1,4}$/.test(s)) return fail(f);
        ab.dh = Number(take(f));
        return;
      }
      if (side === 'R' && n === 4) return void (ab.ldgConf = 3);
      if (side === 'R' && n === 5) return void (ab.ldgConf = 4);
      return;
    }
    case 'RADNAV': {
      if (side === 'L' && n === 3) {
        if (clr) {
          take(f);
          ab.lsManual = false;
          return;
        }
        if (!/^1(0[89]|1[01])\.\d{1,2}$/.test(s)) return fail(f);
        const [a, b] = take(f).split('.');
        f.nav1 = `${a}.${b.padEnd(2, '0')}`;
        ab.lsManual = true;
        return;
      }
      return fail(f, 'NOT ALLOWED');
    }
    case 'ADIR': {
      const legs = planLegs(f.act);
      if (n === 6 && side === 'R' && f.pendingDirect != null) return insertTmpy(f, ctx);
      if (n === 6 && side === 'L') {
        f.pendingDirect = null;
        return go(f, 'AFPLN');
      }
      if (side === 'L' && n === 1) {
        const i = directIndex(f as FmsState, s);
        if (i < 0) return fail(f, 'NOT IN DATABASE');
        take(f);
        f.pendingDirect = i;
        return;
      }
      if (side === 'L' && n >= 2) {
        const i = f.activeLeg + (n - 2);
        if (!legs[i]) return;
        f.pendingDirect = i;
      }
      return;
    }
    default:
      return fail(f, 'NOT ALLOWED');
  }
}

function insertTmpy(f: D, ctx: FmsContext) {
  if (f.pendingDirect != null) startDirect(f, ctx);
  else activatePlan(f);
  go(f, 'AFPLN');
}

/** First F-PLN row shown: the FROM waypoint (the leg before the active one) plus the scroll. */
export function fplnStart(f: FmsState, rows: FplnRowA[]): number {
  const from = f.activeLeg > 0 ? rows.findIndex((r) => r.legIndex === f.activeLeg - 1) : 0;
  return Math.max(0, from) + mcduOf(f).scroll;
}

function fplnLsk(f: D, side: 'L' | 'R', n: number, ctx: FmsContext) {
  const plan = workingPlan(f as FmsState);
  if (n === 6) {
    if (f.mod && side === 'L') {
      f.mod = null;
      return;
    }
    if (f.mod && side === 'R') return insertTmpy(f, ctx);
    if (side === 'L' && plan.dest) {
      // The DEST line: lateral revision at the destination (arrival).
      mcduOf(f).latRev = plan.dest;
      mcduOf(f).latRevKind = 'dest';
      return go(f, 'LATREV');
    }
    return;
  }
  const rows = abFplnRows(plan);
  const row = rows[fplnStart(f as FmsState, rows) + n - 1];
  if (!row || row.kind === 'end' || row.kind === 'disc') return fail(f, 'NOT ALLOWED');
  if (side === 'R') return fail(f, 'NOT ALLOWED'); // VERT REV: not simulated
  const ab = mcduOf(f);
  ab.latRev = row.kind === 'origin' ? plan.origin : row.kind === 'dest' ? plan.dest : row.ident;
  ab.latRevKind = row.kind === 'origin' ? 'origin' : row.kind === 'dest' ? 'dest' : 'wpt';
  // The destination row of an approach is the runway: the revision is still "from the destination".
  if (row.kind === 'dest' && plan.dest) ab.latRev = plan.dest;
  go(f, 'LATREV');
}

// ───────────────────────────── keys ─────────────────────────────

export function pressMcdu(state: FmsState, key: CduKey, ctx: FmsContext): FmsState {
  if (!ctx.powered) return state;
  return produce(state, (f) => {
    const ab = mcduOf(f);
    const ch = charOfKey(key);
    if (ch !== undefined) {
      f.msg = null;
      if (f.scratch === 'CLR') f.scratch = '';
      if (key === 'PLUSMINUS' && f.scratch.endsWith('-')) f.scratch = f.scratch.slice(0, -1) + '+';
      else if (f.scratch.length < 22) f.scratch += ch;
      return;
    }
    const m = lskOf(key);
    if (m) {
      f.msg = null;
      lsk(f, m[0], m[1], ctx);
      return;
    }
    switch (key) {
      case 'CLR':
        if (f.msg) f.msg = null;
        else if (f.scratch === 'CLR') f.scratch = '';
        else if (f.scratch) f.scratch = f.scratch.slice(0, -1);
        else f.scratch = 'CLR';
        return;
      case 'MENU':
        return go(f, 'MENU');
      case 'INIT':
        return go(f, 'INIT');
      case 'FPLN':
        ab.scroll = 0;
        return go(f, 'AFPLN');
      case 'PERF': {
        const p = ab.phase;
        return go(f, p === 'CLIMB' ? 'PERFCLB' : p === 'CRUISE' ? 'PERFCRZ' : p === 'DESCENT' ? 'PERFDES' : p === 'APPROACH' ? 'PERFAPPR' : 'PERFTO');
      }
      case 'RADNAV':
        return go(f, 'RADNAV');
      case 'PROG':
        return go(f, 'APROG');
      case 'DIR':
        f.pendingDirect = null;
        return go(f, 'ADIR');
      case 'DATA':
        return go(f, 'DATA');
      case 'AIRPORT':
        return go(f, 'AIRPORTPG');
      case 'FUELPRED':
        return go(f, 'FUELPRED');
      case 'SECFPLN':
        return go(f, 'SECFPLN');
      case 'NEXT':
      case 'PREV':
        // ← / → : INIT A ↔ INIT B; on the DEPARTURE / ARRIVAL pages step through RWY → SID → TRANS.
        if (f.page === 'INIT' && key === 'NEXT') return go(f, 'INITB');
        if (f.page === 'INITB') return go(f, 'INIT');
        if (f.page === 'DEPARTURE') {
          const order = ['RWY', 'SID', 'TRANS'] as const;
          const i = order.indexOf(ab.depTab);
          ab.depTab = order[Math.max(0, Math.min(2, i + (key === 'NEXT' ? 1 : -1)))];
          ab.scroll = 0;
        }
        if (f.page === 'ARRIVALA') {
          const order = ['APPR', 'VIA', 'STAR'] as const;
          const i = order.indexOf(ab.arrTab);
          ab.arrTab = order[Math.max(0, Math.min(2, i + (key === 'NEXT' ? 1 : -1)))];
        }
        return;
      case 'UP':
      case 'DOWN': {
        if (f.page === 'AFPLN' || f.page === 'DEPARTURE') {
          const rows = f.page === 'AFPLN' ? abFplnRows(workingPlan(f as FmsState)).length : 8;
          ab.scroll = Math.max(0, Math.min(Math.max(0, rows - 2), ab.scroll + (key === 'UP' ? 1 : -1)));
        }
        return;
      }
      default:
        f.msg = 'NOT ALLOWED';
    }
  });
}

// ───────────────────────────── rendering ─────────────────────────────

const fmtAlt = (a?: AltConstraint) => (a ? (a.ft >= 10000 ? `FL${String(a.ft / 100).padStart(3, '0')}` : String(a.ft)) : '-----');

export function renderMcdu(f: FmsState, ctx: FmsContext): CduScreen {
  const { rows, set } = screenRows();
  const plan = workingPlan(f);
  const ab = mcduOf(f);
  const tmpy = !!f.mod;
  let title: CduLine = {};
  const spec = airbusSpec(ctx.aircraft);
  const perf = perfOf(ctx.aircraft);
  const w = abWeights(f, ctx.fuelLb, perf);

  switch (f.page) {
    case 'MENU':
      title = { center: [sg('MCDU MENU')] };
      set(1, 'left', null, [sg('<FMGC', 'g'), sg(' (REQ)', 'w', true)]);
      set(2, 'left', null, [sg('<ATSU', 'd')]);
      set(3, 'left', null, [sg('<AIDS', 'd')]);
      set(4, 'left', null, [sg('<CFDS', 'd')]);
      set(6, 'right', [sg('SELECT DESIRED SYSTEM', 'w', true)], null);
      break;
    case 'INIT': {
      title = { center: [sg('INIT')], right: [sg('→ ', 'w')] };
      const ft = plan.origin && plan.dest;
      set(1, 'left', [sg(' CO RTE', 'w', true)], [sg(ft ? '----------' : box(10), ft ? 'w' : 'a')]);
      set(1, 'right', [sg('FROM/TO  ', 'w', true)], [sg(ft ? `${f.act.origin}/${f.act.dest}` : `${box(4)}/${box(4)}`, ft ? 'c' : 'a')]);
      set(2, 'left', [sg('ALTN/CO RTE', 'w', true)], [sg('----/----------')]);
      set(2, 'right', [sg('INIT ', 'w', true)], [sg('REQUEST*', 'd')]);
      set(3, 'left', [sg('FLT NBR', 'w', true)], [sg(ab.fltNbr ?? box(8), ab.fltNbr ? 'c' : 'a')]);
      set(3, 'right', null, [sg('IRS INIT>', 'd')]);
      set(4, 'left', [sg('LAT', 'w', true)], [sg(formatLatLon(ctx.lat, ctx.lon).split(' ')[0], 'c')]);
      set(4, 'right', [sg('LONG', 'w', true)], [sg(formatLatLon(ctx.lat, ctx.lon).split(' ')[1], 'c')]);
      set(5, 'left', [sg('COST INDEX', 'w', true)], [sg(ab.ci != null ? String(ab.ci) : '---', ab.ci != null ? 'c' : 'a')]);
      set(5, 'right', [sg('WIND/TEMP>', 'w', true)], null);
      const crz = f.crzAlt;
      set(6, 'left', [sg('CRZ FL/TEMP', 'w', true)], [sg(crz ? `FL${String(crz / 100).padStart(3, '0')}/${ab.crzTemp ?? '---'}°` : `${box(5)}/${box(3)}°`, crz ? 'c' : 'a')]);
      set(6, 'right', [sg('TROPO', 'w', true)], [sg('36090', 'c', true)]);
      break;
    }
    case 'INITB': {
      title = { center: [sg('INIT')], left: [sg('← ', 'w')] };
      set(1, 'left', [sg('TAXI', 'w', true)], [sg('0.2', 'c', true)]);
      set(1, 'right', [sg('ZFW/ZFWCG', 'w', true)], [sg(ab.zfw != null ? `${ab.zfw.toFixed(1)}/${(ab.zfwcg ?? 25).toFixed(1)}` : `${box(4)}/${box(4)}`, ab.zfw != null ? 'c' : 'a')]);
      set(2, 'left', [sg('TRIP/TIME', 'w', true)], [sg(w.trip ? `${w.trip.toFixed(1)}/----` : '----/----', 'g')]);
      set(2, 'right', [sg('BLOCK', 'w', true)], [sg(ab.block != null ? ab.block.toFixed(1) : box(4), ab.block != null ? 'c' : 'a')]);
      set(3, 'left', [sg('RTE RSV/%', 'w', true)], [sg('---.-/5.0', 'w')]);
      set(4, 'left', [sg('ALTN/TIME', 'w', true)], [sg('---.-/----', 'w')]);
      set(4, 'right', [sg('TOW/  LW', 'w', true)], [sg(w.tow != null ? `${w.tow.toFixed(1)}/${w.lw!.toFixed(1)}` : '---.-/---.-', 'g')]);
      set(5, 'left', [sg('FINAL/TIME', 'w', true)], [sg('---.-/----', 'w')]);
      set(5, 'right', [sg('TRIP WIND', 'w', true)], [sg('HD000', 'c', true)]);
      set(6, 'left', [sg('EXTRA/TIME', 'w', true)], [sg('---.-/----', 'w')]);
      break;
    }
    case 'AFPLN': {
      const all = abFplnRows(plan);
      const legs = planLegs(plan);
      title = { left: [sg(tmpy ? 'TMPY' : '', 'y')], center: [sg(plan.origin ? ` FROM` : '', 'w')], right: [sg(f.act.origin ? '      ' : '')] };
      const first = fplnStart(f, all);
      for (let k = 0; k < 5; k++) {
        const r = all[first + k];
        if (!r) continue;
        const i = k + 1;
        if (r.kind === 'disc') {
          set(i, 'center', null, [sg('---F-PLN DISCONTINUITY--', 'w', true)]);
          continue;
        }
        if (r.kind === 'end') {
          set(i, 'center', null, [sg('------END OF F-PLN------', 'w', true)]);
          continue;
        }
        const l = r.leg!;
        const prev = legs[(r.legIndex ?? 0) - 1];
        const active = !tmpy && r.legIndex === f.activeLeg;
        const color: Color = tmpy ? 'y' : active ? 'w' : 'g';
        const ident = r.kind === 'origin' && plan.depRwy ? `${plan.origin}${plan.depRwy}` : l.ident;
        const lbl = prev ? `${l.via && l.via !== 'DIRECT' && l.src !== 'rwy' ? l.via : ''}`.slice(0, 8) : '';
        const brg = prev ? ` ${String(Math.round(bearingDeg(prev, l))).padStart(3, '0')}°  ${Math.round(distanceNm(prev, l))}` : '';
        set(i, 'left', [sg(`${lbl}${brg}`, 'w', true)], [sg(ident, color)]);
        set(i, 'right', null, [sg(`${l.spd ? String(l.spd) : '---'}/${l.alt ? (l.alt.kind === '@' ? '' : l.alt.kind === 'A' ? '+' : '-') + fmtAlt(l.alt) : '-----'}`, l.alt ? 'm' : color)]);
      }
      if (tmpy) {
        set(6, 'left', null, [sg('<ERASE', 'a')]);
        set(6, 'right', null, [sg('INSERT*', 'a')]);
      } else {
        const d = planDistance(legs);
        set(6, 'left', [sg('DEST   UTC  DIST  EFOB', 'w', true)], [sg(`${plan.dest ?? '----'}${approachOf(plan)?.runway ?? ''}`)]);
        set(6, 'right', null, [sg(`${legs.length > 1 ? Math.round(d) : '----'}  ${((ctx.fuelLb * LB) / 1000).toFixed(1)}`, 'g')]);
      }
      break;
    }
    case 'LATREV': {
      title = { center: [sg('LAT REV '), sg('FROM ', 'w', true), sg(ab.latRev ?? '', 'g')] };
      if (ab.latRevKind === 'origin') set(1, 'left', null, [sg('<DEPARTURE')]);
      if (ab.latRevKind === 'dest') set(1, 'right', null, [sg('ARRIVAL>')]);
      else set(1, 'right', null, [sg('FIX INFO>', 'd')]);
      if (ab.latRevKind !== 'dest') {
        set(2, 'right', [sg('LL XING/INCR/NO', 'w', true)], [sg('[  ]°/[ ]°/[]', 'c')]);
        set(3, 'right', [sg('NEXT WPT ', 'w', true)], [sg('[    ]', 'c')]);
        set(4, 'right', [sg('NEW DEST ', 'w', true)], [sg('[  ]', 'c')]);
        set(5, 'right', null, [sg('AIRWAYS>')]);
      }
      set(6, 'left', null, [sg('<RETURN')]);
      break;
    }
    case 'DEPARTURE': {
      const ap = plan.origin ? findAirport(plan.origin) : undefined;
      title = { center: [sg('DEPARTURES '), sg('FROM ', 'w', true), sg(plan.origin ?? '', 'g'), sg(' →')] };
      set(1, 'left', [sg(' RWY      SID     TRANS', 'w', true)], [sg(`${plan.depRwy ?? '---'}`, tmpy ? 'y' : 'g'), sg(`     ${plan.sid ?? '------'}`, tmpy ? 'y' : 'g'), sg('  ------', 'g')]);
      if (ap) {
        if (ab.depTab === 'RWY') {
          set(2, 'center', [sg('AVAILABLE RUNWAYS', 'w', true)], null);
          ap.runways.slice(ab.scroll, ab.scroll + 4).forEach((r, k) =>
            set(k + 2, 'left', k === 0 ? null : null, [sg(`<${r.id}`, 'c'), sg(`   ${r.lengthFt}FT`, 'c', true), sg(r.ils ? `  ILS` : '', 'c', true)]),
          );
        } else if (ab.depTab === 'SID') {
          set(2, 'center', [sg('SIDS   AVAILABLE   TRANS', 'w', true)], null);
          const list = SIDS[ap.ident] ?? [];
          list.slice(0, 3).forEach((s, k) => set(k + 2, 'left', null, [sg(`<${s.name}`, plan.sid === s.name ? 'y' : 'c')]));
          set(list.length + 2, 'left', null, [sg('<NO SID', 'c')]);
        } else {
          set(2, 'center', [sg('TRANS', 'w', true)], null);
          set(2, 'right', null, [sg('NO TRANS>', 'c')]);
        }
      }
      if (tmpy) {
        set(6, 'left', null, [sg('<ERASE', 'a')]);
        set(6, 'right', null, [sg('INSERT*', 'a')]);
      } else set(6, 'left', null, [sg('<RETURN')]);
      break;
    }
    case 'ARRIVALA': {
      const ap = plan.dest ? findAirport(plan.dest) : undefined;
      title = { center: [sg('ARRIVAL '), sg('TO ', 'w', true), sg(plan.dest ?? '', 'g'), sg(' →')] };
      set(1, 'left', [sg(' APPR     VIA', 'w', true)], [sg(`${(plan.approach ?? '------').replace(' ', '')}`, tmpy ? 'y' : 'g'), sg(`  ${plan.appTrans === 'VECTORS' ? 'NO VIA' : plan.appTrans ?? '------'}`, tmpy ? 'y' : 'g')]);
      set(1, 'right', [sg('STAR ', 'w', true)], [sg('------', 'g')]);
      if (ap) {
        const apps = APPROACHES[ap.ident] ?? [];
        if (ab.arrTab === 'APPR') {
          set(2, 'center', [sg('APPR AVAILABLE', 'w', true)], null);
          apps.slice(0, 4).forEach((a, k) => {
            const rw = ap.runways.find((r) => r.id === a.runway);
            set(k + 2, 'left', null, [sg(`<${a.name.replace(' ', '')}`, plan.approach === a.name ? 'y' : 'c'), sg(rw?.ils ? `  ${String(rw.ils.course).padStart(3, '0')}° ${rw.ils.freq}` : '', 'c', true)]);
          });
        } else if (ab.arrTab === 'VIA') {
          set(2, 'center', [sg('APPR VIAS', 'w', true)], null);
          const a = apps.find((x) => x.name === (ab.arrSelApproach ?? plan.approach));
          a?.transitions.slice(0, 4).forEach((t, k) => set(k + 2, 'left', null, [sg(`<${t.name === 'VECTORS' ? 'NO VIA' : t.name}`, plan.appTrans === t.name ? 'y' : 'c')]));
        } else {
          set(2, 'center', [sg('STARS  AVAILABLE   TRANS', 'w', true)], null);
          set(2, 'left', null, [sg('<NO STAR', 'c')]);
        }
      }
      if (tmpy) {
        set(6, 'left', null, [sg('<ERASE', 'a')]);
        set(6, 'right', null, [sg('INSERT*', 'a')]);
      } else set(6, 'left', null, [sg('<RETURN')]);
      break;
    }
    case 'AIRWAYS': {
      title = { center: [sg('AIRWAYS '), sg('FROM ', 'w', true), sg(ab.latRev ?? '', 'g')] };
      const added = plan.route.find((r) => r.via === ab.awyVia && r.to);
      set(1, 'left', [sg(' VIA', 'w', true)], [sg(ab.awyVia ?? '[    ]', ab.awyVia ? (tmpy ? 'y' : 'c') : 'c')]);
      set(1, 'right', [sg('TO ', 'w', true)], [sg(added?.to ?? '[    ]', added ? 'y' : 'c')]);
      if (tmpy) {
        set(6, 'left', null, [sg('<ERASE', 'a')]);
        set(6, 'right', null, [sg('INSERT*', 'a')]);
      } else set(6, 'left', null, [sg('<RETURN')]);
      break;
    }
    case 'PERFTO': {
      title = { center: [sg('TAKE OFF', ab.phase === 'TAKEOFF' ? 'g' : 'w')] };
      const v = (x: number | null) => (x != null ? String(x) : box(3));
      const c = (x: number | null): Color => (x != null ? 'c' : 'a');
      set(1, 'left', [sg(' V1', 'w', true)], [sg(v(ab.v1), c(ab.v1))]);
      set(1, 'center', [sg('FLP RETR', 'w', true)], [sg(w.tow ? `F=${landingSpeeds(perf, w.tow, 4).f}` : 'F=---', 'g', true)]);
      set(1, 'right', [sg('RWY', 'w', true)], [sg(plan.depRwy ?? '---', 'g')]);
      set(2, 'left', [sg(' VR', 'w', true)], [sg(v(ab.vr), c(ab.vr))]);
      set(2, 'center', [sg('SLT RETR', 'w', true)], [sg(w.tow ? `S=${landingSpeeds(perf, w.tow, 4).s}` : 'S=---', 'g', true)]);
      set(2, 'right', [sg('TO SHIFT', 'w', true)], [sg('[M] [  ]*', 'c', true)]);
      set(3, 'left', [sg(' V2', 'w', true)], [sg(v(ab.v2), c(ab.v2))]);
      set(3, 'center', [sg('CLEAN', 'w', true)], [sg(w.tow ? `O=${landingSpeeds(perf, w.tow, 4).o}` : 'O=---', 'g', true)]);
      set(3, 'right', [sg('FLAPS/THS', 'w', true)], [sg(ab.toConf != null ? `${ab.toConf}/${ab.ths ?? 'UP0.0'}` : `[]/[   ]`, ab.toConf != null ? 'c' : 'a')]);
      set(4, 'left', [sg('TRANS ALT', 'w', true)], [sg('18000', 'c', true)]);
      set(4, 'right', [sg('FLEX TO TEMP', 'w', true)], [sg(ab.flex != null ? `${ab.flex}°` : '[  ]°', ab.flex != null ? 'c' : 'a')]);
      set(5, 'left', [sg('THR RED/ACC', 'w', true)], [sg('1500/1500', 'c', true)]);
      set(5, 'right', [sg('ENG OUT ACC', 'w', true)], [sg('1500', 'c', true)]);
      set(6, 'right', [sg('NEXT ', 'w', true)], [sg('PHASE>')]);
      break;
    }
    case 'PERFCLB':
    case 'PERFCRZ':
    case 'PERFDES': {
      const name = f.page === 'PERFCLB' ? 'CLB' : f.page === 'PERFCRZ' ? 'CRZ' : 'DES';
      const activePhase = { CLB: 'CLIMB', CRZ: 'CRUISE', DES: 'DESCENT' }[name];
      title = { center: [sg(name, ab.phase === activePhase ? 'g' : 'w')] };
      set(1, 'left', [sg('ACT MODE', 'w', true)], [sg('ECON', 'g')]);
      set(2, 'left', [sg('CI', 'w', true)], [sg(ab.ci != null ? String(ab.ci) : '---', 'c')]);
      set(3, 'left', [sg('MANAGED', 'w', true)], [sg(name === 'CRZ' ? spec.mach : name === 'CLB' ? `${spec.clb}/${spec.mach}` : `${spec.mach}/${spec.clb}`, 'm')]);
      set(4, 'left', [sg('SELECTED', 'w', true)], [sg('[ ]', 'c')]);
      if (name === 'CRZ') set(1, 'right', [sg('CRZ ', 'w', true)], [sg(f.crzAlt ? `FL${f.crzAlt / 100}` : '-----', 'c')]);
      set(6, 'left', [sg(' PREV', 'w', true)], [sg('<PHASE')]);
      set(6, 'right', [sg('NEXT ', 'w', true)], [sg('PHASE>')]);
      break;
    }
    case 'PERFAPPR': {
      title = { center: [sg('APPR', ab.phase === 'APPROACH' ? 'g' : 'w')] };
      const lw = w.lw ?? spec.guess.apprLw;
      const sp = landingSpeeds(perf, lw, ab.ldgConf);
      set(1, 'left', [sg('QNH', 'w', true)], [sg(ab.apprQnh ?? box(4), ab.apprQnh ? 'c' : 'a')]);
      set(1, 'center', [sg('FLP RETR', 'w', true)], [sg(`F=${sp.f}`, 'g', true)]);
      set(1, 'right', [sg('FINAL', 'w', true)], [sg((plan.approach ?? '------').replace(' ', ''), 'g')]);
      set(2, 'left', [sg('TEMP', 'w', true)], [sg(ab.apprTemp != null ? `${ab.apprTemp}°` : '□□°', ab.apprTemp != null ? 'c' : 'a')]);
      set(2, 'center', [sg('SLT RETR', 'w', true)], [sg(`S=${sp.s}`, 'g', true)]);
      set(2, 'right', [sg('BARO', 'w', true)], [sg('[    ]', 'c')]);
      set(3, 'left', [sg('MAG WIND', 'w', true)], [sg(ab.apprWind ? `${ab.apprWind.replace('/', '°/')}` : '[ ]°/[ ]', ab.apprWind ? 'c' : 'c')]);
      set(3, 'center', [sg('CLEAN', 'w', true)], [sg(`O=${sp.o}`, 'g', true)]);
      set(3, 'right', [sg('RADIO', 'w', true)], [sg(ab.dh != null ? String(ab.dh) : '[   ]', 'c')]);
      set(4, 'left', [sg('TRANS ALT', 'w', true)], [sg('18000', 'c', true)]);
      set(4, 'right', [sg('LDG CONF', 'w', true)], [sg(ab.ldgConf === 3 ? 'CONF3*' : 'CONF3', ab.ldgConf === 3 ? 'c' : 'c')]);
      set(5, 'left', [sg('VAPP   VLS', 'w', true)], [sg(`${sp.vapp}`, 'c'), sg(`   ${sp.vls}`, 'g')]);
      set(5, 'right', null, [sg(ab.ldgConf === 4 ? 'FULL*' : 'FULL', 'c')]);
      set(6, 'left', [sg(' PREV', 'w', true)], [sg('<PHASE')]);
      break;
    }
    case 'RADNAV': {
      title = { center: [sg('RADIO NAV')] };
      set(1, 'left', [sg('VOR1/FREQ', 'w', true)], [sg('[ ]/[  . ]', 'c')]);
      set(1, 'right', [sg('FREQ/VOR2', 'w', true)], [sg('[  . ]/[ ]', 'c')]);
      set(2, 'left', [sg('CRS', 'w', true)], [sg('[ ]', 'c')]);
      const app = approachOf(f.act);
      const rw = app && f.act.dest ? findAirport(f.act.dest)?.runways.find((r) => r.id === app.runway) : undefined;
      const ls = ab.lsManual ? f.nav1 : rw?.ils?.freq;
      set(3, 'left', [sg('LS /FREQ', 'w', true)], [sg(ls ? `${ab.lsManual ? '' : rw?.ils?.ident ?? ''}/${ls}` : '[  ]/[  . ]', ls ? (ab.lsManual ? 'c' : 'c') : 'c', !ab.lsManual && !!ls)]);
      set(4, 'left', [sg('CRS', 'w', true)], [sg(rw?.ils ? `${String(rw.ils.course).padStart(3, '0')}` : '[ ]', 'c', !!rw?.ils)]);
      set(5, 'left', [sg('ADF1/FREQ', 'w', true)], [sg('[ ]/[  . ]', 'c')]);
      set(5, 'right', [sg('FREQ/ADF2', 'w', true)], [sg('[  . ]/[ ]', 'c')]);
      break;
    }
    case 'APROG': {
      const ph = ab.phase === 'CLIMB' ? 'CLB' : ab.phase === 'CRUISE' ? 'CRZ' : ab.phase === 'DESCENT' ? 'DES' : ab.phase === 'APPROACH' ? 'APPR' : 'PREFLIGHT';
      title = { center: [sg(ph, 'g'), sg(` ${ab.fltNbr ?? ''}`)] };
      set(1, 'left', [sg(' CRZ', 'w', true)], [sg(f.crzAlt ? `FL${f.crzAlt / 100}` : '-----', 'm')]);
      set(1, 'center', [sg(' OPT', 'w', true)], [sg('FL370', 'g')]);
      set(1, 'right', [sg('REC MAX', 'w', true)], [sg('FL398', 'm')]);
      const legs = planLegs(f.act);
      const dest = legs[legs.length - 1];
      const here = { lat: ctx.lat, lon: ctx.lon };
      if (dest) set(4, 'left', [sg('  BRG / DIST', 'w', true)], [sg(`${String(Math.round(bearingDeg(here, dest))).padStart(3, '0')}° /${Math.round(distanceNm(here, dest))}`, 'g'), sg(`  TO ${dest.ident}`, 'c')]);
      set(5, 'left', [sg(' PREDICTIVE', 'w', true)], [sg('<GPS', 'w')]);
      set(5, 'right', [sg('GPS PRIMARY', 'g', true)], null);
      set(6, 'left', [sg('REQUIRED ACCUR ESTIMATED', 'w', true)], [sg('1.0NM', 'c'), sg('      HIGH   0.08NM', 'g')]);
      break;
    }
    case 'ADIR': {
      title = { center: [sg('DIR TO', f.pendingDirect != null ? 'y' : 'w')] };
      const legs = planLegs(f.act);
      set(1, 'left', [sg(' WAYPOINT', 'w', true)], [sg(f.pendingDirect != null ? legs[f.pendingDirect]?.ident ?? '' : '[      ]', f.pendingDirect != null ? 'y' : 'c')]);
      for (let k = 0; k < 4; k++) {
        const leg = legs[f.activeLeg + k];
        if (leg) set(k + 2, 'left', k === 0 ? [sg(' F-PLN WPTS', 'w', true)] : null, [sg(`←${leg.ident}`, 'c')]);
      }
      if (f.pendingDirect != null) {
        set(6, 'left', null, [sg('<ERASE', 'a')]);
        set(6, 'right', null, [sg('INSERT*', 'a')]);
      }
      break;
    }
    case 'DATA':
      title = { center: [sg('DATA INDEX')] };
      set(1, 'left', [sg(' POSITION', 'w', true)], [sg('<MONITOR', 'd')]);
      set(2, 'left', [sg(' IRS', 'w', true)], [sg('<MONITOR', 'd')]);
      set(1, 'right', [sg('NAV DATA', 'w', true)], [sg('TRAINER EXAMPLE', 'y', true)]);
      set(2, 'right', [sg('ACTIVE DATA BASE', 'w', true)], [sg('NOT FOR NAVIGATION', 'y', true)]);
      break;
    case 'AIRPORTPG':
    case 'FUELPRED':
    case 'SECFPLN':
      title = { center: [sg(f.page === 'AIRPORTPG' ? 'AIRPORT' : f.page === 'FUELPRED' ? 'FUEL PRED' : 'SEC INDEX')] };
      set(3, 'center', null, [sg('NOT SIMULATED', 'd')]);
      set(4, 'center', null, [sg('IN THIS TRAINER', 'd', true)]);
      break;
    default:
      title = { center: [sg('MCDU')] };
  }

  const scratch = f.msg ? [sg(f.msg, 'w')] : [sg(f.scratch, f.scratch === 'CLR' ? 'w' : 'w')];
  return { title, rows, scratch, exec: false };
}

// ───────────────────────────── keyboard and front end ─────────────────────────────

/** Physical keyboard → MCDU key: Page Down / Up are → / ← (with Shift: ↓ / ↑); Enter does nothing. */
export function mcduKeyboard(e: KeyboardEvent): CduKey | null {
  const k = e.key;
  if (k === 'Enter') return null;
  if (k === 'PageDown') return e.shiftKey ? 'DOWN' : 'NEXT';
  if (k === 'PageUp') return e.shiftKey ? 'UP' : 'PREV';
  return typingKey(e) ?? lskFromKeyboard(e);
}

/** The Airbus FMS front end (A320 MCDU; the A380 MFD shows the same pages). */
export const AIRBUS_MCDU: FmsFrontEnd<'mcdu'> = {
  key: 'mcdu',
  init: initialMcduFms,
  press: pressMcdu,
  render: renderMcdu,
  keyboard: mcduKeyboard,
  pad: {
    // The real layout, top to bottom.
    fn: [
      [
        ['DIR', 'DIR'],
        ['PROG', 'PROG'],
        ['PERF', 'PERF'],
        ['INIT', 'INIT'],
        ['DATA', 'DATA'],
      ],
      [
        ['FPLN', 'F-PLN'],
        ['RADNAV', 'RAD NAV'],
        ['FUELPRED', 'FUEL PRED'],
        ['SECFPLN', 'SEC F-PLN'],
        ['ATCCOMM', 'ATC COMM'],
        ['MENU', 'MCDU MENU'],
      ],
      [
        ['AIRPORT', 'AIR PORT'],
        ['PREV', '←'],
        ['UP', '↑'],
        ['NEXT', '→'],
        ['DOWN', '↓'],
      ],
    ],
    num: [
      ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['7', '7'], ['8', '8'], ['9', '9'],
      ['DOT', '.'], ['0', '0'], ['PLUSMINUS', '+/-'], ['DIV', '/'], ['SP', 'SP'], ['OVFY', 'OVFY'], ['CLR', 'CLR'],
    ],
    help: 'Keys: letters/digits · / . - · Space · Backspace = CLR · F1–F6 = 1L–6L · Shift+F1–F6 = 1R–6R · PgUp/PgDn = ← / → · Shift+PgUp/PgDn = ↑ / ↓',
  },
  scratchBox: false,
};
