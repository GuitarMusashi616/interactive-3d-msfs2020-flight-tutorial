/**
 * What differs between the Airbus types that share the family code (systems, MCDU, displays): weights,
 * speeds, climb, autobrake. All numbers are approximate EXAMPLE values, not Airbus data.
 */
import type { AircraftId } from '../ids';
import type { FmsState } from '../../sim/fms';
import { planDistance, planLegs } from '../../sim/fms';
import { definitionOf } from '../definitions';

const LB = 0.45359237;

export interface AirbusSpec {
  // ── MCDU entry limits and managed speeds (tonnes, kt, FL) ──
  zfwMin: number;
  zfwMax: number;
  blockMax: number;
  /** Taxi fuel (t). */
  taxi: number;
  /** Trip fuel (t): base + per NM. */
  trip: [base: number, perNm: number];
  maxFl: number;
  mach: string;
  clb: number;
  flexMax: number;
  /** Suggested takeoff speeds for a takeoff weight (t). */
  takeoffSpeeds(towT: number): { v1: number; vr: number; v2: number };
  /** VLS / VAPP / characteristic speeds (F, S, green dot) for a landing weight (t) and CONF 3 / FULL. */
  approachSpeeds(lwT: number, conf: number): { vls: number; vapp: number; f: number; s: number; o: number };
  /** Managed speed with the flap lever at 0 (in the approach), 1 and 2. */
  flapSpeeds: [clean: number, conf1: number, conf2: number];
  /** Managed climb speed by altitude: 250 kt below 10,000 ft, less in thin air. */
  climbSpeed(alt: number): number;
  /** Weights (t) used while the MCDU has none: takeoff, landing (speed bugs), landing (APPR page). */
  guess: { tow: number; lw: number; apprLw: number };
  /** The lessons' example load: zero-fuel weight (t) and its CG (%). */
  lesson: { zfw: number; cg: number };

  // ── flight model ──
  wheelbase: number;
  /** Climb rate (ft/min) by altitude at climb thrust and the reference weight. */
  climb: [number, number][];
  /** Reference takeoff weight (t) for the climb rate table. */
  refTow: number;
  glideSpeed: number;
  /** Minimum speed per flap lever position. */
  minSpeed: number[];
  maxSpeed: number;
  /** Block fuel (t) for a trip: base + per NM, within [min, max]. */
  block: [base: number, perNm: number, min: number, max: number];
  /** Fuel flow per running engine, relative to the CJ4's. */
  burnScale: number;

  // ── autobrake ──
  /** Deceleration (kt/s) per selector position, once the ground spoilers are out. */
  autobrake: number[];
  /** ECAM names per selector position ('' = off). */
  autobrakeNames: string[];
  /** Takeoff: an RTO push button (A380), or the MAX setting (A320). */
  rto: boolean;
  /** Selector position for landing. */
  landingAutobrake: number;
}

/** The Airbus settings of an aircraft (its definition must be loaded). */
export function airbusSpec(aircraft: AircraftId): AirbusSpec {
  const spec = definitionOf(aircraft).airbus;
  if (!spec) throw new Error(`${aircraft} is not an Airbus`);
  return spec;
}

/** Weights from the MCDU INIT entries (t); null where they are missing. */
export function abWeights(f: FmsState, fuelLb: number, spec: AirbusSpec) {
  const zfw = f.ab.zfw;
  const fuelT = (fuelLb * LB) / 1000;
  const legs = planLegs(f.act);
  const trip = legs.length > 1 ? spec.trip[0] + planDistance(legs) * spec.trip[1] : 0;
  const tow = zfw != null ? zfw + (f.ab.block ?? fuelT) - spec.taxi : null;
  const gw = zfw != null ? zfw + fuelT : null;
  return { zfw, tow, gw, lw: tow != null ? tow - trip : null, trip };
}

/** Managed speed target for the current phase (A/THR SPEED mode with the FCU speed knob pushed). */
export function abManagedSpeed(f: FmsState, alt: number, flaps: number, v2: number, vapp: number, spec: AirbusSpec): number {
  const p = f.ab.phase;
  if (p === 'PREFLIGHT' || p === 'TAKEOFF') return v2 + 10;
  if (p === 'APPROACH' || flaps > 0) {
    if (flaps >= 3) return vapp;
    if (flaps === 2) return Math.max(vapp, spec.flapSpeeds[2]);
    if (flaps === 1) return Math.max(vapp, spec.flapSpeeds[1]);
    return Math.max(vapp, spec.flapSpeeds[0]);
  }
  if (alt < 10000) return 250;
  return spec.climbSpeed(alt);
}
