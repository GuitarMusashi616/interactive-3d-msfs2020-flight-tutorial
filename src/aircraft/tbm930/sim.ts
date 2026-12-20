/**
 * Daher TBM 930 model: cockpit control actions, the PT6A turboprop and its single power lever, the
 * electrics, speeds. Approximate EXAMPLE values for a trainer, not TBM 930 performance data.
 *
 * In this model an engine's `n1` is its torque (%) and `n2` its gas generator speed (Ng %), so the
 * shared flight model (which works on `n1`) flies on torque.
 */
import { cabin } from '../../systems/cabin';
import { approachOf, planLegs } from '../../fms/plan';
import type { PerfTables } from '../../fms/perf';
import type { FmsState } from '../../fms/types';
import { gtcBugs, gtcOf } from './gtc';
import { bearingDeg, distanceNm, findAirport } from '../../sim/navdb';
import { type RouteInfo } from '../../sim/route';
import { pointBefore, standardLegs } from '../../sim/routeplan';
import type { AircraftModel, PresetId } from '../../sim/model';
import { buildSystems, withSystemActions, type SourceElecState, type SystemModule, type Pt6State } from '../../systems';
import { movingMap, zoomMap, type MapSettings } from '../../systems/map';
import { sel3 } from '../../systems/lights';
import { navMessage } from '../../sim/lnav';
import { nextDetent, thrustFor } from '../../sim/flying';
import { approach, clamp, fdOn, leverOf, setLat, setLevers, setVert, latch, onOff, wrap360, type ControlAction, type S, type SimState } from '../../sim/state';
import { TBM930_PROFILE, TBM_DETENTS, TBM_FLT_IDLE } from './profile';

type St = SimState | S;

// ───────────────────────────── power lever ─────────────────────────────

/** Power lever: CUT OFF, LO IDLE, HI IDLE (start gate, propeller feathered), FLT IDLE, CRZ, MAX. */
const MAX_LEVER = TBM_DETENTS.length - 1;
/** Torque (%) at FLT IDLE, CRZ and MAX; in between it changes evenly. */
export const TBM_TORQUE = [8, 85, 100];
export function leverTorque(v: number) {
  if (v < TBM_FLT_IDLE) return 2;
  const x = v - TBM_FLT_IDLE;
  const i = Math.min(Math.floor(x), TBM_TORQUE.length - 2);
  return TBM_TORQUE[i] + (TBM_TORQUE[i + 1] - TBM_TORQUE[i]) * (x - i);
}
/** Fuel reaches the engine from LO IDLE up. */
export const fuelOn = (v: number) => v >= 1;

const powerLever: ControlAction = {
  click: (s) => void (s.levers[0] = nextDetent(s.levers[0], 1, 0, MAX_LEVER)),
  rclick: (s) => {
    if (!s.flight.onGround && s.levers[0] <= TBM_FLT_IDLE) return 'In flight the power lever stays in the power range (FLT IDLE and up).';
    s.levers[0] = nextDetent(s.levers[0], -1, 0, MAX_LEVER);
  },
  wheel: (s, a) => {
    const min = s.flight.onGround ? 0 : TBM_FLT_IDLE;
    const v = s.levers[0];
    s.levers[0] = a.shift && v >= TBM_FLT_IDLE ? clamp(Math.round((v + (a.dir ?? 1) * 0.1) * 20) / 20, min, MAX_LEVER) : nextDetent(v, a.dir ?? 1, min, MAX_LEVER);
  },
};

// ───────────────────────────── electrics ─────────────────────────────

const elec = (s: St) => s.sys.srcElec!;
/** Main bus powered: the crash lever up and the battery (SOURCE BATT), a ground power unit, or the running engine's generator. */
export function busOn(s: St): boolean {
  const e = s.sys.srcElec;
  if (!e?.crashBar) return false;
  return e.source === 1 || (e.source === 2 && e.gpuAvail) || (e.gen > 0 && s.eng[0].running);
}

/** Crash lever, SOURCE (OFF / BATT / GPU) and GENERATOR (OFF / MAIN / ST-BY). */
function sourceElectrics(): SystemModule<'srcElec'> {
  return {
    name: 'TBM electrics',
    key: 'srcElec',
    init: (): SourceElecState => ({ crashBar: false, source: 0, gen: 0, gpuAvail: false }),
    actions: {
      'elec.crash_bar': {
        click: (s) => {
          const e = elec(s);
          e.crashBar = !e.crashBar;
          // Down, it cuts the battery and the generators (the switches go to OFF with it).
          if (!e.crashBar) Object.assign(e, { source: 0, gen: 0 });
        },
      },
      'elec.source': sel3((s) => elec(s).source, (s, v) => {
        if (!elec(s).crashBar && v > 0) return;
        elec(s).source = v;
      }),
      'elec.generator': sel3((s) => elec(s).gen, (s, v) => {
        if (!elec(s).crashBar && v > 0) return;
        elec(s).gen = v;
      }),
    },
    tick(s) {
      const e = elec(s);
      if (e.gpuAvail && (s.flight.gs > 2 || !s.flight.onGround)) e.gpuAvail = false;
    },
  };
}

// ───────────────────────────── engine ─────────────────────────────

const tp = (s: St) => s.sys.pt6!;

/**
 * AUX BP and IGNITION: the values are 0 OFF, 1 AUTO, 2 ON, but in the cockpit the switch reads, bottom to
 * top, OFF, ON, AUTO (TBM930_interior.xml: STATE_AUTO 0, STATE_ON 1, STATE_OFF 2, top to bottom).
 * Positions here count from the bottom: a click moves the switch up one position, as on the other selectors.
 */
const OFF_ON_AUTO = [0, 2, 1];
export const offOnAutoPos = (v: number) => OFF_ON_AUTO[v] ?? 0;
const offOnAuto = (get: (s: S) => number, put: (s: S, v: number) => void) =>
  sel3((s) => offOnAutoPos(get(s)), (s, p) => put(s, OFF_ON_AUTO[p]));

/** STARTER: ON (up, held until the start ends), OFF, ABORT (down, springs back to OFF). */
function startOn(s: S): string | void {
  const t = tp(s);
  const e = s.eng[0];
  if (t.starter) return 'The STARTER is already ON: it drops back to OFF by itself at 52 % Ng (right-click: ABORT).';
  if (!busOn(s)) return 'No electrical power: crash lever UP and SOURCE to BATT first.';
  if (e.running) return 'The engine is already running.';
  if (t.auxBp === 0) return 'Turn the AUX BP (auxiliary fuel pump) ON before the start: the engine needs fuel pressure.';
  t.starter = true;
  t.abortUntil = undefined;
  e.starting = true;
}
function startAbort(s: S): string | void {
  const t = tp(s);
  const e = s.eng[0];
  t.abortUntil = s.t + 1;
  if (!t.starter) return;
  t.starter = false;
  if (!e.running) e.starting = false;
  return 'STARTER ABORT: start aborted.';
}

/** The PT6A-66D: starter, ignition, fuel (from the power lever), propeller. */
function pt6Engine(): SystemModule<'pt6'> {
  return {
    name: 'PT6A engine',
    key: 'pt6',
    init: (): Pt6State => ({ starter: false, ignition: 1, auxBp: 0, fuelAuto: false, inertSep: false, apTrims: false, bleed: 0, np: 0, ff: 0 }),
    actions: {
      'eng.starter': {
        click: startOn,
        rclick: startAbort,
        wheel: (s, a) => ((a.dir ?? 1) > 0 ? startOn(s) : startAbort(s)),
      },
      'eng.ignition': offOnAuto((s) => tp(s).ignition, (s, v) => void (tp(s).ignition = v)),
      'fuel.aux_bp': offOnAuto((s) => tp(s).auxBp, (s, v) => void (tp(s).auxBp = v)),
      'fuel.selector': onOff((s) => tp(s).fuelAuto, (s, v) => (tp(s).fuelAuto = v)),
      'ice.inert_sep': onOff((s) => tp(s).inertSep, (s, v) => (tp(s).inertSep = v)),
      'ap.trims': onOff((s) => tp(s).apTrims, (s, v) => (tp(s).apTrims = v)),
      'air.bleed': sel3((s) => tp(s).bleed, (s, v) => void (tp(s).bleed = v)),
    },
    tick(s, dt) {
      const t = tp(s);
      const e = s.eng[0];
      const lever = leverOf(s, 0);
      const fuel = fuelOn(lever);
      e.runStop = fuelOn(lever);
      // The igniters fire during a start (AUTO or ON), and always with ON.
      e.ign = t.ignition === 2 || (t.ignition === 1 && e.starting);
      if (!busOn(s) && t.starter) {
        t.starter = false;
        if (!e.running) e.starting = false;
      }
      if (e.starting) {
        // The starter turns the gas generator; fuel from 13 % Ng lights it (with the igniters), and the
        // starter drops out at 52 % Ng.
        const lit = fuel && e.n2 >= 13 && (e.ign || e.itt > 300);
        const goal = lit ? 53 : 24;
        e.n2 = approach(e.n2, goal, (lit ? 2.6 : e.n2 < 13 ? 3.2 : 1.2) * dt);
        if (lit) e.itt = approach(e.itt, e.n2 < 35 ? 720 : 600, (e.n2 < 35 ? 70 : 25) * dt);
        else e.itt = approach(e.itt, 15, 4 * dt);
        e.n1 = e.n2 * 0.05;
        if (lit && e.n2 >= 52) {
          e.running = true;
          e.starting = false;
          t.starter = false;
        }
      } else if (e.running) {
        if (!fuel) e.running = false;
        else {
          const trq = leverTorque(lever);
          const ngGoal = lever < 2 ? 52 : Math.max(66, 66 + (trq - 8) * 0.34);
          e.n2 = approach(e.n2, ngGoal, 6 * dt);
          e.n1 = approach(e.n1, lever < TBM_FLT_IDLE ? 2 : trq, 12 * dt);
          e.itt = approach(e.itt, (lever < 2 ? 500 : 560) + e.n1 * 2.3, 30 * dt);
        }
      }
      if (!e.running && !e.starting) {
        e.n1 = approach(e.n1, 0, 3 * dt);
        e.n2 = approach(e.n2, 0, 2.5 * dt);
        e.itt = approach(e.itt, 15, 10 * dt);
      }
      // Propeller: feathered in the start gate, governed at 2,000 rpm with power.
      const feathered = lever < TBM_FLT_IDLE;
      const npGoal = e.running || e.starting ? (feathered ? 900 * (e.n2 / 66) : Math.min(2000, 1650 + e.n1 * 8)) : 0;
      t.np = approach(t.np, npGoal, 400 * dt);
      t.ff = e.running ? 9 + e.n1 * 0.55 : e.starting && e.itt > 300 ? 12 : 0;
      // The TBM has no wing inspection lights here, and the lights follow the bus.
      s.lights.wing = false;
    },
    patched(s) {
      // A lesson step that says "running": the propeller and fuel flow come with it.
      const t = tp(s);
      const e = s.eng[0];
      // A step that put the power lever in CUT OFF: the engine stops (the tick would do it a moment later).
      if (e.running && !fuelOn(leverOf(s, 0))) Object.assign(e, { running: false, starting: false, runStop: false });
      if (s.eng[0].running) {
        t.starter = false;
        if (t.np < 900) t.np = leverOf(s, 0) < TBM_FLT_IDLE ? 900 : 1700;
      }
    },
  };
}

// ───────────────────────────── map ─────────────────────────────

/** The MFD map: range on the GTC's lower knob, orientation on an MFD softkey. */
export const TBM_MAP: MapSettings = {
  ranges: [2, 5, 10, 20, 50, 100, 200],
  formats: ['HDG UP', 'NORTH UP'],
  initial: { range: 0, format: 0 },
  autoRange: true,
  overlays: true,
  rangeControl: 'gtc.map_range',
  formatControl: 'mfd.map_orient',
  formatCycles: true,
};

/** The TBM's systems, in tick order. */
const SYSTEMS = buildSystems([sourceElectrics(), pt6Engine(), movingMap(TBM_MAP), cabin()]);

// ───────────────────────────── speeds ─────────────────────────────

/**
 * EXAMPLE speeds from a made-up linear fit (weights in lb), NOT TBM performance data: takeoff "V1" is
 * the rotation speed VR (a single has no V1), "V2" is VX; landing VLS is VREF.
 */
export const TBM_PERF: PerfTables = {
  takeoff: { v1: { ref: 7000, at: 88, per: 0.004 }, vr: 0, v2: 12 },
  landing: { vls: { ref: 6500, at: 80, per: 0.005 }, vapp: 5 },
  trip: [120, 1.35],
};

export function tbmVspeeds(s: SimState) {
  const g = gtcOf(s.fms);
  const b = gtcBugs(s.fms, s.flight.fuelLb, TBM_PERF);
  return { b, toSet: g.toBugs, appSet: g.appBugs };
}

// ───────────────────────────── cockpit controls ─────────────────────────────

const FLAP_STEPS = [0, 10, 34] as const;
const flapIndex = (v: number) => Math.max(0, FLAP_STEPS.indexOf(v as 0 | 10 | 34));

/** The landing / taxi light switch: OFF, TAXI, LDG. */
const lightPos = (s: S) => (s.lights.landing ? 2 : s.lights.taxi ? 1 : 0);
const setLightPos = (s: S, v: number) => {
  s.lights.taxi = v === 1;
  s.lights.landing = v === 2;
};

const ACTIONS: Record<string, ControlAction> = {
  throttle_l: powerLever,
  'lights.nav': onOff((s) => s.lights.nav, (s, v) => (s.lights.nav = v)),
  strobe_lights: onOff((s) => s.lights.strobe, (s, v) => (s.lights.strobe = v)),
  'lights.taxi_ldg': sel3(lightPos, setLightPos),
  'ice.pitot_l': onOff((s) => s.pitot[0], (s, v) => (s.pitot[0] = v)),
  'ice.pitot_r': onOff((s) => s.pitot[1], (s, v) => (s.pitot[1] = v)),
  flaps_lever: {
    click: (s) => void (s.flaps = FLAP_STEPS[Math.min(flapIndex(s.flaps) + 1, 2)]),
    rclick: (s) => void (s.flaps = FLAP_STEPS[Math.max(flapIndex(s.flaps) - 1, 0)]),
    wheel: (s, a) => void (s.flaps = FLAP_STEPS[clamp(flapIndex(s.flaps) - (a.dir ?? 1), 0, 2)]),
  },
  // Left-click: lever UP; right-click: lever DOWN (the trainer's rule for levers).
  gear_lever: {
    click: (s) => {
      if (s.gear === 'UP') return 'The gear lever is already UP: right-click to put the gear down.';
      if (s.flight.onGround) return 'The gear lever is locked down on the ground (squat switch).';
      s.gear = 'UP';
    },
    rclick: (s) => {
      if (s.gear === 'DOWN') return 'The gear lever is already DOWN: left-click to raise the gear.';
      s.gear = 'DOWN';
    },
  },
  parking_brake: onOff((s) => s.parkBrake, (s, v) => (s.parkBrake = v)),
  trim_switch: { click: (s) => void (s.trim = 'TO') },
  // Clicking a yoke hides or shows it (as in the simulator); it is flown with the keyboard or the flight pad.
  yoke_hider_l: { click: (s) => void (s.yokeHidden[0] = !s.yokeHidden[0]) },
  yoke_hider_r: { click: (s) => void (s.yokeHidden[1] = !s.yokeHidden[1]) },
  // MFD softkeys: map range, one step closer or further (the GTC's lower knob does the same).
  'mfd.range_in': { click: (s) => zoomMap(s, -1) },
  'mfd.range_out': { click: (s) => zoomMap(s, 1) },
  // Autopilot (GMC 710)
  'ap.fd1': {
    click: (s) => {
      s.fgc.fd = !s.fgc.fd;
      if (!s.fgc.fd) s.fgc.ap = false;
      else if (s.flight.onGround) {
        s.fgc.lat = 'TO';
        s.fgc.vert = 'TO';
      }
    },
  },
  'ap.hdg': { click: (s) => setLat(s, s.fgc.lat === 'HDG' ? 'ROL' : 'HDG') },
  hdg_knob: {
    click: (s) => void (s.fgc.hdgBug = wrap360(s.flight.hdg)),
    wheel: (s, a) => void (s.fgc.hdgBug = wrap360(s.fgc.hdgBug + (a.dir ?? 1) * (a.fast ? 10 : 1))),
  },
  'ap.nav': {
    click: (s) => {
      if (s.fgc.lat === 'NAV' || s.fgc.latArmed === 'NAV') {
        s.fgc.latArmed = null;
        return setLat(s, 'ROL');
      }
      if (s.fgc.navSource === 'LOC1') {
        fdOn(s);
        s.fgc.latArmed = 'LOC';
        return;
      }
      if (planLegs(s.fms.act as FmsState['act']).length < 2) return 'No active flight plan: NAV has nothing to follow.';
      setLat(s, 'NAV');
      return navMessage(s);
    },
  },
  'ap.alt_knob': { wheel: (s, a) => void (s.fgc.altSel = clamp(s.fgc.altSel + (a.dir ?? 1) * (a.fast ? 1000 : 100), 0, TBM930_PROFILE.maxCruiseAlt)) },
  'ap.alt': { click: (s) => setVert(s, 'ALT') },
  'ap.flc': { click: (s) => setVert(s, s.fgc.vert === 'FLC' ? 'PIT' : 'FLC') },
  'ap.vs': { click: (s) => setVert(s, s.fgc.vert === 'VS' ? 'PIT' : 'VS') },
  /** The UP / DN wheel: vertical speed in VS, the speed reference in FLC. */
  'ap.vs_wheel': {
    click: (s, a) => nudge(s, /_DN$/.test(a.node) ? -1 : 1),
    wheel: (s, a) => nudge(s, a.dir ?? 1),
  },
  'ap.vnav': {
    click: (s) => {
      s.fgc.vnav = !s.fgc.vnav;
      fdOn(s);
    },
  },
  'ap.ap_engage': {
    click: (s) => {
      if (!tp(s).apTrims) return 'The AP / TRIMS switch (overhead) is OFF: the autopilot cannot engage.';
      if (s.flight.onGround) return 'The autopilot cannot be engaged on the ground.';
      s.fgc.ap = !s.fgc.ap;
      if (s.fgc.ap) {
        fdOn(s);
        s.fgc.yd = true;
        if (s.fgc.lat === 'TO') s.fgc.lat = 'ROL';
        if (s.fgc.vert === 'TO') setVert(s, 'PIT');
      } else s.fgc.apDiscAt = s.t;
    },
  },
  'ap.yd': {
    click: (s) => {
      if (!tp(s).apTrims && !s.fgc.yd) return 'The AP / TRIMS switch (overhead) is OFF.';
      s.fgc.yd = !s.fgc.yd;
      if (!s.fgc.yd && s.fgc.ap) {
        s.fgc.ap = false;
        s.fgc.apDiscAt = s.t;
      }
    },
  },
  /** LVL: the blue button brings the wings and the flight path level, with the autopilot. */
  'ap.lvl': {
    click: (s) => {
      if (!tp(s).apTrims) return 'The AP / TRIMS switch (overhead) is OFF.';
      if (s.flight.onGround) return 'LVL works in flight only.';
      Object.assign(s.fgc, { ap: true, yd: true, lat: 'ROL', latArmed: null });
      setVert(s, 'VS');
      s.fgc.vsTarget = 0;
      return 'LVL: wings level, vertical speed 0.';
    },
  },
  'ap.ap_disc': {
    click: (s) => {
      if (s.fgc.ap) s.fgc.apDiscAt = s.t;
      s.fgc.ap = false;
      s.fgc.yd = false;
    },
  },
  'ap.appr': {
    click: (s) => {
      if (s.fgc.appr) {
        s.fgc.appr = false;
        s.fgc.latArmed = null;
        s.fgc.vertArmed = s.fgc.vertArmed.filter((m) => m !== 'GS');
        if (s.fgc.lat === 'LOC') s.fgc.lat = 'ROL';
        if (s.fgc.vert === 'GS') setVert(s, 'ALT');
        return;
      }
      if (s.fgc.navSource !== 'LOC1') return 'APR (ILS) needs the CDI on LOC1: press the NAV SRC softkey under the PFD (GPS approaches are not simulated in this trainer).';
      fdOn(s);
      s.fgc.appr = true;
      if (s.fgc.lat !== 'LOC') s.fgc.latArmed = 'LOC';
      if (!s.fgc.vertArmed.includes('GS')) s.fgc.vertArmed.push('GS');
    },
  },
  'ap.bank': latch((s) => s.fgc.bank, (s, v) => (s.fgc.bank = v)),
  'ap.baro_knob': {
    click: (s) => void (s.fgc.baroStd = !s.fgc.baroStd),
    wheel: (s, a) => {
      s.fgc.baroStd = false;
      s.fgc.baro = Math.round((s.fgc.baro + (a.dir ?? 1) * 0.01) * 100) / 100;
    },
  },
  'ap.crs1_knob': {
    click: (s) => {
      const legs = planLegs(s.fms.act as FmsState['act']);
      const to = legs[s.fms.activeLeg];
      if (to) s.fgc.crs1 = wrap360(bearingDeg(s.flight, to));
    },
    wheel: (s, a) => void (s.fgc.crs1 = wrap360(s.fgc.crs1 + (a.dir ?? 1) * (a.fast ? 10 : 1))),
  },
  /** PFD softkey: the CDI source, FMS (GPS) or LOC1. */
  'pfd.nav_src': {
    click: (s) => {
      s.fgc.navSource = s.fgc.navSource === 'FMS' ? 'LOC1' : 'FMS';
      if (s.fgc.navSource === 'LOC1') {
        const app = approachOf(s.fms.act as FmsState['act']);
        const rw = app && findAirport(s.fms.act.dest!)?.runways.find((r) => r.id === app.runway);
        if (rw?.ils) s.fgc.crs1 = rw.ils.course;
        // NAV keeps flying the approach fixes; the localizer is captured when the aircraft comes onto it.
        if (s.fgc.lat === 'NAV') s.fgc.latArmed = 'LOC';
      } else if (s.fgc.lat === 'LOC' || s.fgc.latArmed === 'LOC') {
        s.fgc.latArmed = null;
        if (s.fgc.lat === 'LOC') s.fgc.lat = 'ROL';
      }
    },
  },
};

/**
 * Where the TBM's approach lesson starts: before the first fix of the approach that has an altitude constraint
 * (the IAF / IF, "where the altitude limits start"), at least ~14 NM along the plan from the runway, so NAV
 * flies a few approach fixes before the localizer. Null when the plan has no constrained approach fix.
 */
export function approachStart(r: RouteInfo) {
  const legs = standardLegs(r);
  const rw = legs.findIndex((l) => l.src === 'dest' || l.ident === `RW${r.arrRwy.id}`);
  const end = rw > 0 ? rw : legs.length;
  let i = legs.findIndex((l, k) => k < end && l.src === 'app' && !!l.alt && !l.pseudo);
  if (i < 1) i = legs.findIndex((l) => l.ident === r.cf);
  if (i < 1) return null;
  let along = 0;
  for (let k = i + 1; k < end; k++) along += distanceNm(legs[k - 1], legs[k]);
  const p = pointBefore(legs, legs[i].ident, Math.max(4, 14 - along));
  const alt = Math.max(r.cfAlt, Math.round((legs[i].alt?.ft ?? r.cfAlt) / 100) * 100);
  return { ...p, alt };
}

function nudge(s: S, dir: number) {
  if (s.fgc.vert === 'FLC') s.fgc.spd = clamp(s.fgc.spd + dir, 80, 266);
  else s.fgc.vsTarget = clamp(s.fgc.vsTarget + dir * 100, -4000, 4000);
}

/** Puts the power lever where it holds the present speed at this climb rate. */
function trim(s: S, vs: number) {
  const trq = thrustFor(TBM, s, vs);
  let v = TBM_FLT_IDLE;
  while (v < MAX_LEVER && leverTorque(v) < trq) v = Math.round((v + 0.05) * 20) / 20;
  setLevers(s, v);
  if (s.eng[0].running) s.eng[0].n1 = leverTorque(v);
}

export const TBM: AircraftModel = {
  id: 'tbm930',
  sys: SYSTEMS,
  actions: withSystemActions(ACTIONS, SYSTEMS),
  powerLeft: (s) => busOn(s),
  powerAvionics: (s) => busOn(s),
  powerLamps: (s) => busOn(s),
  vspeeds(s) {
    const { b, toSet, appSet } = tbmVspeeds(s);
    return { v1: b.vr, vr: b.vr, v2: b.vx, vapp: b.vapp, toSet, appSet };
  },
  wheelbase: 3.0,
  performance: {
    idleN1: TBM_TORQUE[0],
    climbN1: 100,
    climb: [[0, 2400], [10000, 2000], [20000, 1400], [28000, 800], [31000, 500]],
    climbSpeed: (alt) => 124 - Math.max(0, alt - 20000) * 0.001,
    glideSpeed: 120,
    glide: 15,
    extraDrag: (s) => (s.gear === 'DOWN' ? 0.35 : 0) + (s.flaps === 10 ? 0.15 : s.flaps === 34 ? 0.55 : 0),
    minSpeed: (s) => (s.flaps === 0 ? 85 : s.flaps === 10 ? 78 : 70),
    maxSpeed: 266,
  },
  pitchSpeed(s) {
    if (s.fgc.vert !== 'TO') return s.fgc.spd;
    const { b } = tbmVspeeds(s as SimState);
    return b.vx + (s.flaps === 0 ? 22 : 18);
  },
  groundForces(s, trq) {
    const running = s.eng[0].running && leverOf(s, 0) >= TBM_FLT_IDLE;
    return { drive: running ? Math.max(0, trq - TBM_TORQUE[0]) * 0.052 : 0, brake: 0 };
  },
  speedLimits(s) {
    // No autothrottle: in a lesson somebody still minds the limits (250 kt below 10,000 ft, 160 kt
    // near the destination, flap speeds, VAPP on the glideslope).
    const f = s.flight;
    const dest = s.fms.act.dest ? findAirport(s.fms.act.dest) : undefined;
    let min = s.flaps ? 80 : 100;
    let max = f.alt < 10000 ? 250 : 266;
    if (dest && distanceNm(f, dest) < 30 && f.alt < 10000) max = 160;
    if (s.flaps === 10 || s.fgc.lat === 'LOC') max = Math.min(max, 150);
    if (s.flaps === 34 || s.fgc.vert === 'GS') {
      // The floor stays below VAPP, so the power lever can bring the speed onto it.
      const vapp = tbmVspeeds(s as SimState).b.vapp;
      max = Math.min(max, vapp);
      min = Math.min(min, Math.max(vapp - 10, TBM.performance.minSpeed(s) + 5));
    }
    return [min, Math.max(min, max)];
  },
  touchdown() {},
  preset(d, id: PresetId, r: RouteInfo) {
    const f = d.flight;
    switch (id) {
      case 'gate':
        // Cold & dark: the power lever in CUT OFF, a ground power unit at the stand.
        setLevers(d, 0);
        d.sys.srcElec!.gpuAvail = true;
        break;
      case 'runway':
        d.sys.srcElec!.gpuAvail = false;
        break;
      case 'climb':
        d.flaps = 0;
        setLevers(d, MAX_LEVER);
        d.fgc.spd = 124;
        break;
      case 'cruise':
        d.flaps = 0;
        setLevers(d, MAX_LEVER);
        f.ias = 160;
        d.fgc.yd = true;
        d.fgc.spd = 124;
        break;
      case 'descent':
        setLevers(d, TBM_FLT_IDLE + 0.4);
        f.ias = 190;
        d.fgc.yd = true;
        d.fgc.spd = 190;
        break;
      case 'tod':
        f.ias = 190;
        trim(d, 0);
        d.fgc.yd = true;
        d.fgc.spd = 190;
        break;
      case 'approach': {
        // On the approach's own fixes in NAV, not on radar vectors: a few NM before the first approach fix with
        // an altitude constraint, level at it, VNAV down to the approach altitude, then APR captures the ILS.
        const start = approachStart(r);
        if (start) {
          Object.assign(f, { lat: start.lat, lon: start.lon, hdg: start.hdg, alt: start.alt });
          Object.assign(d.fgc, { lat: 'NAV', latArmed: null, vert: 'ALT', holdAlt: start.alt, altSel: Math.min(start.alt, r.cfAlt), vnav: true, hdgBug: Math.round(start.hdg) % 360 || 360 });
          d.fms.activeLeg = start.legIndex;
        }
        f.ias = 150;
        d.flaps = 0;
        trim(d, 0);
        d.fgc.yd = true;
        d.fgc.navSource = 'FMS';
        break;
      }
      case 'final':
        d.flaps = 34;
        trim(d, -480);
        f.vs = -480;
        d.fgc.yd = true;
        d.fgc.navSource = 'LOC1';
        d.fgc.crs1 = r.ils.course;
        break;
      case 'rollout':
        setLevers(d, TBM_FLT_IDLE);
        break;
    }
  },
  tripFuelLb(r) {
    if (r.handmade) return 1300;
    return clamp(Math.round((500 + r.distanceNm * 1.4) / 50) * 50, 900, 1950);
  },
  burnScale: 0.67,
};
