/**
 * Airbus models: the A320neo (iniBuilds A320neo V2 cockpit) and the A380 (FlyByWire A380X cockpit)
 * share these systems: electrics (batteries, external power, APU), ADIRS alignment, engine start with
 * the ENG MODE selector and masters, FCU (push = managed, pull = selected), autothrust with
 * thrust-lever detents, spoilers / autobrake, ECAM pages. The A380 has four engines (its thrust levers
 * move in pairs), more batteries, an autobrake selector with RTO and its own weights and speeds.
 * Deliberately simplified; all numbers are approximate EXAMPLE values, not Airbus data.
 */
import { abApproachSpeeds, abManagedSpeed, abTakeoffSpeeds, abTypeOf, abWeights, climbSpeedA320, climbSpeedA380 } from './mcdu';
import type { AircraftId } from '../config';
import { approachOf, planLegs, type FmsState } from './fms';
import { distanceNm, findAirport, type RouteInfo } from './navdb';
import { ilsGeometry } from './geo';
import { navMessage } from './lnav';
import type { AircraftModel, PresetId } from './model';
import { lerp, nextDetent, stickAction, thrustForSpeed } from './flying';
import {
  approach,
  clamp,
  fdOn,
  setVert,
  toggle,
  wrap360,
  leverOf,
  type ControlAction,
  type S,
  type SimState,
} from './state';

/** Thrust lever detents: 0 REV, 1 IDLE, 2 CL, 3 FLX/MCT, 4 TOGA. */
export const REV = 0;
export const IDLE = 1;
export const CL = 2;
export const FLX = 3;
export const TOGA = 4;
const IDLE_N1 = 19.5;

const LB_PER_KG = 1 / 0.45359237;

// ───────────────────────────── power ─────────────────────────────

export const ab = {
  /** DC power (batteries). */
  dc: (s: SimState) => s.ab.bat.some(Boolean) || acPower(s),
  ac: (s: SimState) => acPower(s),
  irsAligned: (s: SimState) => s.ab.irsAlign >= 1 && s.ab.adirs.every((m) => m > 0),
};

function acPower(s: SimState) {
  return (s.ab.extAvail && s.ab.extOn) || s.ab.apuAvail || s.eng.some((e) => e.running);
}

export function a320Vspeeds(s: SimState) {
  const f = s.fms;
  const type = abTypeOf(s.aircraft);
  const w = abWeights(f, s.flight.fuelLb, type);
  const tow = w.tow ?? (type === 'a380' ? 420 : 64);
  const calc = abTakeoffSpeeds(tow, type);
  const app = abApproachSpeeds(w.lw ?? (type === 'a380' ? 380 : 60), f.ab.ldgConf, type);
  return {
    v1: f.ab.v1 ?? calc.v1,
    vr: f.ab.vr ?? calc.vr,
    v2: f.ab.v2 ?? calc.v2,
    vapp: app.vapp,
    vls: app.vls,
    f: app.f,
    s: app.s,
    o: app.o,
    toSet: f.ab.v1 != null && f.ab.vr != null && f.ab.v2 != null,
    appSet: f.ab.apprQnh != null,
  };
}

/** Speed the A/THR targets now (managed or selected). */
export function a320SpeedTarget(s: SimState): number {
  const v = a320Vspeeds(s);
  if (s.fgc.vert === 'TO' && !s.flight.onGround) return v.v2 + 10; // SRS
  return s.fgc.spdManaged ? abManagedSpeed(s.fms, s.flight.alt, s.flaps, v.v2, v.vapp, abTypeOf(s.aircraft)) : s.fgc.spd;
}

/** The autobrake setting as the ECAM names it ('' = off). */
export function autoBrakeName(s: SimState): string {
  if (s.aircraft === 'a380') return s.ab.rtoArm && s.flight.onGround ? 'RTO' : ['', 'BTV', 'LO', '2', '3', 'HI'][s.ab.autobrake] ?? '';
  return ['', 'LO', 'MED', 'MAX'][s.ab.autobrake] ?? '';
}

/** The autobrake is set for takeoff (A320: MAX, A380: RTO armed). */
export const takeoffBrakeSet = (s: SimState) => (s.aircraft === 'a380' ? s.ab.rtoArm : s.ab.autobrake === 3);

// ───────────────────────────── controls ─────────────────────────────

const lever = (i: 0 | 1): ControlAction => ({
  click: (s) => {
    s.throttle[i] = nextDetent(s.throttle[i], 1, REV, TOGA);
  },
  rclick: (s) => {
    if (s.throttle[i] <= IDLE && !s.flight.onGround) return 'Reverse thrust is only available on the ground.';
    s.throttle[i] = nextDetent(s.throttle[i], -1, REV, TOGA);
  },
  wheel: (s, a) => {
    const min = s.flight.onGround ? REV : IDLE;
    s.throttle[i] = a.shift ? clamp(Math.round((s.throttle[i] + (a.dir ?? 1) * 0.1) * 20) / 20, min, TOGA) : nextDetent(s.throttle[i], a.dir ?? 1, min, TOGA);
  },
});

function master(i: number): ControlAction {
  return {
    click: (s) => {
      const e = s.eng[i];
      e.runStop = !e.runStop;
      if (!e.runStop) return;
      if (e.running) return;
      if (s.ab.engMode !== 2) return 'Master ON, but nothing happens: the ENG MODE selector must be at IGN/START for an automatic start.';
      if (!bleedAvailable(s, i)) return 'No bleed air for the starter: start the APU and switch the APU BLEED on (or run the other engine).';
      e.starting = true;
    },
  };
}

function bleedAvailable(s: SimState | S, i: number) {
  return (s.ab.apuAvail && s.ab.apuBleed) || s.eng.some((e, k) => k !== i && e.running && e.n2 > 55);
}

/** FCU knob: wheel turns, left click pushes, right click pulls. */
function fcuKnob(turn: (s: S, dir: number, fast: boolean) => void, push: (s: S) => string | void, pull: (s: S) => string | void): ControlAction {
  return {
    wheel: (s, a) => turn(s, a.dir ?? 1, !!a.fast),
    click: (s, a) => (/PULL/.test(a.node) ? pull(s) : push(s)),
    rclick: (s) => pull(s),
  };
}

const ecam = (page: SimState['ab']['sdPage']): ControlAction => ({
  click: (s) => {
    if (s.ab.sdManual && s.ab.sdPage === page) s.ab.sdManual = false;
    else {
      s.ab.sdPage = page;
      s.ab.sdManual = true;
    }
  },
});

const sel3 = (get: (s: S) => number, put: (s: S, v: number) => void, max = 2): ControlAction => ({
  // Overhead 3-position switches: click = up one position, right-click = down one.
  click: (s) => put(s, Math.min(max, get(s) + 1)),
  rclick: (s) => put(s, Math.max(0, get(s) - 1)),
  wheel: (s, a) => put(s, clamp(get(s) + (a.dir ?? 1), 0, max)),
});

function apEngage(s: S): string | void {
  if (s.flight.onGround) return 'The autopilot cannot be engaged on the ground (it is available from 100 ft after takeoff).';
  if (s.fgc.ap) {
    s.fgc.ap = false;
    s.ab.apDiscAt = s.t;
    return;
  }
  fdOn(s);
  s.fgc.ap = true;
}

const ACTIONS_A320: Record<string, ControlAction> = {
  // Electrical
  'elec.bat1': { click: toggle((s) => s.ab.bat[0], (s, v) => (s.ab.bat[0] = v)) },
  'elec.bat2': { click: toggle((s) => s.ab.bat[1], (s, v) => (s.ab.bat[1] = v)) },
  'elec.ext_pwr': {
    click: (s) => {
      if (!s.ab.extAvail && !s.ab.extOn) return 'External power is not available here (no ground power unit connected).';
      s.ab.extOn = !s.ab.extOn;
    },
  },
  'elec.apu_gen': { click: () => 'The APU GEN is left ON (pushbutton in): the APU powers the aircraft as soon as it is AVAIL.' },
  'elec.gen1': { click: () => 'Engine generators are left ON: they take over when the engines run.' },
  'elec.gen2': { click: () => 'Engine generators are left ON: they take over when the engines run.' },
  // APU
  'apu.master': {
    click: (s) => {
      if (!ab.dc(s as SimState)) return 'No electrical power: switch BAT 1 and BAT 2 on first.';
      s.ab.apuMaster = !s.ab.apuMaster;
      if (!s.ab.apuMaster) {
        s.ab.apuStarting = false;
        s.ab.apuAvail = false;
        s.ab.apuBleed = false;
      }
    },
  },
  'apu.start': {
    click: (s) => {
      if (!s.ab.apuMaster) return 'Press the APU MASTER SW first (the APU flap opens and the ECU powers up).';
      if (s.ab.apuAvail) return 'The APU is already running (AVAIL).';
      s.ab.apuN = Math.min(s.ab.apuN, 5);
      s.ab.apuStarting = true;
    },
  },
  'apu.bleed': { click: toggle((s) => s.ab.apuBleed, (s, v) => (s.ab.apuBleed = v)) },
  // ADIRS (mode selectors OFF / NAV / ATT; click = NAV, right-click = OFF)
  'adirs.1': adirs(0),
  'adirs.2': adirs(1),
  'adirs.3': adirs(2),
  // Air conditioning / anti-ice
  'air.pack1': { click: toggle((s) => s.ab.packs[0], (s, v) => (s.ab.packs[0] = v)) },
  'air.pack2': { click: toggle((s) => s.ab.packs[1], (s, v) => (s.ab.packs[1] = v)) },
  'ice.probe': {
    click: (s) => {
      const v = !s.pitot[0];
      s.pitot[0] = v;
      s.pitot[1] = v;
    },
  },
  // Exterior lights
  'lights.strobe': sel3((s) => s.ab.strobe, (s, v) => (s.ab.strobe = v)),
  'lights.beacon': { click: toggle((s) => s.lights.beacon, (s, v) => (s.lights.beacon = v)) },
  'lights.wing': { click: toggle((s) => s.lights.wing, (s, v) => (s.lights.wing = v)) },
  'lights.nav': {
    click: (s) => {
      const v = !s.lights.nav;
      s.lights.nav = v;
      s.lights.logo = v;
    },
  },
  'lights.land': sel3((s) => s.ab.land, (s, v) => (s.ab.land = v)),
  'lights.nose': sel3((s) => s.ab.nose, (s, v) => (s.ab.nose = v)),
  'lights.rwy_turnoff': { click: () => 'RWY TURN OFF lights: switched with the nose light in this trainer.' },
  'lights.seatbelt': { click: toggle((s) => s.lights.seatbelt, (s, v) => (s.lights.seatbelt = v)) },
  // Engines
  'eng.mode': {
    click: (s) => {
      if (s.ab.engMode === 2) return 'The selector is at IGN/START, its last position: right-click to turn it back to NORM.';
      s.ab.engMode += 1;
    },
    rclick: (s) => {
      if (s.ab.engMode === 0) return 'The selector is at CRANK, its first position: left-click to turn it to NORM.';
      s.ab.engMode -= 1;
    },
    wheel: (s, a) => void (s.ab.engMode = clamp(s.ab.engMode + (a.dir ?? 1), 0, 2)),
  },
  'eng.master1': master(0),
  'eng.master2': master(1),
  throttle_l: lever(0),
  throttle_r: lever(1),
  // Pedestal
  flaps_lever: {
    click: (s) => void (s.flaps = Math.min(4, s.flaps + 1)),
    rclick: (s) => void (s.flaps = Math.max(0, s.flaps - 1)),
    wheel: (s, a) => void (s.flaps = clamp(s.flaps - (a.dir ?? 1), 0, 4)),
  },
  speedbrake: {
    // Click = ARM ground spoilers (lever pulled up); right-click / wheel = extend speed brakes in flight.
    click: (s) => {
      s.ab.spoilerArm = !s.ab.spoilerArm;
      if (s.ab.spoilerArm) s.speedbrake = false;
      else s.ab.spoilersUp = false;
    },
    rclick: (s) => {
      if (s.flight.onGround) return 'Speed brakes are used in flight; on the ground, ARM the ground spoilers instead (left-click).';
      s.speedbrake = !s.speedbrake;
    },
  },
  gear_lever: {
    click: (s) => {
      if (s.gear === 'DOWN' && s.flight.onGround) return 'The gear lever is locked down on the ground.';
      s.gear = s.gear === 'UP' ? 'DOWN' : 'UP';
    },
  },
  parking_brake: { click: toggle((s) => s.parkBrake, (s, v) => (s.parkBrake = v)) },
  'autobrake.lo': { click: (s) => void (s.ab.autobrake = s.ab.autobrake === 1 ? 0 : 1) },
  'autobrake.med': { click: (s) => void (s.ab.autobrake = s.ab.autobrake === 2 ? 0 : 2) },
  'autobrake.max': { click: (s) => void (s.ab.autobrake = s.ab.autobrake === 3 ? 0 : 3) },
  sidestick: stickAction,
  'ap.disc': {
    click: (s) => {
      if (s.fgc.ap) s.ab.apDiscAt = s.t;
      s.fgc.ap = false;
    },
  },
  'warn.master_caution': { click: (s) => void (s.ab.masterCaution = false) },
  'warn.master_warning': { click: (s) => void (s.ab.masterCaution = false) },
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
      s.fgc.altSel = clamp(s.fgc.altSel + dir * (fast ? 1000 : 100), 100, 39000);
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
      s.fgc.athr = !s.flight.onGround && s.throttle.every((t) => t <= CL && t > IDLE) ? 'ACTIVE' : 'ARMED';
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
  'efis.ls': { click: toggle((s) => s.fgc.ls, (s, v) => (s.fgc.ls = v)) },
  'efis.nd_mode': {
    click: (s) => void (s.ab.ndMode = Math.min(4, s.ab.ndMode + 1)),
    rclick: (s) => void (s.ab.ndMode = Math.max(0, s.ab.ndMode - 1)),
    wheel: (s, a) => void (s.ab.ndMode = clamp(s.ab.ndMode + (a.dir ?? 1), 0, 4)),
  },
  'efis.nd_range': {
    click: (s) => void (s.ab.ndRange = RANGES[Math.min(RANGES.length - 1, RANGES.indexOf(s.ab.ndRange) + 1)]),
    rclick: (s) => void (s.ab.ndRange = RANGES[Math.max(0, RANGES.indexOf(s.ab.ndRange) - 1)]),
    wheel: (s, a) => void (s.ab.ndRange = RANGES[clamp(RANGES.indexOf(s.ab.ndRange) + (a.dir ?? 1), 0, RANGES.length - 1)]),
  },
  'efis.baro': {
    click: (s) => void (s.fgc.baroStd = false),
    rclick: (s) => void (s.fgc.baroStd = true),
    wheel: (s, a) => {
      s.fgc.baroStd = false;
      s.fgc.baro = Math.round((s.fgc.baro + (a.dir ?? 1) * 0.01) * 100) / 100;
    },
  },
  // ECAM control panel
  'ecam.eng': ecam('ENG'),
  'ecam.apu': ecam('APU'),
  'ecam.wheel': ecam('WHEEL'),
  'ecam.door': ecam('DOOR'),
  'ecam.elec': ecam('ELEC'),
  'ecam.fuel': ecam('FUEL'),
  'ecam.bleed': ecam('BLEED'),
  'ecam.fctl': ecam('FCTL'),
  'ecam.hyd': ecam('HYD'),
  'ecam.sts': ecam('STS'),
  'ecam.to_config': {
    click: (s) => {
      const bad = toConfigProblem(s as SimState);
      if (bad) {
        s.ab.masterCaution = true;
        return `T.O CONFIG: ${bad}`;
      }
      return 'T.O CONFIG NORMAL.';
    },
  },
  'ecam.clr': { click: (s) => void (s.ab.masterCaution = false) },
};

/** A380: same panels, plus engines 3 and 4, BAT ESS / APU BAT and the autobrake selector with RTO. */
const { 'autobrake.lo': _lo, 'autobrake.med': _med, 'autobrake.max': _max, ...SHARED } = ACTIONS_A320;
void _lo;
void _med;
void _max;
const ACTIONS_A380: Record<string, ControlAction> = {
  ...SHARED,
  'elec.bat_ess': { click: toggle((s) => s.ab.bat[2], (s, v) => (s.ab.bat[2] = v)) },
  'elec.bat_apu': { click: toggle((s) => s.ab.bat[3], (s, v) => (s.ab.bat[3] = v)) },
  'elec.gen3': { click: () => 'Engine generators are left ON: they take over when the engines run.' },
  'elec.gen4': { click: () => 'Engine generators are left ON: they take over when the engines run.' },
  'eng.master3': master(2),
  'eng.master4': master(3),
  // Selector: DISARM, BTV, LO, 2, 3, HI (click = one position clockwise, right-click = back).
  'autobrake.sel': {
    click: (s) => void (s.ab.autobrake = Math.min(5, s.ab.autobrake + 1)),
    rclick: (s) => void (s.ab.autobrake = Math.max(0, s.ab.autobrake - 1)),
    wheel: (s, a) => void (s.ab.autobrake = clamp(s.ab.autobrake + (a.dir ?? 1), 0, 5)),
  },
  'autobrake.rto': {
    click: (s) => {
      if (!s.flight.onGround) return 'RTO is armed on the ground, for the takeoff.';
      s.ab.rtoArm = !s.ab.rtoArm;
    },
  },
};

const RANGES = [10, 20, 40, 80, 160, 320];

function setVertKeep(s: S, m: 'VS') {
  fdOn(s);
  if (s.fgc.vert !== m) {
    s.fgc.vert = m;
  }
  s.fgc.vnav = false;
  s.fgc.vertManaged = false;
}

function adirs(i: 0 | 1 | 2): ControlAction {
  return {
    click: (s) => {
      s.ab.adirs[i] = 1;
    },
    rclick: (s) => {
      s.ab.adirs[i] = 0;
      s.ab.irsAlign = 0;
    },
    wheel: (s, a) => {
      s.ab.adirs[i] = clamp(s.ab.adirs[i] + (a.dir ?? 1), 0, 2);
      if (s.ab.adirs[i] === 0) s.ab.irsAlign = 0;
    },
  };
}

export function toConfigProblem(s: SimState): string | null {
  if (s.flaps < 1 || s.flaps > 3) return 'FLAPS NOT IN T.O CONFIG';
  if (s.speedbrake) return 'SPD BRK NOT RETRACTED';
  if (s.parkBrake && !s.flight.onGround) return 'PARK BRK ON';
  if (!takeoffBrakeSet(s)) return s.aircraft === 'a380' ? 'RTO AUTO BRK not armed' : 'AUTO BRK MAX recommended for takeoff';
  return null;
}

// ───────────────────────────── systems tick ─────────────────────────────

function engines(s: S, dt: number) {
  const f = s.flight;
  s.eng.forEach((e, i) => {
    const lv = leverOf(s, i);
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
    if (!e.running && !e.starting) {
      e.n1 = approach(e.n1, 0, 2 * dt);
      e.n2 = approach(e.n2, 0, 2.5 * dt);
      e.itt = approach(e.itt, 25, 10 * dt);
      e.ign = false;
    }
  });
  void f;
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
  return thrustForSpeed(s.aircraft === 'a380' ? A380 : A320, s, a320SpeedTarget(s as SimState));
}

function systems(s: S, dt: number) {
  const a = s.ab;
  const f = s.flight;
  // Ground power: disconnected once the aircraft moves.
  if (a.extAvail && (f.gs > 2 || !f.onGround)) {
    a.extAvail = false;
    a.extOn = false;
  }
  // APU: ~25 s start (shortened), AVAIL at 95 %.
  if (a.apuMaster && a.apuStarting) {
    a.apuN = Math.min(100, a.apuN + 4.5 * dt);
    if (a.apuN >= 95) {
      a.apuAvail = true;
      a.apuStarting = false;
    }
  } else if (a.apuAvail) a.apuN = approach(a.apuN, 100, 5 * dt);
  else a.apuN = approach(a.apuN, 0, 6 * dt);
  if (!a.apuMaster) a.apuAvail = false;
  // ADIRS alignment: ~45 s here (several minutes in the aircraft).
  const dc = a.bat[0] || a.bat[1] || acPower(s as SimState);
  if (dc && a.adirs.every((m) => m > 0)) a.irsAlign = Math.min(1, a.irsAlign + dt / 45);
  else if (!a.adirs.some((m) => m > 0)) a.irsAlign = 0;

  engines(s, dt);

  // The ground spoilers (and the autobrake with them) let go when thrust is set to taxi.
  if (a.spoilersUp && f.onGround && f.gs < 30 && s.throttle.some((t) => t > IDLE)) a.spoilersUp = false;

  // Lights.
  s.lights.strobe = a.strobe === 2 || (a.strobe === 1 && !f.onGround);
  s.lights.landing = a.land === 2;
  s.lights.taxi = a.nose >= 1;

  // Autothrust & flight guidance phases.
  const g = s.fgc;
  const lv = Math.max(s.throttle[0], s.throttle[1]);
  if (f.onGround) {
    if (lv >= FLX && s.eng.every((e) => e.running)) {
      if (g.fd && g.athr === 'OFF') g.athr = 'ARMED';
      if (g.fd && g.vert !== 'TO') {
        g.vert = 'TO';
        g.lat = 'TO';
      }
      if (g.fd && g.latArmed == null && planLegs(s.fms.act as FmsState['act']).length > 1) g.latArmed = 'NAV';
      if (s.fms.ab.phase === 'PREFLIGHT') s.fms.ab.phase = 'TAKEOFF';
    }
  } else {
    if (g.athr === 'ARMED' && s.throttle.every((t) => t === CL)) g.athr = 'ACTIVE';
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
  if (!s.fms.ab.lsManual) {
    const app = approachOf(s.fms.act as FmsState['act']);
    const rw = app && s.fms.act.dest ? findAirport(s.fms.act.dest)?.runways.find((r) => r.id === app.runway) : undefined;
    if (rw?.ils && s.fms.nav1 !== rw.ils.freq) s.fms.nav1 = rw.ils.freq;
    if (rw?.ils) g.crs1 = rw.ils.course;
  }

  // FMS flight phase.
  const p = s.fms.ab;
  const crz = s.fms.perf.crzAlt ?? 0;
  const dest = s.fms.act.dest ? findAirport(s.fms.act.dest) : undefined;
  if (!f.onGround) {
    if (p.phase === 'PREFLIGHT' || p.phase === 'TAKEOFF') {
      if (f.agl > 1500) p.phase = 'CLIMB';
    } else if (p.phase === 'CLIMB' && crz && f.alt > crz - 300) p.phase = 'CRUISE';
    else if ((p.phase === 'CLIMB' || p.phase === 'CRUISE') && f.vs < -500 && (!crz || f.alt < crz - 1000)) p.phase = 'DESCENT';
    if (p.phase === 'DESCENT' && (s.flaps > 0 || (dest && distanceNm(f, dest) < 15))) p.phase = 'APPROACH';
  } else if ((p.phase === 'APPROACH' || p.phase === 'DESCENT') && f.ias < 40) p.phase = 'DONE';

  // Lower ECAM automatic page.
  if (!a.sdManual) a.sdPage = autoSdPage(s as SimState);
  if (s.fms.ab.phase !== 'PREFLIGHT' && a.sdManual && f.onGround && f.gs > 40) a.sdManual = false;

  // "RETARD" reminder before touchdown.
  if (!f.onGround && f.agl < 15 && f.vs < 0 && s.throttle.some((t) => t > IDLE)) a.retarded = true;
}

function autoSdPage(s: SimState): SimState['ab']['sdPage'] {
  const f = s.flight;
  if (s.eng.some((e) => e.starting) || (s.ab.engMode === 2 && f.onGround && !s.eng.every((e) => e.running))) return 'ENG';
  if (s.ab.apuStarting || (s.ab.apuAvail && s.ab.apuN < 99.5)) return 'APU';
  if (f.onGround) return s.eng.some((e) => e.running) ? 'WHEEL' : 'DOOR';
  if (s.gear === 'DOWN' && f.agl < 16000 && s.fms.ab.phase === 'APPROACH') return 'WHEEL';
  return 'CRZ';
}

// ───────────────────────────── model ─────────────────────────────

/**
 * Climb rate by altitude (ft/min) at climb thrust and a typical weight: brisk near the ground, about
 * 1,500 in the mid twenties and a few hundred near the ceiling, as published climb profiles show.
 */
const AB_CLIMB: [number, number][] = [[0, 2400], [5000, 2300], [10000, 2100], [15000, 1900], [20000, 1600], [24000, 1400], [30000, 1100], [35000, 750], [39000, 400], [41000, 150]];

/** A380: heavier, so a slower climb, and a ceiling near FL430. */
const A380_CLIMB: [number, number][] = [[0, 2200], [5000, 2100], [10000, 1900], [15000, 1700], [20000, 1450], [25000, 1250], [30000, 1000], [35000, 700], [39000, 450], [43000, 120]];

interface AirbusSpec {
  id: Extract<AircraftId, 'a320' | 'a380'>;
  actions: Record<string, ControlAction>;
  wheelbase: number;
  climb: [number, number][];
  climbSpeed: (alt: number) => number;
  /** Reference takeoff weight (t) for the climb rate table. */
  refTow: number;
  glideSpeed: number;
  /** Minimum speed per flap lever position. */
  minSpeed: number[];
  maxSpeed: number;
  /** Autobrake deceleration (kt/s) per selector position, once the ground spoilers are out. */
  autobrake: number[];
  /** Block fuel (t) for a trip: base + per NM, within [min, max]. */
  block: [base: number, perNm: number, min: number, max: number];
  burnScale: number;
}

function makeAirbus(spec: AirbusSpec): AircraftModel {
  const model: AircraftModel = {
    id: spec.id,
    actions: spec.actions,
    powerLeft: (s) => acPower(s),
    powerAvionics: (s) => acPower(s),
    powerLamps: (s) => ab.dc(s),
    vspeeds(s) {
      const v = a320Vspeeds(s);
      return { v1: v.v1, vr: v.vr, v2: v.v2, vapp: v.vapp, toSet: v.toSet, appSet: v.appSet };
    },
    systems,
    wheelbase: spec.wheelbase,
    performance: {
      idleN1: IDLE_N1,
      climbN1: 86,
      climb: spec.climb,
      climbSpeed: spec.climbSpeed,
      climbFactor: (s) => clamp(spec.refTow / (abWeights(s.fms as FmsState, s.flight.fuelLb, abTypeOf(s.aircraft)).tow ?? spec.refTow), 0.8, 1.2),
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
      const rev = running && s.throttle.some((t) => t < IDLE);
      const drive = !running ? 0 : rev ? -(0.65 + Math.max(0, n1 - IDLE_N1) * 0.06) : Math.max(0, n1 - IDLE_N1) * 0.062;
      const brake = s.ab.spoilersUp ? 1.5 + (spec.autobrake[s.ab.autobrake] ?? 0) : 0;
      return { drive: rev && s.flight.ias < 1 ? 0 : drive, brake };
    },
    speedLimits: (s) => [model.performance.minSpeed(s) + 10, spec.maxSpeed],
    touchdown(s) {
      if (s.ab.spoilerArm) s.ab.spoilersUp = true;
      s.fgc.athr = 'OFF';
      s.ab.rtoArm = false;
      s.ab.retarded = false;
    },
    preset(d, id: PresetId, r: RouteInfo) {
      const g = d.fgc;
      d.ab.extAvail = id === 'gate';
      d.ab.extOn = false;
      if (id !== 'gate') {
        // Everything set up and running.
        d.ab.bat = d.ab.bat.map(() => true);
        d.ab.adirs = [1, 1, 1];
        d.ab.irsAlign = 1;
        d.ab.engMode = 1;
      }
      switch (id) {
        case 'runway':
          d.throttle = [IDLE, IDLE];
          break;
        case 'climb':
          d.flaps = 1;
          d.throttle = [FLX, FLX];
          d.ab.rtoArm = false;
          g.athr = 'ARMED';
          g.lat = 'NAV';
          g.latArmed = null;
          d.fms.ab.phase = 'TAKEOFF';
          break;
        case 'cruise':
          d.flaps = 0;
          d.throttle = [CL, CL];
          Object.assign(g, { athr: 'ACTIVE', spdManaged: true, vnav: true, vertManaged: true });
          d.fms.ab.phase = 'CLIMB';
          d.ab.spoilerArm = false;
          break;
        case 'descent':
        case 'tod':
          d.throttle = [CL, CL];
          Object.assign(g, { athr: 'ACTIVE', spdManaged: true, vnav: false, vertManaged: false });
          d.fms.ab.phase = 'CRUISE';
          break;
        case 'approach':
          d.throttle = [CL, CL];
          d.flaps = 0;
          Object.assign(g, { athr: 'ACTIVE', spdManaged: true, navSource: 'FMS', ls: false });
          d.fms.ab.phase = 'APPROACH';
          break;
        case 'final':
          d.flaps = 4;
          d.throttle = [CL, CL];
          Object.assign(g, { athr: 'ACTIVE', spdManaged: true, navSource: 'LOC1', ls: true, crs1: r.ils.course });
          d.ab.spoilerArm = true;
          // A320: LO; A380: selector at LO.
          d.ab.autobrake = d.ab.autobrake || (spec.id === 'a380' ? 2 : 1);
          d.fms.ab.phase = 'APPROACH';
          break;
        case 'rollout':
          d.throttle = [IDLE, IDLE];
          d.ab.spoilersUp = d.ab.spoilerArm;
          g.athr = 'OFF';
          d.fms.ab.phase = 'DONE';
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

export const A320: AircraftModel = makeAirbus({
  id: 'a320',
  actions: ACTIONS_A320,
  wheelbase: 12.6,
  climb: AB_CLIMB,
  climbSpeed: climbSpeedA320,
  refTow: 65,
  glideSpeed: 205,
  minSpeed: [155, 128, 118, 113, 108],
  maxSpeed: 350,
  autobrake: [0, 3, 5, 8],
  block: [4.0, 0.0058, 5, 18.5],
  burnScale: 4.2,
});

export const A380: AircraftModel = makeAirbus({
  id: 'a380',
  actions: ACTIONS_A380,
  wheelbase: 30.4,
  climb: A380_CLIMB,
  climbSpeed: climbSpeedA380,
  refTow: 450,
  glideSpeed: 230,
  minSpeed: [180, 128, 122, 116, 112],
  maxSpeed: 340,
  // DISARM, BTV, LO, 2, 3, HI
  autobrake: [0, 4, 3, 5, 7, 9],
  block: [8, 0.028, 20, 250],
  // Four engines, about 12 t of fuel an hour in cruise.
  burnScale: 10.5,
});
