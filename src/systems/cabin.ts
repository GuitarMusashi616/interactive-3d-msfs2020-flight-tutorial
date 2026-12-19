/**
 * Cabin signs and interior lighting, the cockpit door and the PA: the NO SMOKING and EMER EXIT LT
 * selectors (the SEAT BELTS sign stays in `s.lights.seatbelt`), the dome light, the annunciator light
 * test / dimmer, the panel integral and flood lighting, each display's brightness knob, the cabin lights,
 * the cockpit door and the crew briefing on the PA.
 *
 * What these do is drawn by the scene: the cockpit dims or lights its panels, lamps and screens, the cabin
 * model lights its signs and ceiling, the door swings open and the briefing plays (AudioDriver). None of it
 * is used by the lessons, so the controls are `kind: "cabin"`: they work in any step.
 */
import { clamp, type ControlAction, type S } from '../sim/state';
import type { ScreenId } from '../displays/types';
import type { CabinState, SystemModule } from './types';

export interface CabinSettings {
  /** Display brightness knobs: control id → the screens it dims. */
  brightness?: Record<string, ScreenId[]>;
  /** NO SMOKING and EMER EXIT are push buttons (OFF / ON) rather than three-position switches. */
  pushSigns?: boolean;
}

/** Selector with positions 0..max: click = up one, right-click = down one, or scroll. */
const selector = (get: (c: CabinState) => number, put: (c: CabinState, v: number) => void, max: number): ControlAction => ({
  click: (s) => put(c(s), Math.min(max, get(c(s)) + 1)),
  rclick: (s) => put(c(s), Math.max(0, get(c(s)) - 1)),
  wheel: (s, a) => put(c(s), clamp(get(c(s)) + (a.dir ?? 1), 0, max)),
});

/** Dimmer knob 0..1: click / scroll up = brighter, right-click / scroll down = dimmer. */
const dimmer = (get: (c: CabinState) => number, put: (c: CabinState, v: number) => void): ControlAction => {
  const step = (s: S, d: number) => put(c(s), Math.round(clamp(get(c(s)) + d, 0, 1) * 100) / 100);
  return {
    click: (s) => step(s, get(c(s)) >= 1 ? -1 : 0.25),
    rclick: (s) => step(s, -0.25),
    wheel: (s, a) => step(s, (a.dir ?? 1) * (a.fast ? 0.25 : 0.1)),
  };
};

const c = (s: S) => s.sys.cabin!;

/** Brightness of a screen (1 = full) from its knob. */
export const screenBrightness = (st: { sys: { cabin?: CabinState } }, id: string) => st.sys.cabin?.brt[id] ?? 1;

export function cabin(settings: CabinSettings = {}): SystemModule<'cabin'> {
  const brightness = settings.brightness ?? {};
  const push = (get: (x: CabinState) => number, put: (x: CabinState, v: number) => void): ControlAction => ({ click: (s) => put(c(s), get(c(s)) ? 0 : 2) });
  const actions: Record<string, ControlAction> = {
    'lights.nosmoking': (settings.pushSigns ? push : selector)((x) => x.noSmoking, (x, v) => (x.noSmoking = v), 2),
    'lights.emer_exit': (settings.pushSigns ? push : selector)((x) => x.emerExit, (x, v) => (x.emerExit = v), 2),
    'lights.dome': selector((x) => x.dome, (x, v) => (x.dome = v), 2),
    'lights.ann': selector((x) => x.ann, (x, v) => (x.ann = v), 2),
    'lights.integ': dimmer((x) => x.integ, (x, v) => (x.integ = v)),
    'lights.flood': dimmer((x) => x.flood, (x, v) => (x.flood = v)),
    'lights.cabin': selector((x) => x.cabin, (x, v) => (x.cabin = v), 2),
    'door.cockpit': { click: (s) => void (c(s).door = !c(s).door) },
    'pa.briefing': { click: (s) => void (c(s).pa += 1) },
  };
  for (const [id, screens] of Object.entries(brightness))
    actions[id] = dimmer(
      (x) => x.brt[screens[0]] ?? 1,
      (x, v) => {
        for (const sc of screens) x.brt[sc] = v;
      },
    );
  return {
    name: 'cabin signs and interior lights',
    key: 'cabin',
    settings,
    init: (): CabinState => ({ noSmoking: 0, emerExit: 0, dome: 0, ann: 1, integ: 0.8, flood: 0, cabin: 2, brt: {}, door: false, pa: 0 }),
    actions,
  };
}

/** The cabin signs are lit (they need electrical power, which the scene checks). */
export const signs = (st: { lights: { seatbelt: boolean }; flight: { onGround: boolean; agl: number }; fgc: { altSel: number }; sys: { cabin?: CabinState } }) => {
  const x = st.sys.cabin;
  return {
    seatbelt: st.lights.seatbelt,
    // AUTO: on with the gear down / below 10,000 ft in the real aircraft; here below 10,000 ft AGL.
    noSmoking: !!x && (x.noSmoking === 2 || (x.noSmoking === 1 && (st.flight.onGround || st.flight.agl < 10000))),
    // ARM: the exit signs come on by themselves only after a power loss; ON lights them.
    exit: !!x && x.emerExit === 2,
  };
};

type Sel = 'noSmoking' | 'emerExit' | 'dome' | 'ann' | 'cabin';
/**
 * Clip fractions of a cockpit's cabin / interior-light controls: selectors (0..2 → 0..1, or reversed with
 * `fwdFirst` for switches whose clip starts at the forward position), dimmers, brightness knobs (by
 * screen id) and the door.
 */
export function cabinClips(
  st: { sys: { cabin?: CabinState } },
  m: { sel?: Record<string, Sel>; dim?: Record<string, 'integ' | 'flood'>; brt?: Record<string, string>; door?: string[]; fwdFirst?: boolean },
): Record<string, number> {
  const x = st.sys.cabin;
  const out: Record<string, number> = {};
  if (!x) return out;
  for (const [clip, k] of Object.entries(m.sel ?? {})) out[clip] = m.fwdFirst ? 1 - x[k] / 2 : x[k] / 2;
  for (const [clip, k] of Object.entries(m.dim ?? {})) out[clip] = x[k];
  for (const [clip, id] of Object.entries(m.brt ?? {})) out[clip] = x.brt[id] ?? 1;
  for (const clip of m.door ?? []) out[clip] = x.door ? 1 : 0;
  return out;
}
