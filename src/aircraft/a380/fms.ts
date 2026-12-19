import { findAirport } from '../../sim/navdb';
import { emptyPlan } from '../../fms/plan';
import { produce } from 'immer';
import { AIRBUS_MCDU, ARR_TABS, DEP_TABS, mcduOf, pressMcdu } from '../airbus/mcdu';
import { charOfKey } from '../../fms/unit';
import { setCurrentKey } from '../../fms/plan';
import type { FmsState, FmsContext, FmsFrontEnd } from '../../fms/types';

export const phases = ['PERFTO', 'PERFCLB', 'PERFCRZ', 'PERFDES', 'PERFAPPR'];
export const menus = ['ACTIVE', 'POSITION', 'SEC INDEX', 'DATA'];
export const selectors = ['MFD_ACTIVE', 'MFD_POSITION', 'MFD_SEC', 'MFD_DATA'];

// Only these fields take text. The other soft keys navigate or select list items.
const inputs: Record<string, Record<string, number>> = {
  INIT: { L3: 8, R1: 4, R2: 4, R3: 4, R4: 3, L5: 3, L6: 5 },
  INITB: { R1: 5, R2: 5, R3: 4, L1: 4, L2: 3 },
  PERFTO: { L1: 3, L2: 3, L3: 3, R3: 1, R4: 2, R5: 4, R1: 4, L4: 5, L5: 5, L6: 5, R2: 5 },
  PERFAPPR: { L1: 5, L2: 3, L3: 7, R3: 4 },
  AIRWAYS: { L1: 8, R1: 5, L2: 8, R2: 5, L3: 8, R3: 5, L4: 8, R4: 5, L5: 8, R5: 5 },
  LATREV: { R3: 5 },
  RADNAV: { L3: 6 },
  ADIR: { L1: 5 },
};
export const inputLength = (page: string, key: string) => inputs[page]?.[key];

function commit(state: FmsState, ctx: FmsContext): FmsState {
  const edit = state.mcdu?.mfdEdit;
  if (!edit) return state;
  if (state.msg === 'FIELD FULL' || state.msg === 'INVALID CHARACTER') return state;
  const { key, text } = edit;
  const clean = produce(state, (f) => {
    delete mcduOf(f).mfdEdit;
    f.msg = null;
  });
  if (!text) return clean;
  const invalid = (msg = 'FORMAT ERROR') => ({ ...state, msg });
  if (state.page === 'INIT' && ['R1', 'R2', 'R3'].includes(key)) {
    if (!/^[A-Z]{4}$/.test(text) || !findAirport(text)) return invalid('NOT IN DATABASE');
    return produce(clean, (f) => {
      if (key === 'R3') {
        mcduOf(f).alternate = text;
        return;
      }
      const prop = key === 'R1' ? 'origin' : 'dest';
      if (f.act[prop] === text) return;
      const { origin, dest } = f.act;
      f.act = { ...emptyPlan(), origin, dest, [prop]: text };
      f.mod = null;
      f.activeLeg = 0;
      f.direct = null;
      f.pendingDirect = null;
      mcduOf(f).scroll = 0;
    });
  }
  if (state.page === 'INIT' && key === 'R4') {
    if (!/^-?\d{1,2}$/.test(text)) return invalid();
    return produce(clean, (f) => {
      mcduOf(f).crzTemp = Number(text);
    });
  }
  if (state.page === 'INITB' && key === 'L2') {
    if (!/^\d{1,3}$/.test(text) || Number(text) > 853) return invalid('ENTRY OUT OF RANGE');
    return produce(clean, (f) => {
      mcduOf(f).passengers = Number(text);
    });
  }
  if (state.page === 'INITB' && key === 'L1') {
    if (!/^\d{1,2}(?:\.\d)?$/.test(text)) return invalid();
    return produce(clean, (f) => {
      mcduOf(f).taxiFuel = Number(text);
    });
  }
  if (state.page === 'PERFTO') {
    if (key === 'R5') {
      if (!/^\d{1,2}(?:\.\d)?$/.test(text)) return invalid();
      return produce(clean, (f) => {
        mcduOf(f).takeoffCg = Number(text);
      });
    }
    const parameter = { R1: 'takeoffShift', L4: 'thrustReduction', L5: 'acceleration', L6: 'transitionAlt', R2: 'engineOutAccel' } as const;
    if (Object.hasOwn(parameter, key)) {
      if (!/^\d+$/.test(text)) return invalid();
      return produce(clean, (f) => {
        mcduOf(f)[parameter[key as keyof typeof parameter]] = Number(text);
      });
    }
    if (key === 'R3') {
      if (!/^[123]$/.test(text)) return invalid();
      return produce(clean, (f) => {
        mcduOf(f).toConf = Number(text);
      });
    }
  }
  // Reuse the Airbus validators only at commit time. No scratchpad is exposed or persisted.
  const cg = state.page === 'INITB' && key === 'R3';
  // The key the entry is made with (replayed after a SELECT DESIRED WPT choice).
  setCurrentKey(cg ? 'R1' : key);
  const result = pressMcdu({ ...clean, scratch: (cg ? '/' : '') + text }, cg ? 'R1' : key, ctx);
  if (result.msg) return invalid(result.msg);
  return produce(result, (f) => {
    f.scratch = '';
    // The family validators supply A320 defaults for combined entries.
    if (state.page === 'INITB' && key === 'R1') mcduOf(f).zfwcg = mcduOf(state).zfwcg;
  });
}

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
        ['ENT', 'ENTER'],
      ],
      [
        ['PREV', '←'],
        ['UP', '↑'],
        ['DOWN', '↓'],
        ['NEXT', '→'],
      ],
    ],
    help: 'Select a field, type its value, then press Enter or select another field. Backspace corrects the entry.',
  },
  keyboard: (e) => (e.key === 'Enter' ? 'ENT' : AIRBUS_MCDU.keyboard(e)),
  press(state, key, ctx) {
    if (!ctx.powered) return state;
    // An entry made again after the SELECT DESIRED WPT page: straight to the Airbus validators.
    if (state.select?.chosen) return pressMcdu(state, key, ctx);
    const edit = state.mcdu?.mfdEdit;
    if (key === 'BACK')
      return produce(state, (f) => {
        delete mcduOf(f).mfdEdit;
        delete mcduOf(f).mfdMenu;
        f.msg = null;
      });
    const ch = charOfKey(key);
    if (ch !== undefined || key === 'CLR') {
      if (!edit) return key === 'CLR' && state.msg ? { ...state, msg: null } : state;
      return produce(state, (f) => {
        if (key !== 'CLR' && (f.msg === 'INVALID CHARACTER' || f.msg === 'FIELD FULL')) return;
        const rejected = f.msg === 'INVALID CHARACTER' || f.msg === 'FIELD FULL';
        f.msg = null;
        const active = mcduOf(f).mfdEdit!;
        if (key === 'CLR') {
          if (!rejected) active.text = active.text.slice(0, -1);
          return;
        }
        if (ch === '/' && !(f.page === 'PERFAPPR' && active.key === 'L3')) {
          f.msg = 'INVALID CHARACTER';
          return;
        }
        if (active.text.length < inputLength(f.page, active.key)) active.text += ch;
        else f.msg = 'FIELD FULL';
      });
    }
    const committed = commit(state, ctx);
    if (committed.mcdu?.mfdEdit || key === 'ENT' || key === edit?.key) return committed;
    state = committed;
    if (inputLength(state.page, key)) {
      return produce(state, (f) => {
        const ab = mcduOf(f);
        delete ab.mfdMenu;
        ab.mfdEdit = { key, text: '' };
        f.msg = null;
      });
    }
    if (key.startsWith('MFD_TAB')) {
      return produce(state, (f) => {
        const ab = mcduOf(f);
        const i = Number(key.slice(-1));
        ab.scroll = 0;
        if (f.page === 'DEPARTURE' && DEP_TABS[i]) ab.depTab = DEP_TABS[i];
        if (f.page === 'ARRIVALA' && ARR_TABS[i]) ab.arrTab = ARR_TABS[i];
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
