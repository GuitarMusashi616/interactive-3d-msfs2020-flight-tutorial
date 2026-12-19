import { findAirport } from '../../sim/navdb';
import { emptyPlan } from '../../fms/plan';
import { produce } from 'immer';
import { AIRBUS_MCDU, mcduOf, pressMcdu } from '../airbus/mcdu';
import type { FmsFrontEnd } from '../../fms/types';

export const phases = ['PERFTO', 'PERFCLB', 'PERFCRZ', 'PERFDES', 'PERFAPPR'];
export const menus = ['ACTIVE', 'POSITION', 'SEC INDEX', 'DATA'];
export const selectors = ['MFD_ACTIVE', 'MFD_POSITION', 'MFD_SEC', 'MFD_DATA'];

export const A380_FMS: FmsFrontEnd<'mcdu'> = {
  ...AIRBUS_MCDU,
  pad: {
    ...AIRBUS_MCDU.pad,
    fn: [
      [
        ['DIR', 'DIR'],
        ['PERF', 'PERF'],
        ['INIT', 'INIT'],
        ['FPLN', 'F-PLN'],
        ['RADNAV', 'NAVAID'],
      ],
      [
        ['DATA', 'STATUS'],
        ['MFD_FUEL', 'FUEL&LOAD'],
        ['SECFPLN', 'SEC INDEX'],
        ['MSG', 'MSG LIST'],
      ],
      [
        ['PREV', '←'],
        ['UP', '↑'],
        ['DOWN', '↓'],
        ['NEXT', '→'],
      ],
    ],
    help: 'Type an entry, then select its field on the MFD. Backspace clears one character. F1–F6 select left fields, Shift+F1–F6 select right fields.',
  },
  press(state, key, ctx) {
    if (!ctx.powered) return state;
    // The KCCU also accepts individual fields. Preserve slash entries for guided lessons.
    if (state.page === 'INIT' && (key === 'MFD_FROM' || key === 'MFD_TO')) {
      return produce(state, (f) => {
        if (!findAirport(f.scratch)) {
          f.msg = 'NOT IN DATABASE';
          return;
        }
        const { origin, dest } = f.act;
        f.act = { ...emptyPlan(), origin: key === 'MFD_FROM' ? f.scratch : origin, dest: key === 'MFD_TO' ? f.scratch : dest };
        f.mod = null;
        f.activeLeg = 0;
        f.direct = null;
        f.pendingDirect = null;
        f.msg = null;
        f.scratch = '';
      });
    }
    if (key === 'MFD_TEMP' && state.page === 'INIT') {
      return produce(state, (f) => {
        if (!/^-?\d{1,2}$/.test(f.scratch)) {
          f.msg = 'FORMAT ERROR';
          return;
        }
        mcduOf(f).crzTemp = Number(f.scratch);
        f.msg = null;
        f.scratch = '';
      });
    }
    if (key === 'MFD_CG' || key === 'MFD_THS') {
      const next = pressMcdu({ ...state, scratch: '/' + state.scratch }, key === 'MFD_CG' ? 'R1' : 'R3', ctx);
      return next.msg ? { ...next, scratch: state.scratch } : next;
    }
    if (key.startsWith('MFD_TAB')) {
      return produce(state, (f) => {
        const ab = mcduOf(f);
        const i = Number(key.slice(-1));
        ab.scroll = 0;
        if (f.page === 'DEPARTURE') ab.depTab = (['RWY', 'SID', 'TRANS'] as const)[i];
        if (f.page === 'ARRIVALA') ab.arrTab = (['APPR', 'VIA', 'STAR'] as const)[i];
      });
    }
    const menu = selectors.indexOf(key);
    const phase = phases.indexOf(key);
    if (key === 'MFD_IRS' || menu >= 0 || phase >= 0 || key === 'MFD_FUEL' || key === 'MSG' || key === 'MFD_DEP') {
      return produce(state, (f) => {
        const ab = mcduOf(f);
        const selected = key === 'MSG' ? 4 : menu;
        ab.mfdMenu = selected >= 0 && ab.mfdMenu !== selected ? selected : undefined;
        if (selected >= 0) return;
        f.pageNum = 1;
        if (key === 'MFD_IRS') f.page = 'IRS';
        else if (key === 'MFD_DEP') {
          ab.depTab = 'RWY';
          ab.scroll = 0;
          f.page = 'DEPARTURE';
        } else f.page = phase >= 0 ? phases[phase] : 'INITB';
      });
    }
    const base =
      state.mcdu?.mfdMenu == null
        ? state
        : produce(state, (f) => {
            mcduOf(f).mfdMenu = undefined;
          });
    return pressMcdu(base, key, ctx);
  },
};
