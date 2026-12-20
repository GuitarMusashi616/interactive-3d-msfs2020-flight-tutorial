/**
 * Flying and taxiing by hand. The stick, yoke and rudder move in notches and stay where they are put, so
 * the aircraft can be flown with a mouse, a keyboard or a finger. The stick asks for a flight path and a
 * bank angle: centred, the aircraft flies straight and level. Thrust, drag and weight then decide whether
 * it can hold its speed. Approximate EXAMPLE performance, not data for either aircraft.
 */
import { angleDiff, approach, clamp, setLevers, type ControlAction, type S, type SimState } from './state';
import { nearestAirport } from './geo';
import { onPavement, runwayInUse, runwayM, toRunway } from './taxi';
import type { AircraftModel } from './model';
import { profileOf } from '../aircraft';

export const STICK_STEP = 10;
export const STICK_MAX = 30;
export const STEER_MAX = 60;
const FPM_PER_KT = 101.27; // ft/min per knot

/** Stick (degrees, + = back) → flight path angle: one notch is about a 3° path, like a glideslope. */
const PATH: [number, number][] = [[0, 0], [10, 3], [20, 7], [30, 12]];
export function stickToPath(stick: number): number {
  return Math.sign(stick) * lerp(PATH, Math.abs(stick));
}
function pathToStick(path: number): number {
  return Math.sign(path) * lerp(PATH.map(([a, b]) => [b, a] as [number, number]), Math.abs(path));
}

export function lerp(table: [number, number][], x: number): number {
  if (x <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    const [x1, y1] = table[i];
    if (x > x1) continue;
    const [x0, y0] = table[i - 1];
    return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return table[table.length - 1][1];
}

/** What an aircraft can do with a given thrust. */
export interface Performance {
  idleN1: number;
  climbN1: number;
  /** Climb rate (ft/min) at climb thrust, clean, at its climb speed, by altitude. */
  climb: [number, number][];
  climbSpeed: (alt: number) => number;
  /** Heavier or lighter than usual: factor on the climb rate. */
  climbFactor?: (s: S) => number;
  /** Best-glide speed (kt) and lift / drag ratio there. */
  glideSpeed: number;
  glide: number;
  /** Extra drag of the gear, flaps and speedbrake, as a share of the clean drag. */
  extraDrag: (s: S) => number;
  /** Slowest flying speed for the flap setting. */
  minSpeed: (s: S) => number;
  /** Minimum modeled indicated airspeed in flight, in knots. */
  airspeedFloor?: number;
  maxSpeed: number;
}

/** Sink rate (ft/min) at a speed with no thrust. */
function sink(p: Performance, v: number, extra: number): number {
  const r = v / p.glideSpeed;
  return ((v * FPM_PER_KT) / p.glide) * (0.5 * (r * r + 1 / (r * r)) + extra);
}
const drag = (p: Performance, s: S) => sink(p, Math.max(p.airspeedFloor ?? 60, s.flight.ias), p.extraDrag(s));
/** What climb thrust is worth (ft/min), drag not counted. */
function climbThrust(p: Performance, s: S): number {
  const alt = s.flight.alt;
  return lerp(p.climb, alt) * (p.climbFactor?.(s) ?? 1) + sink(p, p.climbSpeed(alt), 0);
}

/** Climb rate (ft/min) this thrust can hold at the present speed; negative when it cannot hold level flight. */
export function climbCapability(model: AircraftModel, s: S, n1: number): number {
  const p = model.performance;
  return climbThrust(p, s) * clamp((n1 - p.idleN1) / (p.climbN1 - p.idleN1), 0, 1.15) ** 2 - drag(p, s);
}

/** The N1 that holds this climb rate (ft/min) at the present speed. */
export function thrustFor(model: AircraftModel, s: S, vs: number): number {
  const p = model.performance;
  return p.idleN1 + (p.climbN1 - p.idleN1) * Math.sqrt(clamp((vs + drag(p, s)) / climbThrust(p, s), 0, 1.15));
}

/** ft/min that cost one knot per second. */
const perKnot = (s: S) => (FPM_PER_KT * Math.max(80, s.flight.gs)) / 19.05;

/** Speed change (kt/s) when climbing at `vs` with this thrust. */
export function acceleration(model: AircraftModel, s: S, n1: number, vs = s.flight.vs): number {
  return clamp((climbCapability(model, s, n1) - vs) / perKnot(s), -5, 4);
}

/**
 * The modes that hold a speed with the pitch (FLC, CLB, SRS): the thrust decides how fast it climbs or
 * descends. Too little of it and the climb stops, rather than the speed being held by magic.
 */
export function speedOnPitch(model: AircraftModel, s: S, n1: number, speed: number, up: boolean): number {
  const can = climbCapability(model, s, n1);
  const vs = can - clamp((speed - s.flight.ias) * 0.2, -1.5, 1.2) * perKnot(s);
  return up ? clamp(vs, Math.max(0, can) * 0.25, 6000) : clamp(vs, -6000, -300);
}

/** Autothrust: the N1 that brings the aircraft to a speed and keeps it there. */
export function thrustForSpeed(model: AircraftModel, s: S, speed: number): number {
  return thrustFor(model, s, s.flight.vs + clamp((speed - s.flight.ias) * 0.15, -1.5, 1.2) * perKnot(s));
}

/** The pilot flies: the autopilot is off, and nobody follows the flight director for them. */
export const byHand = (s: S | SimState) => !s.flight.onGround && !s.fgc.ap && (s.manual || !s.assist);

/** One tick of hand flying: bank and turn, then the flight path the stick asks for. */
export function handFly(model: AircraftModel, s: S, dt: number, n1: number) {
  const f = s.flight;
  const i = s.input;
  f.roll = approach(f.roll, i.roll, 12 * dt);
  const turn = (1091 * Math.tan((f.roll * Math.PI) / 180)) / Math.max(80, f.gs); // °/s
  f.hdg = (f.hdg + (turn + i.yaw * 0.05) * dt + 360) % 360;

  let path = stickToPath(i.pitch);
  // Too slow: the nose drops by itself until the speed is back.
  const slow = model.performance.minSpeed(s) - f.ias;
  if (slow > 0) path = Math.min(path, -slow * 0.5);
  const vs = Math.max(60, f.gs) * FPM_PER_KT * Math.sin((path * Math.PI) / 180);
  f.vs = approach(f.vs, vs, (f.agl < 100 && vs > f.vs ? 2400 : 1300) * dt);
  f.ias = clamp(f.ias + acceleration(model, s, n1) * dt, model.performance.airspeedFloor ?? 60, model.performance.maxSpeed);
}

const notch = (v: number) => clamp(Math.round(v / STICK_STEP) * STICK_STEP, -STICK_MAX, STICK_MAX);

/** The stick notch that holds the flight path the aircraft is flying now (what a pilot would hold). */
export function heldPitch(f: S['flight']): number {
  const path = (Math.asin(clamp(f.vs / (Math.max(60, f.gs) * FPM_PER_KT), -0.3, 0.3)) * 180) / Math.PI;
  return notch(pathToStick(path));
}

/** Take over from the autopilot / flight director, starting from what the aircraft is doing now. */
function takeOver(s: S): string | void {
  if (s.flight.onGround || (byHand(s) && s.manual)) return;
  const wasAp = s.fgc.ap;
  if (wasAp) {
    s.fgc.ap = false;
    s.fgc.apDiscAt = s.t;
  }
  if (!byHand(s) || wasAp || !s.manual) {
    if (wasAp || s.assist) {
      s.input.pitch = heldPitch(s.flight);
      s.input.roll = notch(s.flight.roll);
    }
  }
  s.manual = true;
  if (wasAp) return 'Autopilot off: you have control.';
}

function stick(s: S, axis: 'pitch' | 'roll', amount: number): string | void {
  const f = s.flight;
  const msg = takeOver(s);
  s.input[axis] = clamp(Math.round(s.input[axis] + amount), -STICK_MAX, STICK_MAX);
  if (axis === 'pitch' && f.onGround && amount > 0 && s.input.pitch > 0) {
    const vr = s.flight.vrNow;
    if (vr && f.ias > 25 && f.ias < vr - 5) return `The stick is back, but at ${Math.round(f.ias)} kt the aircraft is too slow: it lifts off at VR (${vr} kt).`;
  }
  return msg;
}

/**
 * Pulling / pushing on the yoke or sidestick itself; right-click pushes. The mouse wheel does nothing
 * here on purpose: it zooms, and the yoke fills so much of the view that it was moved by accident.
 */
export const stickAction: ControlAction = {
  click: (s) => stick(s, 'pitch', STICK_STEP),
  rclick: (s) => stick(s, 'pitch', -STICK_STEP),
};

/** Throttle / thrust levers: a click moves one detent, fine moves stop in between. */
export function nextDetent(v: number, dir: number, min: number, max: number): number {
  return clamp(dir > 0 ? Math.floor(v + 1.001) : Math.ceil(v - 1.001), min, max);
}
function thrust(s: S, put: (v: number) => number) {
  // Reverse (below idle) only on the ground.
  const p = profileOf(s);
  const min = s.flight.onGround ? 0 : p.idleDetent;
  const max = p.detents.length - 1;
  setLevers(s, clamp(Math.round(put(Math.max(...s.levers)) * 20) / 20, min, max));
}

/** Controls that are not a part of the cockpit model: the flight-control pad and the keyboard. */
export const FLY_ACTIONS: Record<string, ControlAction> = {
  'fly.pitch': { wheel: (s, a) => stick(s, 'pitch', (a.dir ?? 1) * (a.value ?? STICK_STEP)) },
  'fly.roll': { wheel: (s, a) => stick(s, 'roll', (a.dir ?? 1) * (a.value ?? STICK_STEP)) },
  'fly.yaw': {
    wheel: (s, a) => {
      const max = s.flight.onGround ? STEER_MAX : STICK_MAX;
      s.input.yaw = clamp(s.input.yaw + (a.dir ?? 1) * (a.value ?? STICK_STEP), -max, max);
    },
  },
  'fly.center': {
    click: (s) => {
      Object.assign(s.input, { pitch: 0, roll: 0, yaw: 0 });
    },
  },
  'fly.center_yaw': { click: (s) => void (s.input.yaw = 0) },
  'fly.center_stick': {
    click: (s) => {
      const msg = takeOver(s);
      Object.assign(s.input, { pitch: 0, roll: 0 });
      return msg;
    },
  },
  /** Lessons: let the trainer follow the flight director again. */
  'fly.release': {
    click: (s) => {
      s.manual = false;
      Object.assign(s.input, { pitch: 0, roll: 0, yaw: 0 });
    },
  },
  'fly.brake': { click: (s, a) => void (s.input.brake = a.value ?? 1) },
  'fly.thrust': { wheel: (s, a) => thrust(s, (v) => v + (a.dir ?? 1) * (a.value ?? 0.1)) },
  'fly.detent': { wheel: (s, a) => thrust(s, (v) => nextDetent(v, a.dir ?? 1, 0, 4)) },
  'fly.throttle': { click: (s, a) => thrust(s, () => a.value ?? 0) },
};

/**
 * Rolling on the ground. `drive` is the push or braking of the engines (kt/s); the nose wheel steers with
 * the rudder / tiller, and the stick lifts the nose once the aircraft is fast enough.
 */
export function roll(model: AircraftModel, s: S, dt: number, drive: number, extraBrake: number) {
  const f = s.flight;
  const i = s.input;
  const { rw } = runwayInUse(f.airport);
  const grass = f.ias < 60 && !onPavement(toRunway(rw, f), runwayM(rw));
  const drag = 0.35 + (grass ? 0.5 : 0) + (f.ias / 170) ** 2 * 1.2;
  const brake = (s.parkBrake ? 6 : 0) + i.brake * 5 + extraBrake;
  const push = s.parkBrake ? 0 : Math.max(0, drive);
  const next = f.ias + (push + Math.min(0, drive) - (f.ias > 0.05 || push > drag + brake ? drag + brake : push)) * dt;
  f.ias = clamp(next, 0, 220);
  if (f.ias < 0.1 && push <= drag + brake) f.ias = 0;

  // Nose-wheel steering, less and less of it with speed (the tyres would only skid). The wheel is turned by
  // hydraulics at a limited rate (slower on the big aircraft), and the aircraft's mass makes the rate of turn
  // build up and die away over about a second rather than at once: a turn has to be started a little early
  // and the tiller eased off before the new heading.
  const v = f.ias * 0.5144; // m/s
  const grip = clamp(1 - (f.ias - 15) / 45, 0.12, 1);
  const slew = Math.max(15, 40 - model.wheelbase * 0.6); // deg/s
  f.steer = approach(f.steer ?? 0, clamp(i.yaw, -STEER_MAX, STEER_MAX) * grip, slew * dt);
  const angle = (f.steer * Math.PI) / 180;
  const limit = v > 0.1 ? ((1.6 / v) * 180) / Math.PI : 0;
  const rate = clamp((v * Math.tan(angle) / model.wheelbase) * (180 / Math.PI), -limit, limit);
  const lag = 0.35 + model.wheelbase / 40; // s
  f.yawRate = (f.yawRate ?? 0) + (rate - (f.yawRate ?? 0)) * Math.min(1, dt / lag);
  f.hdg = (f.hdg + f.yawRate * dt + 360) % 360;
  f.roll = approach(f.roll, 0, 20 * dt);
  f.vs = 0;
  f.gs = f.ias;

  // Rotation.
  const vr = model.vspeeds(s as SimState).vr;
  f.vrNow = vr;
  const nose = i.pitch > 0 && f.ias > vr - 8 ? Math.min(12, 5 + i.pitch * 0.25) : 0;
  f.pitch = approach(f.pitch, nose, (nose ? 4 : 3) * dt);
  if (nose && f.ias >= vr - 4 && f.pitch >= 6) {
    f.onGround = false;
    f.vs = 500;
    f.steer = 0;
    f.yawRate = 0;
    s.taxi.arrived = false;
    // In a lesson the flight director is followed from here, until the pilot moves the stick again.
    // The stick stays back as the pilot pulled it (the sim then shows the notch that holds the climb).
    if (s.assist && s.fgc.fd) {
      s.manual = false;
      i.roll = 0;
    } else s.manual = true;
    i.yaw = 0;
  }
}

/** After landing, remember where the aircraft got slow enough to leave the runway. */
export function trackArrival(s: S) {
  const f = s.flight;
  if (!f.onGround || !s.taxi.arrived) return;
  if (!s.taxi.slow) {
    const { rw } = runwayInUse(f.airport);
    s.taxi.from = clamp(toRunway(rw, f).z, 0, runwayM(rw));
    if (f.ias < 45) s.taxi.slow = true;
  }
}

/** The aircraft stands lined up near the start of the departure runway. */
export function onDepartureRunway(s: SimState): boolean {
  const f = s.flight;
  if (!f.onGround || f.ias > 30) return false;
  const { rw } = runwayInUse(nearestAirport(f.lat, f.lon).ident);
  const p = toRunway(rw, f);
  return Math.abs(p.x) < 16 && Math.abs(angleDiff(rw.hdg, f.hdg)) < 10 && p.z > -40 && p.z < runwayM(rw) * 0.3;
}
