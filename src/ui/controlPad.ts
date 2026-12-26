/**
 * What a knob, lever or selector does, for the touch control pad: labels for its directions, its
 * live value, and which other controls move with it (both throttles, the three ADIRS selectors).
 * Every action goes through the trainer store exactly like a mouse click / right-click / wheel.
 */
import { leverLabel, PROFILES } from '../aircraft';
import { DATA } from '../data/schema';
import { getSimState, modelOf, RCLICK_CONTROLS, WHEEL_CONTROLS, type SimState } from '../sim/sim';
import { mapRange } from '../systems/map';
import { settingsOf } from '../systems';
import { useTrainer } from '../store';
import { profileOf } from '../aircraft';

type Dir = 1 | -1;

export interface PadSpec {
  kind: 'knob' | 'lever' | 'selector' | 'buttons';
  /** Direction buttons: [towards −1, towards +1]. */
  dirs: [string, string];
  /** Size of a normal / big step ("100", "1,000"); no big step when absent. */
  step?: string;
  big?: string;
  push?: string;
  pull?: string;
  value: (s: SimState, id: string) => string;
}

/** Operated with more than a plain tap. */
export const isAdjustable = (id?: string): id is string => !!id && (RCLICK_CONTROLS.has(id) || WHEEL_CONTROLS.has(id));

export function groupOf(id: string): string[] {
  // The throttles this aircraft has (a single-engine aircraft has only throttle_l).
  if (id.startsWith('throttle_')) return ['throttle_l', 'throttle_r'].filter((t) => t in DATA.controls);
  if (id.startsWith('adirs.')) return ['adirs.1', 'adirs.2', 'adirs.3'];
  return [id];
}

const hdg = (v: number) => `${String(Math.round(v)).padStart(3, '0')}°`;
const fpm = (v: number) => `${v > 0 ? '+' : ''}${v} fpm`;
const pick = (names: string[], v: number) => names[v] ?? String(v);
const selector = (names: string[], get: (s: SimState, id: string) => number): PadSpec => ({
  kind: 'selector',
  dirs: ['◀', '▶'],
  value: (s, id) => pick(names, get(s, id)),
});
const vertical = (spec: PadSpec): PadSpec => ({ ...spec, kind: 'lever', dirs: ['▼ Down', '▲ Up'] });

const THROTTLE: PadSpec = {
  kind: 'lever',
  dirs: ['▼ Back', '▲ Forward'],
  value: (s, id) => leverLabel(s, s.levers[id === 'throttle_l' ? 0 : 1]),
};
const ADIRS = selector(['OFF', 'NAV', 'ATT'], (s, id) => s.sys.adirs?.modes[Number(id.slice(-1)) - 1] ?? 0);
const ALT: PadSpec = { kind: 'knob', dirs: ['−', '+'], step: '100', big: '1,000', value: (s) => `${s.fgc.altSel.toLocaleString('en-US')} ft` };
const HDG: PadSpec = { kind: 'knob', dirs: ['−', '+'], step: '1°', big: '10°', value: (s) => hdg(s.fgc.hdgBug) };
const SPD: PadSpec = { kind: 'knob', dirs: ['−', '+'], step: '1', big: '10', value: (s) => (s.fgc.spdManaged && profileOf(s).managedSpeed ? 'managed' : `${s.fgc.spd} kt`) };
const VS: PadSpec = { kind: 'knob', dirs: ['−', '+'], step: '100', value: (s) => fpm(s.fgc.vsTarget) };
const BARO: PadSpec = { kind: 'knob', dirs: ['−', '+'], step: '.01', value: (s) => (s.fgc.baroStd ? 'STD' : s.fgc.baro.toFixed(2)) };
const FCU = { push: 'Push (managed)', pull: 'Pull (selected)' };

const SPECS: Record<string, PadSpec> = {
  throttle_l: THROTTLE,
  throttle_r: THROTTLE,
  ...Object.fromEntries([1, 2, 3, 4].map(n => [
    `throttle.${n}`,
    { ...THROTTLE, value: (s: SimState) => leverLabel(s, s.levers[n - 1]) },
  ])),
  'apu.selector': {
    kind: 'lever', dirs: ['OFF', 'ON / START'],
    value: s => s.sys.apu?.starting ? 'START' : s.sys.apu?.avail ? 'AVAIL' : s.sys.apu?.master ? 'ON' : 'OFF',
  },
  'efis.range': { kind: 'knob', dirs: ['− Closer', '+ Further'], value: s => `${mapRange(s)} NM` },
  'efis.mode': { kind: 'selector', dirs: ['◀', '▶'], value: s => settingsOf(s, 'map')?.formats[s.sys.map?.format ?? 0] ?? '' },
  flaps_lever: { kind: 'lever', dirs: ['▼ Flaps down', '▲ Flaps up'], value: (s) => PROFILES[s.aircraft].flapLabel(s.flaps) },
  'elec.battery': { kind: 'lever', dirs: ['▼ Down', '▲ Up'], value: (s) => s.sys.power?.battery ?? (s.sys.elec?.bat[0] ? 'ON' : 'OFF') },
  hdg_knob: { ...HDG, push: 'Push (sync to heading)' },
  'ap.alt_knob': ALT,
  'ap.speed_knob': SPD,
  'ap.vs_wheel': VS,
  'ap.baro_knob': { ...BARO, push: 'Push (STD)' },
  'ap.crs1_knob': { ...HDG, push: 'Push (centre)', value: (s) => hdg(s.fgc.crs1) },
  'adirs.1': ADIRS,
  'adirs.2': ADIRS,
  'adirs.3': ADIRS,
  'lights.strobe': vertical(selector(['OFF', 'AUTO', 'ON'], (s) => s.sys.extLights?.strobe ?? 0)),
  'lights.land': vertical(selector(['RETRACT', 'OFF', 'ON'], (s) => s.sys.extLights?.land ?? 0)),
  'lights.nose': vertical(selector(['OFF', 'TAXI', 'T.O'], (s) => s.sys.extLights?.nose ?? 0)),
  'eng.mode': {
    ...selector(['CRANK', 'NORM', 'IGN/START'], (s) => s.sys.engStart?.mode ?? 1),
    // A selector with more positions (the A310's) shows its own position names.
    value: (s) => {
      const sel = settingsOf(s, 'engStart')?.selector;
      const st = s.sys.engStart;
      return sel ? sel.names[st?.knob ?? sel.rest] : ['CRANK', 'NORM', 'IGN/START'][st?.mode ?? 1];
    },
  },
  speedbrake: {
    kind: 'buttons',
    dirs: ['', ''],
    push: 'Arm / disarm spoilers',
    pull: 'Speed brakes in / out',
    value: (s) => (s.sys.spoilers?.arm ? 'ARMED' : s.speedbrake ? 'EXTENDED' : 'RETRACTED'),
  },
  'fcu.spd': { ...SPD, ...FCU },
  'fcu.hdg': { ...HDG, ...FCU },
  'fcu.alt': { ...ALT, ...FCU },
  'fcu.vs': { ...VS, push: 'Push (level off)', pull: 'Pull (V/S)' },
  'dcp.range': { kind: 'knob', dirs: ['− Closer', '+ Further'], push: 'Push (auto range)', value: (s) => `${mapRange(s)} NM${s.sys.map?.range ? '' : ' (auto)'}` },
  'gtc.map_range': { kind: 'knob', dirs: ['− Closer', '+ Further'], push: 'Push (auto range)', value: (s) => `${mapRange(s)} NM${s.sys.map?.range ? '' : ' (auto)'}` },
  'ccp.zoom': { kind: 'knob', dirs: ['− Out', '+ In'], value: (s) => `${mapRange(s)} NM` },
  'efis.nd_mode': selector(['LS', 'VOR', 'NAV', 'ARC', 'PLAN'], (s) => s.sys.map?.format ?? 0),
  'efis.nd_range': selector([], (s) => s.sys.map?.range ?? 0),
  'efis.baro': { ...BARO, push: 'Push (QNH)', pull: 'Pull (STD)' },
};

/** Fallback for a control added later without a spec: plain notches, plus its click actions. */
const PLAIN: PadSpec = { kind: 'selector', dirs: ['−', '+'], push: 'Press', value: () => '' };
export const padSpec = (id: string): PadSpec => SPECS[id] ?? PLAIN;

const info = (id: string, single = false) => {
  const nodes = DATA.controls[id]?.nodes ?? [];
  // The A320 knobs have a separate PULL node: use the knob itself, so that a click is a push.
  return { nodeName: nodes.find((n) => !/PULL/.test(n)) ?? nodes[0] ?? id, controlId: id, path: [], single };
};

/** One notch (or one big step). */
export function turn(ids: string[], dir: Dir, fast = false) {
  const act = modelOf(getSimState()).actions;
  // Both throttles: moving one moves the other.
  if (ids.length === 2 && ids[0] === 'throttle_l') ids = [ids[0]];
  else if (ids.length === 1 && ids[0].startsWith('throttle_')) {
    useTrainer.getState().wheel(info(ids[0], true), dir, fast);
    return;
  }
  for (const id of ids) {
    if (act[id]?.wheel) useTrainer.getState().wheel(info(id), dir, fast);
    else useTrainer.getState().click(info(id), dir === 1 ? 'click' : 'rclick');
  }
}
export const push = (id: string) => {
  // A knob with a separate push button (the map RANGE knob): press that.
  const node = DATA.controls[id]?.nodes.find((n) => /_push_/i.test(n));
  useTrainer.getState().click(node ? { ...info(id), nodeName: node } : info(id), 'click');
};
export const pull = (id: string) => useTrainer.getState().click(info(id), 'rclick');

/** Touch version of a control's "How:" text. */
export function touchHow(id: string): string {
  const p = padSpec(id);
  if (p.kind === 'buttons') return 'Tap the control, then choose an action on the pad.';
  if (p.kind === 'knob') return `Tap the knob, then use − / +${p.big ? ' (++ for big steps)' : ''}, spin the dial, or drag up / down on the knob itself.${p.push ? ' Push and pull are on the pad.' : ''}`;
  if (p.kind === 'lever') return `Tap the lever, then use ${p.dirs[1]} / ${p.dirs[0]}, or drag the lever itself.`;
  return `Tap the selector, then use ${p.dirs[0]} / ${p.dirs[1]}, or drag up / down on it.`;
}
