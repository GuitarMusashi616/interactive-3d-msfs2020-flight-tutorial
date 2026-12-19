/**
 * A310-300: the Airbus family systems with the A310's weights, speeds and its own controls (EXAMPLE
 * values, not Airbus data). What fits the family is reused through settings: the electrics, APU, IRS,
 * FADEC engine model (with the A310's manual start: START pushbuttons and fuel levers), ECAM, MCDU and
 * moving map. The glareshield FCU, the thrust rating panel and the control columns are the A310's own.
 */
import type { AircraftModel } from '../../sim/model';
import type { AirbusSpec } from '../airbus/spec';
import type { PerfTables } from '../../fms/perf';
import type { FmsState } from '../../fms/types';
import { planLegs } from '../../fms/plan';
import { ilsGeometry } from '../../sim/geo';
import { navMessage } from '../../sim/lnav';
import { stickAction } from '../../sim/flying';
import { clamp, fdOn, latch, onOff, setVert, wrap360, type ControlAction, type S, type SimState } from '../../sim/state';
import { AIRBUS_ACTIONS, a320SpeedTarget, CL, IDLE, makeAirbus } from '../airbus/sim';
import { AIRBUS_ADIRS, AIRBUS_APU, AIRBUS_ND, airbusGuidance, ecam, fadecEngines } from '../airbus/systems';
import { buildSystems } from '../../systems';
import { electrical } from '../../systems/power';
import { apu } from '../../systems/apu';
import { adirs } from '../../systems/adirs';
import { airConditioning } from '../../systems/air';
import { groundSpoilers } from '../../systems/spoilers';
import { autobrake } from '../../systems/autobrake';
import { lightSelectors } from '../../systems/lights';
import { cabin } from '../../systems/cabin';
import { movingMap, type MapSettings } from '../../systems/map';
import { thrustRatingPanel } from './systems';

export const A310_SPEC: AirbusSpec = {
  zfwMin: 80,
  zfwMax: 113,
  blockMax: 49,
  maxFl: 410,
  mach: '.80',
  clb: 300,
  flexMax: 70,
  // Slats / flaps 0, 15/0 and 15/15.
  flapSpeeds: [220, 200, 180],
  guess: { tow: 140, lw: 120, apprLw: 120 },
  lesson: { zfw: 108.0, cg: 28 },

  wheelbase: 15.2,
  // A heavy twin: a little slower than the A320 low down, about 1,200 ft/min in the high twenties.
  climb: [[0, 2300], [5000, 2200], [10000, 2000], [15000, 1800], [20000, 1500], [25000, 1250], [30000, 950], [35000, 650], [39000, 350], [41000, 120]],
  refTow: 145,
  glideSpeed: 215,
  minSpeed: [165, 140, 128, 122, 115],
  maxSpeed: 360,
  block: [6.0, 0.0105, 9, 47],
  // About 6.5 t of fuel an hour in cruise with two CF6-80C2.
  burnScale: 7.0,
};

/** Speed and fuel tables (made-up linear fits; weights in tonnes): see src/fms/perf.ts. */
export const A310_PERF: PerfTables = {
  takeoff: { v1: { ref: 120, at: 128, per: 0.55 }, vr: 4, v2: 8 },
  // VLS (+5 kt at 15/20); F, S and minimum clean speed (O).
  landing: { vls: { ref: 110, at: 122, per: 0.42 }, vapp: 5, conf: { 3: 5 }, f: 1.18, s: 1.35, o: { ref: 0, at: 95, per: 0.75 } },
  // 250 kt below 10,000 ft, then 300 kt, and less in thin air (about Mach 0.80).
  climb: { low: 250, lowBelow: 10000, max: 300, from: 29000, per: 0.0044 },
  trip: [0.8, 0.0098],
  taxi: 0.4,
};

/**
 * The EHSI: the captain's EFIS control panel has a mode selector (TEST, ROSE, ARC, MAP, PLAN; TEST is not
 * simulated) and a range selector (15 to 240 NM).
 */
export const A310_ND: MapSettings = {
  ...AIRBUS_ND,
  ranges: [15, 30, 60, 120, 240],
  formats: ['ROSE', 'ARC', 'MAP', 'PLAN'],
  initial: { range: 15, format: 2 },
};

/** The A310's systems, in tick order. */
const SYSTEMS = buildSystems([
  electrical({ batteries: ['elec.bat1', 'elec.bat2', 'elec.bat3'], generators: ['elec.gen1', 'elec.gen2'] }),
  apu({ ...AIRBUS_APU, noPower: 'No electrical power: switch the batteries on first.' }),
  {
    name: 'IRS position validity',
    tick(s) {
      if (s.sys.adirs!.modes.some(m => m === 0) && s.fms.mcdu?.irsAccepted)
        s.fms.mcdu.irsAccepted = false;
    },
  },
  adirs({
    ...AIRBUS_ADIRS,
    powered: s => AIRBUS_ADIRS.powered(s) && !!s.fms.mcdu?.irsAccepted && s.sys.adirs!.modes.every(m => m === 1),
  }),
  fadecEngines(['eng.master1', 'eng.master2'], {
    startButtons: ['eng.start1', 'eng.start2'],
    // The ENG START selector, clockwise: START B, START A, CRANK, IGNITION OFF (its normal position), CONT RELIGHT.
    selector: { modes: [2, 2, 0, 1, 1], names: ['START B', 'START A', 'CRANK', 'IGNITION OFF', 'CONT RELIGHT'], rest: 3 },
  }),
  airConditioning(['air.pack1', 'air.pack2']),
  groundSpoilers(),
  lightSelectors(),
  cabin({}),
  airbusGuidance(),
  ecam(['DC', 'COND', 'PRESS']),
  autobrake({
    names: ['', 'LO', 'MED', 'MAX'],
    decel: [0, 3, 5, 8],
    landing: 1,
    buttons: { 'autobrake.lo': 1, 'autobrake.med': 2, 'autobrake.max': 3 },
  }),
  thrustRatingPanel(),
  movingMap(A310_ND),
]);

// ───────────────────────────── FCU (glareshield) ─────────────────────────────

/** A knob that only turns (the A310 FCU knobs do not push / pull to change modes). */
const turnKnob = (turn: (s: S, dir: number, fast: boolean) => void, click?: ControlAction['click']): ControlAction => ({
  wheel: (s, a) => turn(s, a.dir ?? 1, !!a.fast),
  click: click ?? ((s) => turn(s, 1, false)),
  rclick: (s) => turn(s, -1, false),
});

function apOff(s: S): string | void {
  if (!s.fgc.ap) return 'The autopilot is already off: left-click to engage CMD.';
  s.fgc.ap = false;
  s.fgc.apDiscAt = s.t;
}

function apCmd(s: S): string | void {
  if (s.fgc.ap) return 'The autopilot is already in CMD: right-click the lever to disengage it.';
  if (s.flight.onGround) return 'The autopilot cannot be engaged on the ground (CMD is available from 400 ft after takeoff).';
  fdOn(s);
  s.fgc.ap = true;
}

function hdgSel(s: S): string | void {
  if (s.flight.onGround) return 'HDG SEL is used in flight (the takeoff runs in the runway track).';
  fdOn(s);
  if (s.fgc.hdgBug === 0) s.fgc.hdgBug = wrap360(s.flight.hdg);
  s.fgc.lat = 'HDG';
  if (s.fgc.latArmed === 'NAV') s.fgc.latArmed = null;
}

function vsMode(s: S) {
  fdOn(s);
  s.fgc.vert = 'VS';
  s.fgc.vnav = false;
  s.fgc.vertManaged = false;
}

// The trainer uses 25 kHz channel spacing. Both crew stations tune the same radios.
function tune(channel: 1 | 2, step: number) {
  return turnKnob((s, dir) => {
    const unit = s.fms.mcdu!;
    const khz = Math.round(Number(channel === 1 ? s.fms.com1 : unit.com2 ?? '122.800') * 1000);
    const next = (clamp(khz + dir * step, 118000, 136975) / 1000).toFixed(3);
    if (channel === 1) s.fms.com1 = next;
    else unit.com2 = next;
  });
}

function codePair(offset: number) {
  return turnKnob((s, dir) => {
    const unit = s.fms.mcdu!;
    const code = unit.squawk ?? '2000';
    const pair = (parseInt(code.slice(offset, offset + 2), 8) + dir + 64) % 64;
    unit.squawk = code.slice(0, offset) + pair.toString(8).padStart(2, '0') + code.slice(offset + 2);
  });
}

/** The A310's controls: the family's levers, lights and EFIS, with its own FCU and control column. */
export const A310_ACTIONS: Record<string, ControlAction> = {
  ...AIRBUS_ACTIONS,
  'radio.vhf1_mhz': tune(1, 1000),
  'radio.vhf1_khz': tune(1, 25),
  'radio.vhf2_mhz': tune(2, 1000),
  'radio.vhf2_khz': tune(2, 25),
  'radio.code_left': codePair(0),
  'radio.code_right': codePair(2),
  // PROBE HEAT: CAPT, STBY and F/O pushbuttons, each latching on its own (OFF legend when off).
  'ice.probe': latch((s) => s.pitot[0], (s, v) => (s.pitot[0] = v)),
  'ice.probe_stby': latch((s) => !!s.pitot[2], (s, v) => (s.pitot[2] = v)),
  'ice.probe_fo': latch((s) => s.pitot[1], (s, v) => (s.pitot[1] = v)),
  'cabin.oxygen': latch((s) => !!s.sys.cabin!.crewOxygen, (s, v) => (s.sys.cabin!.crewOxygen = v)),
  // The FD/FPV toggle on the glareshield: left-click ON, right-click OFF.
  'efis.fd': onOff(
    (s) => s.fgc.fd,
    (s, v) => {
      s.fgc.fd = v;
      if (v && s.flight.onGround) {
        s.fgc.lat = 'TO';
        s.fgc.vert = 'TO';
      }
    },
  ),
  yoke: stickAction,
  'lights.nav': onOff((s) => s.lights.nav, (s, v) => (s.lights.nav = v)),
  'lights.rwy_turnoff': { click: () => 'RWY TURN OFF lights: switched with the nose light in this trainer.' },
  'fcu.spd': turnKnob(
    (s, dir, fast) => {
      if (s.fgc.spdManaged) s.fgc.spd = Math.round(a320SpeedTarget(s as SimState));
      s.fgc.spd = clamp(s.fgc.spd + dir * (fast ? 10 : 1), 100, 399);
      // Turning the knob selects its speed (PROFILE speed no longer).
      s.fgc.spdManaged = false;
    },
    (s) => {
      if (s.fgc.spdManaged) s.fgc.spd = Math.round(s.flight.onGround ? s.fgc.spd : s.flight.ias);
      s.fgc.spdManaged = false;
      return 'SPD SEL: the autothrottle holds the speed in the FCU window.';
    },
  ),
  'fcu.profile': {
    click: (s) => {
      // PROFILE: the FMS flies the vertical profile and its speeds.
      fdOn(s);
      s.fgc.spdManaged = true;
      s.fgc.vnav = true;
      s.fgc.vertManaged = true;
      if (s.flight.onGround) return 'PROFILE armed: it takes over the climb after the takeoff.';
      const f = s.flight;
      if (s.fgc.altSel > f.alt + 250) setVert(s, 'FLC');
      else if (s.fgc.altSel < f.alt - 250) {
        if (s.fgc.vert !== 'ALT' && s.fgc.vert !== 'ALTS') setVert(s, 'VPTH');
      }
    },
  },
  'fcu.lvlch': {
    click: (s) => {
      // LVL/CH: level change with climb or idle thrust, the speed held with the pitch.
      if (s.flight.onGround) return 'LVL/CH is used in flight.';
      if (Math.abs(s.fgc.altSel - s.flight.alt) < 250) return 'The FCU altitude is the current altitude: set a new altitude first.';
      fdOn(s);
      s.fgc.vnav = false;
      s.fgc.vertManaged = false;
      setVert(s, 'FLC');
    },
  },
  'fcu.alt_hld': {
    click: (s) => {
      if (s.flight.onGround) return 'ALT HLD is used in flight.';
      s.fgc.vnav = false;
      s.fgc.vertManaged = false;
      setVert(s, 'ALT');
    },
  },
  'fcu.hdg': turnKnob(
    (s, dir, fast) => {
      if (s.fgc.lat !== 'HDG' && s.fgc.hdgBug === 0) s.fgc.hdgBug = wrap360(s.flight.hdg);
      s.fgc.hdgBug = wrap360(s.fgc.hdgBug + dir * (fast ? 10 : 1));
    },
  ),
  'fcu.hdg_sel': { click: hdgSel },
  'fcu.nav': {
    click: (s) => {
      if (planLegs(s.fms.act as FmsState['act']).length < 2) return 'No flight plan in the MCDU: NAV has nothing to follow.';
      fdOn(s);
      if (s.flight.onGround || s.fgc.lat === 'TO') s.fgc.latArmed = 'NAV';
      else {
        s.fgc.lat = 'NAV';
        if (s.fgc.latArmed === 'NAV') s.fgc.latArmed = null;
        return navMessage(s);
      }
    },
  },
  'fcu.alt': turnKnob((s, dir, fast) => {
    s.fgc.altSel = clamp(s.fgc.altSel + dir * (fast ? 1000 : 100), 100, A310_SPEC.maxFl * 100);
  }),
  'fcu.vs': {
    // The V/S wheel: turning it selects (and engages) a vertical speed.
    wheel: (s, a) => {
      if (s.fgc.vert !== 'VS') s.fgc.vsTarget = Math.round(s.flight.vs / 100) * 100;
      s.fgc.vsTarget = clamp(s.fgc.vsTarget - (a.dir ?? 1) * 100, -6000, 6000);
      if (!s.flight.onGround) vsMode(s);
    },
    click: (s) => {
      if (s.fgc.vert !== 'VS') s.fgc.vsTarget = Math.round(s.flight.vs / 100) * 100;
      s.fgc.vsTarget = clamp(s.fgc.vsTarget + 100, -6000, 6000);
      if (!s.flight.onGround) vsMode(s);
    },
    rclick: (s) => {
      if (s.fgc.vert !== 'VS') s.fgc.vsTarget = Math.round(s.flight.vs / 100) * 100;
      s.fgc.vsTarget = clamp(s.fgc.vsTarget - 100, -6000, 6000);
      if (!s.flight.onGround) vsMode(s);
    },
  },
  'fcu.vs_mode': {
    click: (s) => {
      if (s.flight.onGround) return 'V/S is used in flight.';
      vsMode(s);
      s.fgc.vsTarget = Math.round(s.flight.vs / 100) * 100;
    },
  },
  // The CMD levers: left-click up (CMD), right-click down (off).
  'fcu.ap1': { click: apCmd, rclick: apOff },
  'fcu.ap2': { click: apCmd, rclick: apOff },
  'fcu.athr': {
    click: (s) => {
      if (s.fgc.athr !== 'OFF') {
        s.fgc.athr = 'OFF';
        return;
      }
      s.fgc.athr = !s.flight.onGround && s.levers.every((t) => t <= CL && t > IDLE) ? 'ACTIVE' : 'ARMED';
    },
  },
  'fcu.land': {
    click: (s) => {
      // LAND: arms the localizer and the glideslope (the A310 lands with both APs in CMD).
      if (s.fgc.appr) {
        s.fgc.appr = false;
        s.fgc.latArmed = null;
        s.fgc.vertArmed = s.fgc.vertArmed.filter((m) => m !== 'GS');
        if (s.fgc.lat === 'LOC') s.fgc.lat = 'HDG';
        if (s.fgc.vert === 'GS') setVert(s, 'VS');
        return;
      }
      const ils = ilsGeometry(s as SimState);
      if (!ils) return 'No ILS approach in the flight plan (MCDU arrival) — LAND has nothing to capture.';
      fdOn(s);
      s.fgc.navSource = 'LOC1';
      s.fgc.appr = true;
      s.fgc.ls = true;
      if (s.fgc.lat !== 'LOC') s.fgc.latArmed = 'LOC';
      if (!s.fgc.vertArmed.includes('GS')) s.fgc.vertArmed.push('GS');
    },
  },
  'fcu.spd_mach': { click: () => 'SPD/MACH: the speed window stays in knots in this trainer.' },
};

export const A310: AircraftModel = makeAirbus('a310', A310_SPEC, A310_PERF, SYSTEMS, A310_ACTIONS);
