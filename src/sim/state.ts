/**
 * Simulation state shared by every aircraft, plus small helpers used by the aircraft models.
 * The model is deliberately simple: it exists to make the cockpit react believably (annunciations,
 * engine gauges, a moving sky), not to fly like the real aircraft. All numbers are EXAMPLE values.
 */
import type { Draft } from 'immer';
import type { AircraftId } from '../config';
import { initialFms, type FmsState } from './fms';
import { PROFILES } from '../aircraft';

export type BattPos = 'OFF' | 'ON' | 'EMER';

export type LatMode = 'ROL' | 'HDG' | 'NAV' | 'LOC' | 'TO';
export type VertMode = 'PIT' | 'FLC' | 'VS' | 'ALT' | 'ALTS' | 'VPTH' | 'GS' | 'TO';

export interface Engine {
  /** CJ4 RUN/STOP, A320 ENG MASTER. */
  runStop: boolean;
  starting: boolean;
  running: boolean;
  ign: boolean;
  n1: number;
  n2: number;
  /** ITT (CJ4) / EGT (A320), °C. */
  itt: number;
}

export interface Fgc {
  fd: boolean;
  ap: boolean;
  yd: boolean;
  hdgBug: number;
  altSel: number;
  spd: number;
  vsTarget: number;
  crs1: number;
  baro: number; // inHg
  baroStd: boolean;
  lat: LatMode;
  latArmed: 'NAV' | 'LOC' | null;
  vert: VertMode;
  vertArmed: string[];
  holdAlt: number;
  vnav: boolean;
  appr: boolean;
  bank: boolean;
  navSource: 'FMS' | 'LOC1';
  /** A320: autothrust (A/THR pb). */
  athr: 'OFF' | 'ARMED' | 'ACTIVE';
  /** A320: speed managed by the FMS (magenta) or selected on the FCU (blue). */
  spdManaged: boolean;
  /** A320: managed climb / descent (CLB / DES) rather than open (OP CLB / OP DES). */
  vertManaged: boolean;
  /** A320: LS pushbutton (ILS scales on the PFD). */
  ls: boolean;
  /**
   * Airbus FMA: time (s.t) the localizer / glideslope was captured while the aircraft is still
   * converging on the beam (LOC* / G/S*); -1 once established (LOC / G/S) or not captured.
   */
  locCapAt: number;
  gsCapAt: number;
}

export interface Flight {
  lat: number;
  lon: number;
  alt: number; // ft MSL
  agl: number;
  ias: number;
  gs: number;
  hdg: number;
  pitch: number;
  roll: number;
  vs: number;
  onGround: boolean;
  fuelLb: number;
  /** Ident of the airport whose scenery is drawn (nearest). */
  airport: string;
}

/** Airbus systems (only used by the A320; harmless defaults for the CJ4). */
export interface AbSystems {
  /** BAT 1, BAT 2 (A380: also BAT ESS and APU BAT). */
  bat: boolean[];
  /** Ground power is connected at the gate (EXT PWR AVAIL). */
  extAvail: boolean;
  extOn: boolean;
  apuMaster: boolean;
  apuStarting: boolean;
  /** APU speed, %. */
  apuN: number;
  apuAvail: boolean;
  apuBleed: boolean;
  /** ADIRS mode selectors: 0 OFF, 1 NAV, 2 ATT. */
  adirs: [number, number, number];
  /** IR alignment progress 0..1 (1 = aligned). */
  irsAlign: number;
  /** ENG MODE selector: 0 CRANK, 1 NORM, 2 IGN/START. */
  engMode: number;
  packs: [boolean, boolean];
  spoilerArm: boolean;
  /** Ground spoilers deployed (after touchdown with spoilers armed). */
  spoilersUp: boolean;
  /** A320 pushbuttons: 0 OFF, 1 LO, 2 MED, 3 MAX. A380 selector: 0 DISARM, 1 BTV, 2 LO, 3 2, 4 3, 5 HI. */
  autobrake: number;
  /** A380: RTO (rejected takeoff) autobrake armed. */
  rtoArm: boolean;
  /** STROBE 0 OFF, 1 AUTO, 2 ON. */
  strobe: number;
  /** NOSE light 0 OFF, 1 TAXI, 2 T.O. */
  nose: number;
  /** LAND lights 0 RETRACT, 1 OFF, 2 ON. */
  land: number;
  /** Lower ECAM (system display) page. */
  sdPage: 'ENG' | 'APU' | 'WHEEL' | 'DOOR' | 'ELEC' | 'FUEL' | 'BLEED' | 'STS' | 'CRZ' | 'FCTL' | 'HYD';
  /** SD page forced by a pilot press (else automatic). */
  sdManual: boolean;
  /** ND mode: 0 LS, 1 VOR, 2 NAV, 3 ARC, 4 PLAN; range in NM. */
  ndMode: number;
  ndRange: number;
  /** "RETARD" callout was given on this landing. */
  retarded: boolean;
  masterCaution: boolean;
  /** Seconds since the AP was disconnected by the pilot (cavalry charge plays ~1.5 s). */
  apDiscAt: number;
  /** VR now, for messages (either aircraft; 0 before the first tick). */
  vrNow: number;
}

export interface SimState {
  aircraft: AircraftId;
  /** CJ4 electrical. */
  elec: { battery: BattPos; avionics: boolean };
  ab: AbSystems;
  lights: { beacon: boolean; nav: boolean; taxi: boolean; logo: boolean; strobe: boolean; landing: boolean; seatbelt: boolean; wing: boolean };
  /** One per engine (two, or four for the A380). */
  eng: Engine[];
  /**
   * Throttle detent index per lever (see the aircraft profile's detents); fractions are between detents.
   * The A380's four levers move in pairs: [0] = levers 1 + 2, [1] = levers 3 + 4 (see leverOf).
   */
  throttle: [number, number];
  /** Flap lever position (CJ4: 0 / 15 / 35 degrees; A320: 0..4 = 0, 1, 2, 3, FULL). */
  flaps: number;
  gear: 'UP' | 'DOWN';
  parkBrake: boolean;
  speedbrake: boolean;
  pitot: [boolean, boolean];
  trim: 'TO' | 'OUT';
  fgc: Fgc;
  flight: Flight;
  fms: FmsState;
  yokeHidden: [boolean, boolean];
  /** CJ4 MFD map: range in NM (0: automatic), format, what is shown on it. */
  map: { range: number; format: number; airports: boolean; data: boolean };
  /** Flight controls, in degrees: stick / yoke (+ back, + right), rudder and nose wheel (+ right); brake 0..1. */
  input: { pitch: number; roll: number; yaw: number; brake: number };
  /** The pilot moved the stick in flight: the trainer no longer follows the flight director for them. */
  manual: boolean;
  /** Lessons: with the autopilot off, the trainer follows the flight director until the stick is moved. */
  assist: boolean;
  /** Set after a landing: the taxi route leads to the stand, from `from` metres along the runway. */
  taxi: { arrived: boolean; slow: boolean; from: number };
  /** The last touchdown (ft/min, gear down). */
  landing: { vs: number; gear: boolean } | null;
  /** Bumped on every user-caused change, so the trainer can tell user changes from ticks. */
  userRev: number;
  /** Simulated seconds since the flight was loaded (sound / blink timing). */
  t: number;
}

/** The throttle that drives engine `i` (the A380 has four engines on two lever pairs). */
export const leverOf = (s: { eng: unknown[]; throttle: [number, number] }, i: number) => s.throttle[s.eng.length === 4 ? (i < 2 ? 0 : 1) : i];

/** Mean N1 of the engines (0 for an engine that is not running). */
export const meanN1 = (s: { eng: Engine[] }) => s.eng.reduce((t, e) => t + (e.running ? e.n1 : 0), 0) / s.eng.length;

export const engine = (): Engine => ({ runStop: false, starting: false, running: false, ign: false, n1: 0, n2: 0, itt: 15 });

export function initialAb(batteries = 2): AbSystems {
  return {
    bat: Array.from({ length: batteries }, () => false),
    extAvail: true,
    extOn: false,
    apuMaster: false,
    apuStarting: false,
    apuN: 0,
    apuAvail: false,
    apuBleed: false,
    adirs: [0, 0, 0],
    irsAlign: 0,
    engMode: 1,
    packs: [true, true],
    spoilerArm: false,
    spoilersUp: false,
    autobrake: 0,
    rtoArm: false,
    strobe: 0,
    nose: 0,
    land: 0,
    sdPage: 'DOOR',
    sdManual: false,
    ndMode: 3,
    ndRange: 10,
    retarded: false,
    masterCaution: false,
    apDiscAt: -99,
    vrNow: 0,
  };
}

export function baseState(aircraft: AircraftId, fms: FmsState = initialFms(aircraft)): SimState {
  return {
    aircraft,
    elec: { battery: 'OFF', avionics: false },
    ab: initialAb(PROFILES[aircraft].engines),
    lights: { beacon: false, nav: false, taxi: false, logo: false, strobe: false, landing: false, seatbelt: false, wing: false },
    eng: Array.from({ length: PROFILES[aircraft].engines }, engine),
    throttle: [PROFILES[aircraft].idleDetent, PROFILES[aircraft].idleDetent],
    flaps: 0,
    gear: 'DOWN',
    parkBrake: true,
    speedbrake: false,
    pitot: [false, false],
    trim: 'OUT',
    fgc: {
      fd: false,
      ap: false,
      yd: false,
      hdgBug: 0,
      // The A320 FCU powers up at 100 ft; the CJ4 preselector starts at 0.
      altSel: PROFILES[aircraft].altSelInit,
      spd: 200,
      vsTarget: 0,
      crs1: 0,
      baro: 29.92,
      baroStd: false,
      lat: 'ROL',
      latArmed: null,
      vert: 'PIT',
      vertArmed: [],
      holdAlt: 0,
      vnav: false,
      appr: false,
      bank: false,
      navSource: 'FMS',
      athr: 'OFF',
      spdManaged: PROFILES[aircraft].managedSpeed,
      vertManaged: false,
      ls: false,
      locCapAt: -1,
      gsCapAt: -1,
    },
    flight: {
      lat: 0,
      lon: 0,
      alt: 0,
      agl: 0,
      ias: 0,
      gs: 0,
      hdg: 0,
      pitch: 0,
      roll: 0,
      vs: 0,
      onGround: true,
      fuelLb: 3400,
      airport: '',
    },
    fms,
    yokeHidden: [false, false],
    map: { range: 0, format: 0, airports: true, data: true },
    input: { pitch: 0, roll: 0, yaw: 0, brake: 0 },
    manual: false,
    assist: true,
    taxi: { arrived: false, slow: false, from: 0 },
    landing: null,
    userRev: 0,
    t: 0,
  };
}

// ───────────────────────────── helpers ─────────────────────────────

export type S = Draft<SimState>;

export interface ActionInput {
  node: string;
  dir?: 1 | -1;
  fast?: boolean;
  shift?: boolean;
  /** Size of the move, or the new position (flight-control pad and keyboard). */
  value?: number;
}
export interface ControlAction {
  click?: (s: S, a: ActionInput) => string | void;
  /** Right-click (no drag): the "move back" direction on levers. */
  rclick?: (s: S, a: ActionInput) => string | void;
  wheel?: (s: S, a: ActionInput) => string | void;
}

export const wrap360 = (v: number) => ((Math.round(v) % 360) + 360) % 360 || 360;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const approach = (v: number, target: number, rate: number) => (v < target ? Math.min(target, v + rate) : Math.max(target, v - rate));
export const angleDiff = (a: number, b: number) => ((b - a + 540) % 360) - 180;

export function fdOn(s: S) {
  if (!s.fgc.fd) s.fgc.fd = true;
}
export function setLat(s: S, m: LatMode) {
  fdOn(s);
  s.fgc.lat = m;
}
export function setVert(s: S, m: VertMode) {
  fdOn(s);
  s.fgc.vert = m;
  if (m === 'ALT') s.fgc.holdAlt = Math.round(s.flight.alt / 10) * 10;
  if (m === 'VS') s.fgc.vsTarget = Math.round(s.flight.vs / 100) * 100;
  if (m === 'FLC' && !s.flight.onGround && !s.fgc.spdManaged) s.fgc.spd = Math.round(s.flight.ias);
}
export const toggle =
  (get: (s: S) => boolean, put: (s: S, v: boolean) => void): ControlAction['click'] =>
  (s) =>
    put(s, !get(s));

/** A lever / selector that moves one notch per click (left = forward / up, right-click = back). */
export const notch = (get: (s: S) => number, put: (s: S, v: number) => void, max: number, min = 0, wheelSign = 1): ControlAction => ({
  click: (s) => put(s, Math.min(get(s) + 1, max)),
  rclick: (s) => put(s, Math.max(get(s) - 1, min)),
  wheel: (s, a) => put(s, clamp(get(s) + (a.dir ?? 1) * wheelSign, min, max)),
});
