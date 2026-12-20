/**
 * What differs between the Airbus types that share the family code (systems, MCDU, displays): MCDU entry
 * limits, managed speeds, flight model (the speed and fuel tables are the definition's `perf`, see
 * src/fms/perf.ts; the autobrake is a system module: see a320/sim.ts). All numbers are approximate
 * EXAMPLE values, not Airbus data.
 */
import type { AircraftId } from '../ids';
import type { FmsState } from '../../fms/types';
import { climbSpeed, tripFuel, type PerfTables } from '../../fms/perf';
import { definitionOf } from '../definitions';
import { mcduOf } from './mcdu';

const LB = 0.45359237;

export interface AirbusSpec {
  // ── MCDU entry limits and managed speeds (tonnes, kt, FL) ──
  zfwMin: number;
  zfwMax: number;
  blockMax: number;
  maxFl: number;
  mach: string;
  clb: number;
  flexMax: number;
  /** Managed speed with the flap lever at 0 (in the approach), 1 and 2. */
  flapSpeeds: [clean: number, conf1: number, conf2: number];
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

}

/** The Airbus settings of an aircraft (its definition must be loaded). */
export function airbusSpec(aircraft: AircraftId): AirbusSpec {
  const spec = definitionOf(aircraft).airbus;
  if (!spec) throw new Error(`${aircraft} is not an Airbus`);
  return spec;
}

/** Weights from the MCDU INIT entries (t); null where they are missing. */
export function abWeights(f: FmsState, fuelLb: number, perf: PerfTables) {
  const ab = mcduOf(f);
  const zfw = ab.zfw;
  const fuelT = (fuelLb * LB) / 1000;
  const trip = tripFuel(perf, f.act);
  const tow = zfw != null ? zfw + (ab.block ?? fuelT) - (ab.taxiFuel ?? perf.taxi!) : null;
  const gw = zfw != null ? zfw + fuelT : null;
  return { zfw, tow, gw, lw: tow != null ? tow - trip : null, trip };
}

/** Characteristic speeds on the PFD: green dot (O), S and F. */
export interface AbMarks {
  o: number;
  s: number;
  f: number;
}

/**
 * Managed speed target for the current phase (A/THR SPEED mode with the FCU speed knob pushed).
 * In the approach each configuration slows to the speed that clears the next one, as the lesson's cues
 * ask: clean to green dot, CONF 1 to S, CONF 2 to F (never above the configuration's table speed).
 */
export function abManagedSpeed(f: FmsState, alt: number, flaps: number, v2: number, vapp: number, spec: AirbusSpec, perf: PerfTables, marks?: AbMarks): number {
  const p = mcduOf(f).phase;
  if (p === 'PREFLIGHT' || p === 'TAKEOFF') return v2 + 10;
  if (p === 'APPROACH' || flaps > 0) {
    if (flaps >= 3) return vapp;
    // Only on the way down: after takeoff the flaps retract on the table speeds.
    const arriving = p === 'APPROACH' || p === 'DESCENT';
    const mark = marks && arriving ? [marks.o, marks.s, marks.f][flaps] : Infinity;
    return Math.max(vapp, Math.min(spec.flapSpeeds[flaps as 0 | 1 | 2], Math.floor(mark)));
  }
  if (alt < 10000) return 250;
  return climbSpeed(perf, alt);
}
