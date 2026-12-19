/**
 * Simulation state shared by every aircraft, plus small helpers used by the aircraft models.
 * The model is deliberately simple: it exists to make the cockpit react believably (annunciations,
 * engine gauges, a moving sky), not to fly like the real aircraft. All numbers are EXAMPLE values.
 */
import type { Draft } from 'immer';
import type { AircraftId } from '../config';
import type { FmsState } from '../fms/types';
import { initialFmsCore } from '../fms/plan';
import { PROFILES } from '../aircraft';
import type { PowerState, SysState } from '../systems/types';

export type BattPos = PowerState['battery'];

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
  /** Time (s.t) the pilot (or a touchdown) disconnected the AP: the disconnect warning plays ~1.5 s. */
  apDiscAt: number;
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
  /** VR at the last ground tick, for messages (0 before the first). */
  vrNow: number;
  /** On the ground: the nose wheel's angle (deg, + = right), which follows the tiller / pedals at its own rate. */
  steer?: number;
  /** On the ground: the rate of turn (deg/s), which follows the nose wheel with the aircraft's inertia. */
  yawRate?: number;
}

export interface SimState {
  aircraft: AircraftId;
  /** One section per system module of the aircraft (`s.sys.apu`, …; see src/systems). */
  sys: SysState;
  lights: { beacon: boolean; nav: boolean; taxi: boolean; logo: boolean; strobe: boolean; landing: boolean; seatbelt: boolean; wing: boolean };
  /** One per engine (two, or four for the A380). */
  eng: Engine[];
  /**
   * Thrust lever positions: detent index (see the aircraft profile's detents); fractions are between
   * detents. One per lever the pilot moves; the profile's `engineLever` says which lever drives which
   * engine (see leverOf).
   */
  levers: number[];
  /** Flap lever position (CJ4: 0 / 15 / 35 degrees; A320: 0..4 = 0, 1, 2, 3, FULL). */
  flaps: number;
  gear: 'UP' | 'DOWN';
  parkBrake: boolean;
  speedbrake: boolean;
  /** Probe heat: captain, first officer (and the standby probes, where they have their own button). */
  pitot: [boolean, boolean, boolean?];
  trim: 'TO' | 'OUT';
  fgc: Fgc;
  flight: Flight;
  fms: FmsState;
  yokeHidden: [boolean, boolean];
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

/** The thrust lever position that drives engine `i`. */
export const leverOf = (s: { aircraft: AircraftId; levers: number[] }, i: number) => s.levers[PROFILES[s.aircraft].engineLever[i]];

/** Every thrust lever to `v`. */
export function setLevers(s: { levers: number[] }, v: number) {
  s.levers = s.levers.map(() => v);
}

/** Mean N1 of the engines (0 for an engine that is not running). */
export const meanN1 = (s: { eng: Engine[] }) => s.eng.reduce((t, e) => t + (e.running ? e.n1 : 0), 0) / s.eng.length;

export const engine = (): Engine => ({ runStop: false, starting: false, running: false, ign: false, n1: 0, n2: 0, itt: 15 });

/**
 * Cold and dark. `sys` comes from the aircraft's system modules (`model.sys.init()`) and the FMS
 * front end's section from its front end (`initialFms()`); both are missing only in the placeholder
 * state before the aircraft's code has loaded.
 */
export function baseState(aircraft: AircraftId, fms: FmsState = initialFmsCore(PROFILES[aircraft].fms.startPage), sys: SysState = {}): SimState {
  const p = PROFILES[aircraft];
  return {
    aircraft,
    sys,
    lights: { beacon: false, nav: false, taxi: false, logo: false, strobe: false, landing: false, seatbelt: false, wing: false },
    eng: Array.from({ length: p.engines }, engine),
    levers: Array.from({ length: Math.max(...p.engineLever) + 1 }, () => p.idleDetent),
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
      altSel: p.altSelInit,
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
      spdManaged: p.managedSpeed,
      vertManaged: false,
      ls: false,
      locCapAt: -1,
      gsCapAt: -1,
      apDiscAt: -99,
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
      vrNow: 0,
    },
    fms,
    yokeHidden: [false, false],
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

/**
 * A two-position switch or lever, the trainer's rule for all of them: left-click = ON (up / forward),
 * right-click = OFF (down / back). `names` are its two positions for the messages.
 */
export const onOff = (get: (s: S) => boolean, put: (s: S, v: boolean) => void, names: [string, string] = ['OFF', 'ON']): ControlAction => ({
  click: (s) => (get(s) ? `Already ${names[1]}: right-click to set it ${names[0]}.` : put(s, true)),
  rclick: (s) => (get(s) ? put(s, false) : `Already ${names[0]}: left-click to set it ${names[1]}.`),
});

/** A latching pushbutton: left-click presses it (on, or off again); right-click always switches it off. */
export const latch = (get: (s: S) => boolean, put: (s: S, v: boolean) => void): ControlAction => ({
  click: (s) => put(s, !get(s)),
  rclick: (s) => (get(s) ? put(s, false) : 'Already off: left-click to press it on.'),
});

/** A lever / selector that moves one notch per click (left = forward / up, right-click = back). */
export const notch = (get: (s: S) => number, put: (s: S, v: number) => void, max: number, min = 0, wheelSign = 1): ControlAction => ({
  click: (s) => put(s, Math.min(get(s) + 1, max)),
  rclick: (s) => put(s, Math.max(get(s) - 1, min)),
  wheel: (s, a) => put(s, clamp(get(s) + (a.dir ?? 1) * wheelSign, min, max)),
});
