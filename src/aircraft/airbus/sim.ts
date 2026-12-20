/**
 * Airbus models: the A320neo (iniBuilds A320neo V2 cockpit) and the A380 (FlyByWire A380X cockpit).
 * Their systems are modules (electrics, APU, ADIRS, FADEC engines, spoilers, autobrake, ECAM, ND: see
 * a320/sim.ts, a380/sim.ts and ./systems.ts); this file has what the family shares beyond them: speeds,
 * thrust levers, FCU (push = managed, pull = selected), EFIS, and the model built from a type's spec.
 * Deliberately simplified; all numbers are approximate EXAMPLE values, not Airbus data.
 */
import { abManagedSpeed, abWeights, airbusSpec, type AirbusSpec } from './spec';
import { planLegs } from '../../fms/plan';
import { climbSpeed, landingSpeeds, perfOf, takeoffSpeeds, type PerfTables } from '../../fms/perf';
import type { FmsState } from '../../fms/types';
import { mcduOf } from './mcdu';
import type { RouteInfo } from '../../sim/route';
import { ilsGeometry } from '../../sim/geo';
import { navMessage } from '../../sim/lnav';
import type { AircraftModel, PresetId } from '../../sim/model';
import { nextDetent, stickAction } from '../../sim/flying';
import { clamp, fdOn, setLevers, setVert, latch, onOff, wrap360, type ControlAction, type S, type SimState } from '../../sim/state';
import { settingsOf, withSystemActions, type Systems } from '../../systems';
import { abSys } from './sys';
import { acPower, dcPower } from '../../systems/power';
import { irsAligned } from '../../systems/adirs';
import { autobrakeDecel, takeoffBrakeSet } from '../../systems/autobrake';

export { autoBrakeName, takeoffBrakeSet } from '../../systems/autobrake';

/** Thrust lever detents: 0 REV, 1 IDLE, 2 CL, 3 FLX/MCT, 4 TOGA. */
export const REV = 0;
export const IDLE = 1;
export const CL = 2;
export const FLX = 3;
export const TOGA = 4;
export const IDLE_N1 = 19.5;

const LB_PER_KG = 1 / 0.45359237;

export { abSys, type AirbusSys } from './sys';

// ───────────────────────────── power ─────────────────────────────

export const ab = {
  /** DC power (batteries). */
  dc: (s: SimState) => dcPower(s),
  ac: (s: SimState) => acPower(s),
  irsAligned: (s: SimState) => irsAligned(s),
};

export function a320Vspeeds(s: SimState) {
  const f = s.fms;
  const ab = mcduOf(f);
  const spec = airbusSpec(s.aircraft);
  const perf = perfOf(s.aircraft);
  const w = abWeights(f, s.flight.fuelLb, perf);
  const calc = takeoffSpeeds(perf, w.tow ?? spec.guess.tow);
  const app = landingSpeeds(perf, w.lw ?? spec.guess.lw, ab.ldgConf);
  return {
    v1: ab.v1 ?? calc.v1,
    vr: ab.vr ?? calc.vr,
    v2: ab.v2 ?? calc.v2,
    vapp: app.vapp,
    vls: app.vls,
    f: app.f,
    s: app.s,
    o: app.o,
    toSet: ab.v1 != null && ab.vr != null && ab.v2 != null,
    appSet: ab.apprQnh != null,
  };
}

/** Speed the A/THR targets now (managed or selected). */
export function a320SpeedTarget(s: SimState): number {
  const v = a320Vspeeds(s);
  if (s.fgc.vert === 'TO' && !s.flight.onGround) return v.v2 + 10; // SRS
  return s.fgc.spdManaged ? abManagedSpeed(s.fms, s.flight.alt, s.flaps, v.v2, v.vapp, airbusSpec(s.aircraft), perfOf(s.aircraft), v) : s.fgc.spd;
}

// ───────────────────────────── controls ─────────────────────────────

const lever = (i: 0 | 1): ControlAction => ({
  click: (s) => {
    s.levers[i] = nextDetent(s.levers[i], 1, REV, TOGA);
  },
  rclick: (s) => {
    if (s.levers[i] <= IDLE && !s.flight.onGround) return 'Reverse thrust is only available on the ground.';
    s.levers[i] = nextDetent(s.levers[i], -1, REV, TOGA);
  },
  wheel: (s, a) => {
    const min = s.flight.onGround ? REV : IDLE;
    s.levers[i] = a.shift ? clamp(Math.round((s.levers[i] + (a.dir ?? 1) * 0.1) * 20) / 20, min, TOGA) : nextDetent(s.levers[i], a.dir ?? 1, min, TOGA);
  },
});

/** FCU knob: wheel turns, left click pushes, right click pulls. */
function fcuKnob(turn: (s: S, dir: number, fast: boolean) => void, push: (s: S) => string | void, pull: (s: S) => string | void): ControlAction {
  return {
    wheel: (s, a) => turn(s, a.dir ?? 1, !!a.fast),
    click: (s, a) => (/PULL/.test(a.node) ? pull(s) : push(s)),
    rclick: (s) => pull(s),
  };
}

function apEngage(s: S): string | void {
  if (s.flight.onGround) return 'The autopilot cannot be engaged on the ground (it is available from 100 ft after takeoff).';
  if (s.fgc.ap) {
    s.fgc.ap = false;
    s.fgc.apDiscAt = s.t;
    return;
  }
  fdOn(s);
  s.fgc.ap = true;
}

/** The A320's controls; other types start from these. */
export const AIRBUS_ACTIONS: Record<string, ControlAction> = {
  'ice.probe': latch(
    (s) => s.pitot[0],
    (s, v) => {
      s.pitot[0] = v;
      s.pitot[1] = v;
    },
  ),
  'lights.beacon': onOff((s) => s.lights.beacon, (s, v) => (s.lights.beacon = v)),
  'lights.wing': onOff((s) => s.lights.wing, (s, v) => (s.lights.wing = v)),
  'lights.nav': onOff(
    (s) => s.lights.nav,
    (s, v) => {
      s.lights.nav = v;
      s.lights.logo = v;
    },
  ),
  'lights.rwy_turnoff': { click: () => 'RWY TURN OFF lights: switched with the nose light in this trainer.' },
  'lights.seatbelt': onOff((s) => s.lights.seatbelt, (s, v) => (s.lights.seatbelt = v)),
  throttle_l: lever(0),
  throttle_r: lever(1),
  // Pedestal
  flaps_lever: {
    click: (s) => void (s.flaps = Math.min(4, s.flaps + 1)),
    rclick: (s) => void (s.flaps = Math.max(0, s.flaps - 1)),
    wheel: (s, a) => void (s.flaps = clamp(s.flaps - (a.dir ?? 1), 0, 4)),
  },
  // Left-click: lever UP; right-click: lever DOWN (the trainer's rule for levers).
  gear_lever: {
    click: (s) => {
      if (s.gear === 'UP') return 'The gear lever is already UP: right-click to put the gear down.';
      if (s.flight.onGround) return 'The gear lever is locked down on the ground.';
      s.gear = 'UP';
    },
    rclick: (s) => {
      if (s.gear === 'DOWN') return 'The gear lever is already DOWN: left-click to raise the gear.';
      s.gear = 'DOWN';
    },
  },
  parking_brake: onOff((s) => s.parkBrake, (s, v) => (s.parkBrake = v)),
  sidestick: stickAction,
  'ap.disc': {
    click: (s) => {
      if (s.fgc.ap) s.fgc.apDiscAt = s.t;
      s.fgc.ap = false;
    },
  },
  // FCU
  'fcu.spd': fcuKnob(
    (s, dir, fast) => {
      if (s.fgc.spdManaged) s.fgc.spd = Math.round(a320SpeedTarget(s as SimState));
      s.fgc.spd = clamp(s.fgc.spd + dir * (fast ? 10 : 1), 100, 399);
    },
    (s) => {
      s.fgc.spdManaged = true;
    },
    (s) => {
      if (s.fgc.spdManaged) s.fgc.spd = Math.round(s.flight.onGround ? s.fgc.spd : s.flight.ias);
      s.fgc.spdManaged = false;
    },
  ),
  'fcu.hdg': fcuKnob(
    (s, dir, fast) => {
      if (s.fgc.lat !== 'HDG' && s.fgc.hdgBug === 0) s.fgc.hdgBug = wrap360(s.flight.hdg);
      s.fgc.hdgBug = wrap360(s.fgc.hdgBug + dir * (fast ? 10 : 1));
    },
    (s) => {
      // Push: managed lateral navigation (NAV), armed until airborne.
      if (planLegs(s.fms.act as FmsState['act']).length < 2) return 'No flight plan in the MCDU: NAV has nothing to follow.';
      fdOn(s);
      if (s.flight.onGround || s.fgc.lat === 'TO') s.fgc.latArmed = 'NAV';
      else {
        s.fgc.lat = 'NAV';
        if (s.fgc.latArmed === 'NAV') s.fgc.latArmed = null;
        return navMessage(s);
      }
    },
    (s) => {
      if (s.flight.onGround) return 'HDG pull is used in flight (selected heading).';
      fdOn(s);
      if (s.fgc.hdgBug === 0) s.fgc.hdgBug = wrap360(s.flight.hdg);
      s.fgc.lat = 'HDG';
      if (s.fgc.latArmed === 'NAV') s.fgc.latArmed = null;
    },
  ),
  'fcu.alt': fcuKnob(
    (s, dir, fast) => {
      // Up to the type's certified ceiling (the MCDU's highest cruise flight level).
      s.fgc.altSel = clamp(s.fgc.altSel + dir * (fast ? 1000 : 100), 100, airbusSpec(s.aircraft).maxFl * 100);
    },
    (s) => {
      // Push: managed climb / descent (CLB / DES).
      if (s.flight.onGround) return;
      fdOn(s);
      s.fgc.vnav = true;
      s.fgc.vertManaged = true;
      const f = s.flight;
      if (s.fgc.altSel > f.alt + 250) setVert(s, 'FLC');
      else if (s.fgc.altSel < f.alt - 250) {
        // Managed descent starts at the top of descent: from level flight, DES is armed (the
        // generic VNAV logic starts down on the path); otherwise descend now.
        if (s.fgc.vert !== 'ALT' && s.fgc.vert !== 'ALTS') setVert(s, 'VPTH');
      }
    },
    (s) => {
      // Pull: open climb / descent (OP CLB / OP DES) — idle or climb thrust, speed on pitch.
      if (s.flight.onGround) return;
      if (Math.abs(s.fgc.altSel - s.flight.alt) < 250) return 'The FCU altitude is the current altitude: set a new altitude first.';
      fdOn(s);
      s.fgc.vnav = false;
      s.fgc.vertManaged = false;
      setVert(s, 'FLC');
    },
  ),
  'fcu.vs': fcuKnob(
    (s, dir) => {
      if (s.fgc.vert !== 'VS') s.fgc.vsTarget = Math.round(s.flight.vs / 100) * 100;
      s.fgc.vsTarget = clamp(s.fgc.vsTarget + dir * 100, -6000, 6000);
      if (!s.flight.onGround) setVertKeep(s, 'VS');
    },
    (s) => {
      // Push: level off (V/S 0).
      if (s.flight.onGround) return;
      setVertKeep(s, 'VS');
      s.fgc.vsTarget = 0;
    },
    (s) => {
      if (s.flight.onGround) return;
      setVert(s, 'VS');
    },
  ),
  'fcu.ap1': { click: apEngage },
  'fcu.ap2': { click: apEngage },
  'fcu.athr': {
    click: (s) => {
      if (s.fgc.athr !== 'OFF') {
        s.fgc.athr = 'OFF';
        return;
      }
      s.fgc.athr = !s.flight.onGround && s.levers.every((t) => t <= CL && t > IDLE) ? 'ACTIVE' : 'ARMED';
    },
  },
  'fcu.loc': {
    click: (s) => {
      if (s.fgc.latArmed === 'LOC' || s.fgc.lat === 'LOC') {
        if (s.fgc.lat === 'LOC') s.fgc.lat = 'HDG';
        s.fgc.latArmed = null;
        s.fgc.appr = false;
        return;
      }
      const ils = ilsGeometry(s as SimState);
      if (!ils) return 'No ILS approach in the flight plan (ARRIVAL page) — LOC has nothing to capture.';
      fdOn(s);
      s.fgc.navSource = 'LOC1';
      s.fgc.latArmed = 'LOC';
    },
  },
  'fcu.appr': {
    click: (s) => {
      if (s.fgc.appr) {
        s.fgc.appr = false;
        s.fgc.latArmed = null;
        s.fgc.vertArmed = s.fgc.vertArmed.filter((m) => m !== 'GS');
        if (s.fgc.lat === 'LOC') s.fgc.lat = 'HDG';
        if (s.fgc.vert === 'GS') setVert(s, 'VS');
        return;
      }
      const ils = ilsGeometry(s as SimState);
      if (!ils) return 'No ILS approach in the flight plan (MCDU ARRIVAL page) — APPR has nothing to capture.';
      fdOn(s);
      s.fgc.navSource = 'LOC1';
      s.fgc.appr = true;
      s.fgc.ls = true;
      if (s.fgc.lat !== 'LOC') s.fgc.latArmed = 'LOC';
      if (!s.fgc.vertArmed.includes('GS')) s.fgc.vertArmed.push('GS');
    },
  },
  'fcu.exped': { click: () => 'EXPED is not simulated in this trainer.' },
  'fcu.spd_mach': { click: () => 'SPD/MACH: the speed window stays in knots in this trainer.' },
  'fcu.trk_fpa': { click: () => 'HDG-V/S / TRK-FPA: the trainer always uses HDG and V/S.' },
  // EFIS control panel
  'efis.fd': {
    click: (s) => {
      s.fgc.fd = !s.fgc.fd;
      if (s.fgc.fd && s.flight.onGround) {
        s.fgc.lat = 'TO';
        s.fgc.vert = 'TO';
      }
    },
  },
  'efis.ls': latch((s) => s.fgc.ls, (s, v) => (s.fgc.ls = v)),
  'efis.baro': {
    click: (s) => void (s.fgc.baroStd = false),
    rclick: (s) => void (s.fgc.baroStd = true),
    wheel: (s, a) => {
      s.fgc.baroStd = false;
      s.fgc.baro = Math.round((s.fgc.baro + (a.dir ?? 1) * 0.01) * 100) / 100;
    },
  },
};

function setVertKeep(s: S, m: 'VS') {
  fdOn(s);
  if (s.fgc.vert !== m) {
    s.fgc.vert = m;
  }
  s.fgc.vnav = false;
  s.fgc.vertManaged = false;
}

export function toConfigProblem(s: SimState): string | null {
  if (s.flaps < 1 || s.flaps > 3) return 'FLAPS NOT IN T.O CONFIG';
  if (s.speedbrake) return 'SPD BRK NOT RETRACTED';
  if (s.parkBrake && !s.flight.onGround) return 'PARK BRK ON';
  if (!takeoffBrakeSet(s)) return settingsOf(s, 'autobrake')?.rtoButton ? 'RTO AUTO BRK not armed' : 'AUTO BRK MAX recommended for takeoff';
  return null;
}

// ───────────────────────────── model ─────────────────────────────

/**
 * An Airbus model: one type's system modules (see a320/sim.ts) and settings, with the family's
 * flight controls, FCU and EFIS.
 */
export function makeAirbus(id: AircraftModel['id'], spec: AirbusSpec, perf: PerfTables, sys: Systems, actions = AIRBUS_ACTIONS): AircraftModel {
  const model: AircraftModel = {
    id,
    sys,
    actions: withSystemActions(actions, sys),
    powerLeft: (s) => acPower(s),
    powerAvionics: (s) => acPower(s),
    powerLamps: (s) => ab.dc(s),
    vspeeds(s) {
      const v = a320Vspeeds(s);
      return { v1: v.v1, vr: v.vr, v2: v.v2, vapp: v.vapp, toSet: v.toSet, appSet: v.appSet };
    },
    wheelbase: spec.wheelbase,
    performance: {
      idleN1: IDLE_N1,
      climbN1: 86,
      climb: spec.climb,
      climbSpeed: (alt) => climbSpeed(perf, alt),
      climbFactor: (s) => clamp(spec.refTow / (abWeights(s.fms as FmsState, s.flight.fuelLb, perf).tow ?? spec.refTow), 0.8, 1.2),
      glideSpeed: spec.glideSpeed,
      glide: 17,
      extraDrag: (s) => (s.gear === 'DOWN' ? 0.55 : 0) + s.flaps * 0.14 + (s.speedbrake ? 0.8 : 0),
      minSpeed: (s) => spec.minSpeed[Math.round(s.flaps)] ?? 120,
      maxSpeed: spec.maxSpeed,
    },
    pitchSpeed(s) {
      const v = a320SpeedTarget(s as SimState);
      // SRS keeps a speed that is already higher, up to V2 + 25.
      return s.fgc.vert === 'TO' ? Math.max(v, Math.min(s.flight.ias, a320Vspeeds(s as SimState).v2 + 25)) : v;
    },
    groundForces(s, n1) {
      const running = s.eng.some((e) => e.running);
      const rev = running && s.levers.some((t) => t < IDLE);
      const drive = !running ? 0 : rev ? -(0.65 + Math.max(0, n1 - IDLE_N1) * 0.06) : Math.max(0, n1 - IDLE_N1) * 0.062;
      const brake = abSys(s).spoilers.up ? 1.5 + autobrakeDecel(s) : 0;
      return { drive: rev && s.flight.ias < 1 ? 0 : drive, brake };
    },
    speedLimits: (s) => [model.performance.minSpeed(s) + 10, spec.maxSpeed],
    athrNote: (s) => (Math.max(...s.levers) < CL ? 'A/THR limited by the levers' : `A/THR holds ${a320SpeedTarget(s)} kt`),
    touchdown(s) {
      s.fgc.athr = 'OFF';
    },
    preset(d, id: PresetId, r: RouteInfo) {
      // The modules' presets have run (power, ADIRS, …): this is the flight-guidance and lever setup.
      const g = d.fgc;
      const a = abSys(d);
      switch (id) {
        case 'runway':
          setLevers(d, IDLE);
          break;
        case 'climb':
          d.flaps = 1;
          setLevers(d, FLX);
          g.athr = 'ARMED';
          g.lat = 'NAV';
          g.latArmed = null;
          mcduOf(d.fms).phase = 'TAKEOFF';
          break;
        case 'cruise':
          d.flaps = 0;
          setLevers(d, CL);
          Object.assign(g, { athr: 'ACTIVE', spdManaged: true, vnav: true, vertManaged: true });
          mcduOf(d.fms).phase = 'CLIMB';
          a.spoilers.arm = false;
          break;
        case 'descent':
        case 'tod':
          setLevers(d, CL);
          Object.assign(g, { athr: 'ACTIVE', spdManaged: true, vnav: false, vertManaged: false });
          mcduOf(d.fms).phase = 'CRUISE';
          break;
        case 'approach':
          setLevers(d, CL);
          d.flaps = 0;
          Object.assign(g, { athr: 'ACTIVE', spdManaged: true, navSource: 'FMS', ls: false });
          mcduOf(d.fms).phase = 'APPROACH';
          break;
        case 'final':
          d.flaps = 4;
          setLevers(d, CL);
          Object.assign(g, { athr: 'ACTIVE', spdManaged: true, navSource: 'LOC1', ls: true, crs1: r.ils.course });
          a.spoilers.arm = true;
          mcduOf(d.fms).phase = 'APPROACH';
          break;
        case 'rollout':
          setLevers(d, IDLE);
          a.spoilers.up = a.spoilers.arm;
          g.athr = 'OFF';
          mcduOf(d.fms).phase = 'DONE';
          break;
      }
    },
    tripFuelLb(r) {
      const [base, perNm, min, max] = spec.block;
      const t = clamp(base + r.distanceNm * perNm, min, max);
      return Math.round(t * 10) * 100 * LB_PER_KG;
    },
    burnScale: spec.burnScale,
  };
  return model;
}
