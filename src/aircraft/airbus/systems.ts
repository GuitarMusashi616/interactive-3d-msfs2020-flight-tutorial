/**
 * The Airbus family's own system modules (engines with FADEC and autothrust, flight-guidance phases,
 * ECAM) and its settings for the shared ones. Each type lists its modules in its sim.ts.
 */
import { definitionOf } from '../definitions';
import { approachOf, planLegs } from '../../fms/plan';
import type { FmsState } from '../../fms/types';
import { mcduOf } from './mcdu';
import { distanceNm, findAirport } from '../../sim/navdb';
import { lerp, thrustForSpeed } from '../../sim/flying';
import { approach, clamp, leverOf, type ControlAction, type S, type SimState } from '../../sim/state';
import type { EcamState, EngStartState, SdPage, SystemModule } from '../../systems';
import type { ApuSettings } from '../../systems/apu';
import type { AdirsSettings } from '../../systems/adirs';
import type { MapSettings } from '../../systems/map';
import { acPower, dcPower } from '../../systems/power';
import { a320SpeedTarget, abSys, CL, FLX, IDLE, IDLE_N1, TOGA, toConfigProblem } from './sim';

// ───────────────────────────── settings for the shared modules ─────────────────────────────

export const AIRBUS_APU: ApuSettings = { powered: dcPower, noPower: 'No electrical power: switch BAT 1 and BAT 2 on first.' };

export const AIRBUS_ADIRS: AdirsSettings = {
  controls: ['adirs.1', 'adirs.2', 'adirs.3'],
  // ~45 s here (several minutes in the aircraft).
  alignS: 45,
  powered: (s) => !!(s.sys.elec?.bat[0] || s.sys.elec?.bat[1]) || acPower(s),
};

export const AIRBUS_ND: MapSettings = {
  ranges: [10, 20, 40, 80, 160, 320],
  formats: ['LS', 'VOR', 'NAV', 'ARC', 'PLAN'],
  initial: { range: 10, format: 3 },
  autoRange: false,
  overlays: false,
  rangeControl: 'efis.nd_range',
  formatControl: 'efis.nd_mode',
  formatCycles: false,
};

// ───────────────────────────── engines ─────────────────────────────

function bleedAvailable(s: SimState | S, i: number) {
  const apu = s.sys.apu;
  return (!!apu && apu.avail && apu.bleed) || s.eng.some((e, k) => k !== i && e.running && e.n2 > 55);
}

/** N1 the FADEC commands for a lever position. With the autothrust active the levers are its upper limit. */
function commandN1(s: S, lv: number): number {
  const f = s.flight;
  const g = s.fgc;
  if (lv < IDLE) return f.onGround ? IDLE_N1 + (72 - IDLE_N1) * (IDLE - lv) : IDLE_N1;
  const flx = f.onGround || g.vert === 'TO' ? 88 : 89;
  const lever = lerp([[IDLE, IDLE_N1], [CL, 86], [FLX, flx], [TOGA, 95]], lv);
  if (lv > CL || f.onGround || g.athr !== 'ACTIVE') return lever;
  return Math.min(autoThrust(s), lever);
}

function autoThrust(s: S): number {
  const f = s.flight;
  const g = s.fgc;
  if ((g.vert === 'FLC' && g.altSel > f.alt + 100) || g.vert === 'TO') return 86; // THR CLB
  if (g.vert === 'FLC' && g.altSel < f.alt - 100) return IDLE_N1; // THR IDLE
  return thrustForSpeed(definitionOf(s.aircraft).model, s, a320SpeedTarget(s as SimState));
}

export interface EngineStartSettings {
  /**
   * Manual start: START pushbuttons (control ids in engine order). One opens the engine's start valve
   * (selector at START, bleed air needed); the starter turns the engine up to about 24 % N2, the MASTER
   * (fuel lever) is moved ON from 15 % N2, and the valve closes by itself at 50 % N2.
   */
  startButtons?: string[];
  /**
   * A start selector with more positions than CRANK / NORM / IGN START (the A310's START B, START A, CRANK,
   * IGNITION OFF, CONT RELIGHT): each position's mode (0 CRANK, 1 NORM, 2 START), its name and the position it
   * rests in. Positions are in clockwise order: left-click turns one position clockwise, right-click back.
   */
  selector?: { modes: number[]; names: string[]; rest: number };
}

/** N2 (%) from which a manual start can be fuelled, and the starter's top speed (max motoring). */
const FUEL_N2 = 15;
const MOTOR_N2 = 24;

/**
 * Turbofans under FADEC control: ENG MODE selector and one MASTER switch per engine (`masters`, control
 * ids in engine order), automatic start with bleed air (or a manual one, see `startButtons`), N1 from
 * the thrust lever (or the autothrust).
 */
export function fadecEngines(masters: string[], settings: EngineStartSettings = {}): SystemModule<'engStart'> {
  const m = (s: S) => s.sys.engStart!;
  const manual = settings.startButtons;
  const sel = settings.selector;
  /** Turns the multi-position selector to `knob` (its mode follows). */
  const turn = (s: S, knob: number) => {
    const st = m(s);
    st.knob = clamp(knob, 0, sel!.modes.length - 1);
    st.mode = sel!.modes[st.knob];
  };
  /** The selector position nearest its rest position that gives `mode` (after a lesson set the mode). */
  const knobFor = (mode: number) =>
    sel!.modes.map((md, i) => [md, i]).filter(([md]) => md === mode).sort((a, b) => Math.abs(a[1] - sel!.rest) - Math.abs(b[1] - sel!.rest))[0]?.[1] ?? sel!.rest;
  const selectorActions: ControlAction = sel
    ? {
        click: (s) => {
          const k = m(s).knob ?? sel.rest;
          if (k >= sel.modes.length - 1) return `The selector is at ${sel.names[k]}, its last position clockwise: right-click to turn it back.`;
          turn(s, k + 1);
        },
        rclick: (s) => {
          const k = m(s).knob ?? sel.rest;
          if (k <= 0) return `The selector is at ${sel.names[k]}, its last position: left-click to turn it back.`;
          turn(s, k - 1);
        },
        wheel: (s, a) => turn(s, (m(s).knob ?? sel.rest) + (a.dir ?? 1)),
      }
    : {
        click: (s) => {
          if (m(s).mode === 2) return 'The selector is at IGN/START, its last position: right-click to turn it back to NORM.';
          m(s).mode += 1;
        },
        rclick: (s) => {
          if (m(s).mode === 0) return 'The selector is at CRANK, its first position: left-click to turn it to NORM.';
          m(s).mode -= 1;
        },
        wheel: (s, a) => void (m(s).mode = clamp(m(s).mode + (a.dir ?? 1), 0, 2)),
      };
  // Left-click: ON; right-click: OFF (switches and levers).
  const master = (i: number): ControlAction => ({
    rclick: (s) => {
      if (!s.eng[i].runStop) return 'Already OFF: left-click to set it ON.';
      s.eng[i].runStop = false;
    },
    click: (s) => {
      const e = s.eng[i];
      if (e.runStop) return 'Already ON: right-click to set it OFF (shuts the engine down).';
      e.runStop = true;
      if (e.running) return;
      if (manual) {
        if (!m(s).valve![i]) return 'Fuel lever ON, but the engine is not turning: open its start valve first (START pushbutton) and wait for N2 above 15 %.';
        if (e.n2 < FUEL_N2) return 'Fuel lever ON early: the engine lights up when the starter has it above 15 % N2.';
        e.starting = true;
        return;
      }
      if (m(s).mode !== 2) return 'Master ON, but nothing happens: the ENG MODE selector must be at IGN/START for an automatic start.';
      if (!bleedAvailable(s, i)) return 'No bleed air for the starter: start the APU and switch the APU BLEED on (or run the other engine).';
      e.starting = true;
    },
  });
  const startButton = (i: number): ControlAction => ({
    click: (s) => {
      const v = m(s).valve!;
      if (v[i]) {
        v[i] = false;
        return;
      }
      if (s.eng[i].running) return 'The engine is already running.';
      if (m(s).mode !== 2) return 'The start selector must be at START first.';
      if (!bleedAvailable(s, i)) return 'No bleed air for the starter: start the APU and switch the APU BLEED on (or run the other engine).';
      v[i] = true;
    },
  });
  return {
    name: 'FADEC engines',
    key: 'engStart',
    settings,
    init: (): EngStartState => ({
      mode: sel ? sel.modes[sel.rest] : 1,
      ...(sel ? { knob: sel.rest } : {}),
      ...(manual ? { valve: masters.map(() => false) } : {}),
    }),
    patched(s) {
      // A lesson step set the mode: turn the selector to a position with that mode.
      if (sel && sel.modes[m(s).knob ?? sel.rest] !== m(s).mode) m(s).knob = knobFor(m(s).mode);
    },
    actions: {
      'eng.mode': selectorActions,
      ...Object.fromEntries(masters.map((id, i) => [id, master(i)])),
      ...Object.fromEntries((manual ?? []).map((id, i) => [id, startButton(i)])),
    },
    tick(s, dt) {
      const valve = m(s).valve;
      s.eng.forEach((e, i) => {
        const lv = leverOf(s, i);
        if (valve?.[i]) {
          // Manual start: the starter turns the engine until it lights up (fuel lever ON from 15 % N2).
          if (e.running || e.n2 >= 50) valve[i] = false;
          else if (!e.starting && bleedAvailable(s, i)) {
            e.n2 = Math.min(e.n2 + 1.6 * dt, MOTOR_N2);
            e.n1 = Math.max(0, (e.n2 - 10) * 0.4);
            if (e.runStop && e.n2 >= FUEL_N2) e.starting = true;
          }
        }
        if (e.starting) {
          if (!e.runStop || (!bleedAvailable(s, i) && e.n2 < 30)) {
            e.starting = false;
          } else {
            // Starter to ~16 % N2, ignition, then light-up and acceleration to idle (~59 % N2).
            e.n2 = Math.min(e.n2 + (e.n2 < 16 ? 1.6 : e.n2 < 25 ? 1.4 : 2.0) * dt, 59);
            e.ign = e.n2 >= 16 && e.n2 < 50;
            if (e.n2 >= 22) e.itt = approach(e.itt, e.n2 < 50 ? 640 : 560, 30 * dt);
            e.n1 = Math.max(0, (e.n2 - 10) * 0.4);
            if (e.n2 >= 58.5) {
              e.running = true;
              e.starting = false;
              e.ign = false;
            }
          }
        } else if (e.running) {
          if (!e.runStop) e.running = false;
          else {
            const n1 = commandN1(s, lv);
            e.n1 = approach(e.n1, n1, (n1 > e.n1 ? 7 : 9) * dt);
            e.n2 = approach(e.n2, 59 + (e.n1 - IDLE_N1) * 0.52, 8 * dt);
            e.itt = approach(e.itt, 420 + (e.n1 - IDLE_N1) * 5.4, 40 * dt);
          }
        }
        // (An open start valve keeps the engine motoring: see above.)
        if (!e.running && !e.starting && !(valve?.[i] && bleedAvailable(s, i))) {
          e.n1 = approach(e.n1, 0, 2 * dt);
          e.n2 = approach(e.n2, 0, 2.5 * dt);
          e.itt = approach(e.itt, 25, 10 * dt);
          e.ign = false;
        }
      });
    },
    preset(s, id) {
      if (id !== 'gate') {
        m(s).mode = 1;
        if (sel) m(s).knob = knobFor(1);
      }
      const v = m(s).valve;
      if (v) v.fill(false);
    },
  };
}

// ───────────────────────────── flight guidance ─────────────────────────────

/** Autothrust arming / activation from the levers, takeoff and climb mode changes, ILS autotune, FMS phase. */
export function airbusGuidance(): SystemModule {
  return {
    name: 'Airbus flight guidance',
    tick(s) {
      const f = s.flight;
      const g = s.fgc;
      const lv = Math.max(...s.levers);
      if (f.onGround) {
        if (lv >= FLX && s.eng.every((e) => e.running)) {
          if (g.fd && g.athr === 'OFF') g.athr = 'ARMED';
          if (g.fd && g.vert !== 'TO') {
            g.vert = 'TO';
            g.lat = 'TO';
          }
          if (g.fd && g.latArmed == null && planLegs(s.fms.act as FmsState['act']).length > 1) g.latArmed = 'NAV';
          if (mcduOf(s.fms).phase === 'PREFLIGHT') mcduOf(s.fms).phase = 'TAKEOFF';
        }
      } else {
        if (g.athr === 'ARMED' && s.levers.every((t) => t === CL)) g.athr = 'ACTIVE';
        if (g.athr === 'ACTIVE' && lv > CL) g.athr = 'ARMED';
        // Both levers at IDLE switch the autothrust off.
        if (g.athr === 'ACTIVE' && lv <= IDLE) g.athr = 'OFF';
        // RWY → NAV after liftoff, SRS → CLB at the acceleration altitude.
        if (g.lat === 'TO' && f.agl > 30 && g.latArmed === 'NAV') {
          g.lat = 'NAV';
          g.latArmed = null;
        }
        if (g.vert === 'TO' && f.agl > 1500 && g.altSel > f.alt + 250) {
          g.vert = 'FLC';
          g.vnav = true;
          g.vertManaged = true;
        }
      }

      // ILS autotune from the flight plan (unless entered manually on RAD NAV).
      if (!mcduOf(s.fms).lsManual) {
        const app = approachOf(s.fms.act as FmsState['act']);
        const rw = app && s.fms.act.dest ? findAirport(s.fms.act.dest)?.runways.find((r) => r.id === app.runway) : undefined;
        if (rw?.ils && s.fms.nav1 !== rw.ils.freq) s.fms.nav1 = rw.ils.freq;
        if (rw?.ils) g.crs1 = rw.ils.course;
      }

      // FMS flight phase.
      const p = mcduOf(s.fms);
      const crz = s.fms.crzAlt ?? 0;
      const dest = s.fms.act.dest ? findAirport(s.fms.act.dest) : undefined;
      if (!f.onGround) {
        if (p.phase === 'PREFLIGHT' || p.phase === 'TAKEOFF') {
          if (f.agl > 1500) p.phase = 'CLIMB';
        } else if (p.phase === 'CLIMB' && crz && f.alt > crz - 300) p.phase = 'CRUISE';
        else if ((p.phase === 'CLIMB' || p.phase === 'CRUISE') && f.vs < -500 && (!crz || f.alt < crz - 1000)) p.phase = 'DESCENT';
        if (p.phase === 'DESCENT' && (s.flaps > 0 || (dest && distanceNm(f, dest) < 15))) p.phase = 'APPROACH';
      } else if ((p.phase === 'APPROACH' || p.phase === 'DESCENT') && f.ias < 40) p.phase = 'DONE';
    },
  };
}

// ───────────────────────────── ECAM ─────────────────────────────

function autoSdPage(s: SimState): SdPage {
  const f = s.flight;
  const a = abSys(s);
  if (s.eng.some((e) => e.starting) || (a.engStart.mode === 2 && f.onGround && !s.eng.every((e) => e.running))) return 'ENG';
  if (a.apu.starting || (a.apu.avail && a.apu.n < 99.5)) return 'APU';
  if (f.onGround) return s.eng.some((e) => e.running) ? 'WHEEL' : 'DOOR';
  if (s.gear === 'DOWN' && f.agl < 16000 && mcduOf(s.fms).phase === 'APPROACH') return 'WHEEL';
  return 'CRZ';
}

const PAGES: SdPage[] = ['ENG', 'APU', 'WHEEL', 'DOOR', 'ELEC', 'FUEL', 'BLEED', 'FCTL', 'HYD', 'STS'];

/** ECAM: system display pages (automatic, or chosen on the ECAM panel), master caution, T.O CONFIG, RETARD. */
export function ecam(extra: SdPage[] = []): SystemModule<'ecam'> {
  const e = (s: S) => s.sys.ecam!;
  const page = (p: SdPage): ControlAction => ({
    click: (s) => {
      if (e(s).manual && e(s).page === p) e(s).manual = false;
      else {
        e(s).page = p;
        e(s).manual = true;
      }
    },
  });
  const clear: ControlAction = { click: (s) => void (e(s).masterCaution = false) };
  return {
    name: 'ECAM',
    key: 'ecam',
    init: (): EcamState => ({ page: 'DOOR', manual: false, masterCaution: false, retarded: false }),
    actions: {
      ...Object.fromEntries([...PAGES, ...extra].map((p) => [`ecam.${p.toLowerCase()}`, page(p)])),
      'ecam.to_config': {
        click: (s) => {
          const bad = toConfigProblem(s as SimState);
          if (bad) {
            e(s).masterCaution = true;
            return `T.O CONFIG: ${bad}`;
          }
          return 'T.O CONFIG NORMAL.';
        },
      },
      'ecam.clr': clear,
      'warn.master_caution': clear,
      'warn.master_warning': clear,
    },
    tick(s) {
      const f = s.flight;
      const a = e(s);
      // Lower ECAM automatic page.
      if (!a.manual) a.page = autoSdPage(s as SimState);
      if (mcduOf(s.fms).phase !== 'PREFLIGHT' && a.manual && f.onGround && f.gs > 40) a.manual = false;
      // "RETARD" reminder before touchdown.
      if (!f.onGround && f.agl < 15 && f.vs < 0 && s.levers.some((t) => t > IDLE)) a.retarded = true;
    },
    touchdown: (s) => void (e(s).retarded = false),
  };
}
