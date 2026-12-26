import { produce, type Draft } from 'immer';
import { activatePlan, approachItems, editPlan, lastLegBefore, pageOf, planLegs, prepareDirect, resolveFix, runwayItems, setDest, sidItems, starItems, startDirect } from '../../fms/plan';
import { charOfKey, goPage, lskFromKeyboard, lskOf, screenRows, sg, typingKey } from '../../fms/unit';
import type { CduKey, FmsContext, FmsFrontEnd, FmsState, Plan } from '../../fms/types';
import { findAirport } from '../../sim/navdb';

export interface G1000State {
  cursor: number | null;
  character: number | null;
  comStandby: number;
  navStandby: number;
  speedBugs: boolean;
}

type D = Draft<FmsState>;
interface Field {
  label: string;
  value?: string;
  entry?: boolean;
  pick(f: D): void;
}

const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const edit = (f: D, change: (p: Draft<Plan>) => void) => {
  change(editPlan(f));
  activatePlan(f);
};
const page = (f: D, name: string) => {
  goPage(f, name);
  f.g1000!.cursor = null;
  f.g1000!.character = null;
  f.scratch = '';
};

function fields(f: FmsState, ctx: FmsContext): Field[] {
  const plan = f.act;
  const airport = (end: 'origin' | 'dest'): Field => ({
    label: end === 'origin' ? 'ORIGIN' : 'DESTINATION',
    value: plan[end] ?? '____',
    entry: true,
    pick(d) {
      const ident = d.scratch;
      if (!findAirport(ident)) { d.msg = 'AIRPORT NOT FOUND'; return; }
      edit(d, (p) => {
        if (end === 'origin') {
          if (p.origin !== ident) Object.assign(p, { origin: ident, depRwy: null, sid: null, sidTrans: null });
        } else setDest(p, ident);
      });
    },
  });
  const waypoint = (i: number): Field => ({
    label: i < plan.route.length ? `WAYPOINT ${i + 1}` : 'ADD WAYPOINT',
    value: plan.route[i]?.to ?? '_____',
    entry: true,
    pick(d) {
      if (!d.scratch) { d.msg = 'ENTER WAYPOINT'; return; }
      const fix = resolveFix(d, d.scratch, lastLegBefore(plan, i) ?? ctx, [plan.origin ?? '', plan.dest ?? '']);
      if (fix === 'select') return;
      if (!fix) { d.msg = 'WAYPOINT NOT FOUND'; return; }
      edit(d, (p) => { p.route[i] = { via: 'DIRECT', to: fix.ident, lat: fix.lat, lon: fix.lon }; });
    },
  });
  const link = (label: string, target: string): Field => ({ label, pick: (d) => page(d, target) });
  switch (f.page) {
    case 'FPL':
      return [airport('origin'), airport('dest'), ...Array.from({ length: plan.route.length + 1 }, (_, i) => waypoint(i))];
    case 'PROC':
      return [
        link('DEPARTURE RUNWAY', 'RUNWAY'),
        link('SELECT DEPARTURE', 'DEPARTURE'),
        link('SELECT ARRIVAL', 'ARRIVAL'),
        link('SELECT APPROACH', 'APPROACH'),
      ];
    case 'RUNWAY':
    case 'DEPARTURE':
    case 'ARRIVAL':
    case 'APPROACH': {
      const list = { RUNWAY: runwayItems, DEPARTURE: sidItems, ARRIVAL: starItems, APPROACH: approachItems }[f.page](plan);
      return list.map((item) => ({
        label: item.trans ? `TRANS ${item.label}` : item.label,
        value: item.sel ? 'LOADED' : '',
        pick(d) { edit(d, item.pick); d.pageNum = 1; d.g1000!.cursor = 0; },
      }));
    }
    case 'DIR':
      return [
        {
          label: 'WAYPOINT',
          value: f.pendingDirectFix?.ident ?? planLegs(plan)[f.pendingDirect ?? -1]?.ident ?? '_____',
          entry: true,
          pick(d) { if (prepareDirect(d, d.scratch, ctx)) d.msg = 'WAYPOINT NOT FOUND'; },
        },
        {
          label: 'ACTIVATE?',
          pick(d) {
            if (d.pendingDirect == null) { d.msg = 'SELECT WAYPOINT'; return; }
            startDirect(d, ctx);
            page(d, 'MAP');
          },
        },
        ...planLegs(plan).slice(f.activeLeg).map((leg, i): Field => ({
          label: leg.ident,
          pick(d) { d.pendingDirect = f.activeLeg + i; d.pendingDirectFix = null; },
        })),
      ];
    case 'VSPD':
      return [{ label: 'V-SPEED REFERENCES', value: f.g1000!.speedBugs ? 'ON' : 'OFF', pick(d) { d.g1000!.speedBugs = !d.g1000!.speedBugs; } }];
    default:
      return [link('ACTIVE FLIGHT PLAN', 'FPL'), link('V-SPEED REFERENCES', 'VSPD')];
  }
}

function accept(f: D, row: number, entries: Field[]) {
  const item = entries[(f.pageNum - 1) * 6 + row];
  if (!item) return;
  const g = f.g1000!;
  g.cursor = row;
  if (item.entry && g.character != null) f.scratch += chars[g.character];
  g.character = null;
  f.msg = null;
  item.pick(f);
  if (!f.msg && f.page !== 'SELWPT') f.scratch = '';
}

export const G1000: FmsFrontEnd<'g1000'> = {
  key: 'g1000',
  init: () => ({ cursor: null, character: null, comStandby: 121500, navStandby: 11000, speedBugs: false }),
  press(state, key, ctx) {
    if (!ctx.powered) return state;
    return produce(state, (f) => {
      const g = f.g1000!;
      const ch = charOfKey(key);
      if (ch !== undefined) {
        if (f.scratch.length < 7) f.scratch += ch;
        g.character = null;
        f.msg = null;
        return;
      }
      const entries = fields(state, ctx);
      const lsk = lskOf(key);
      if (lsk) return accept(f, lsk[1] - 1, entries);
      const pages = pageOf(entries, f.pageNum, 6).pages;
      switch (key) {
        case 'FPLN': return page(f, f.page === 'FPL' ? 'MAP' : 'FPL');
        case 'PROC': return page(f, 'PROC');
        case 'HOME': return page(f, 'MAP');
        case 'MENU': return page(f, 'MENU');
        case 'PERF': return page(f, 'VSPD');
        case 'DIR':
          f.pendingDirect = null;
          f.pendingDirectFix = null;
          page(f, 'DIR');
          g.cursor = 0;
          return;
        case 'CURSOR':
          g.cursor = g.cursor == null ? 0 : null;
          g.character = null;
          return;
        case 'ENT': return accept(f, g.cursor ?? 0, entries);
        case 'CLR':
          if (f.msg) { f.msg = null; return; }
          if (g.character != null) g.character = null;
          else if (f.scratch) f.scratch = f.scratch.slice(0, -1);
          else return page(f, 'MAP');
          return;
        case 'INNER_UP':
        case 'INNER_DOWN': {
          const field = entries[(f.pageNum - 1) * 6 + (g.cursor ?? 0)];
          if (!field?.entry || f.scratch.length >= 7) return;
          g.cursor ??= 0;
          const direction = key === 'INNER_UP' ? 1 : -1;
          g.character = ((g.character ?? -direction) + direction + chars.length) % chars.length;
          return;
        }
        case 'OUTER_UP':
        case 'OUTER_DOWN': {
          const direction = key === 'OUTER_UP' ? 1 : -1;
          if (g.character != null && direction > 0) {
            f.scratch += chars[g.character];
            g.character = null;
            return;
          }
          if (g.character != null) { g.character = null; return; }
          const index = Math.max(0, Math.min(entries.length - 1, (f.pageNum - 1) * 6 + (g.cursor ?? 0) + direction));
          f.pageNum = Math.floor(index / 6) + 1;
          g.cursor = index % 6;
          return;
        }
        case 'NEXT':
        case 'PREV':
          f.pageNum = ((f.pageNum - 1 + (key === 'NEXT' ? 1 : pages - 1)) % pages) + 1;
          if (g.cursor != null) g.cursor = Math.min(g.cursor, Math.max(0, pageOf(entries, f.pageNum, 6).items.length - 1));
          return;
      }
    });
  },
  render(f, ctx) {
    const { rows, set } = screenRows();
    const { items, pages } = pageOf(fields(f, ctx), f.pageNum, 6);
    items.forEach((item, i) => {
      set(i + 1, 'left', null, [sg(`${f.g1000?.cursor === i ? '›' : ' '} ${item.label}`, f.g1000?.cursor === i ? 'c' : 'w')]);
      if (item.value) set(i + 1, 'right', null, [sg(item.value, 'g')]);
    });
    const character = f.g1000?.character;
    const entry = f.scratch + (character == null ? '' : chars[character]);
    return {
      title: { left: [sg(f.page === 'FPL' ? 'ACTIVE FLIGHT PLAN' : f.page, 'c')], right: [sg(`${f.pageNum}/${pages}`, 'd')] },
      rows, scratch: f.msg ? [sg(f.msg, 'y')] : [sg(entry ? `${entry}_` : '', 'c')], exec: false,
    };
  },
  keyboard(e) {
    if (e.key === 'Enter') return 'ENT';
    if (e.key === 'ArrowDown') return 'OUTER_UP';
    if (e.key === 'ArrowUp') return 'OUTER_DOWN';
    if (e.key === 'PageDown') return 'NEXT';
    if (e.key === 'PageUp') return 'PREV';
    return typingKey(e) ?? lskFromKeyboard(e);
  },
  pad: {
    fn: [
      [['HOME', 'MAP'], ['FPLN', 'FPL'], ['PROC', 'PROC'], ['DIR', 'D→'], ['MENU', 'MENU']],
      [['OUTER_DOWN', '▲'], ['OUTER_UP', '▼'], ['ENT', 'ENT'], ['CLR', 'CLR'], ['CURSOR', 'CRSR']],
      [['PREV', 'PREV'], ['NEXT', 'NEXT']],
    ],
    num: [...'1234567890'.split('').map((n): [CduKey, string] => [n as CduKey, n]), ['CLR', 'CLR']],
    help: 'Type an identifier, then press ENT on the selected row. Arrow keys move the cursor. F1–F6 select a row.',
  },
  scratchBox: true,
  rotaryCursor: true,
};
