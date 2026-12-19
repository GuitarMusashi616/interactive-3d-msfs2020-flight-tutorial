/**
 * FMS core: performance. Each aircraft gives its speeds and fuel as data tables (its definition's
 * `perf`); the formulas that read them are shared. All numbers in the tables are EXAMPLE values from
 * made-up linear fits, not manufacturer data.
 */
import type { AircraftId } from '../aircraft/ids';
import { definitionOf } from '../aircraft/definitions';
import { planDistance, planLegs } from './plan';
import type { Plan } from './types';

/** A value that grows linearly with weight: `at` the reference weight `ref`, plus `per` for each unit above it. */
export interface Linear {
  ref: number;
  at: number;
  per: number;
}

export interface PerfTables {
  /** Takeoff: V1 from the takeoff weight; VR and V2 are V1 plus these; VT (CJ4 flaps-up speed) if any. */
  takeoff: { v1: Linear; vr: number; v2: number; vt?: number };
  /**
   * Landing: VLS (VREF) from the landing weight, plus `conf[n]` for landing flap setting n; VAPP is VLS
   * plus `vapp`. Airbus characteristic speeds: F and S as multiples of VLS, green dot (O) from the weight.
   */
  landing: { vls: Linear; vapp: number; conf?: Record<number, number>; f?: number; s?: number; o?: Linear };
  /** Managed climb speed: `low` below `lowBelow` ft, then at most `max`, less by `per` kt a foot above `from` ft. */
  climb?: { low: number; lowBelow: number; max: number; from: number; per: number };
  /** Trip fuel: base + per NM of the active plan (the front end's weight unit). */
  trip: [base: number, perNm: number];
  /** Taxi fuel (front end's weight unit). */
  taxi?: number;
}

export const linear = (l: Linear, x: number) => l.at + (x - l.ref) * l.per;

/** The performance tables of an aircraft (its definition must be loaded). */
export const perfOf = (aircraft: AircraftId): PerfTables => definitionOf(aircraft).perf;

export function takeoffSpeeds(p: PerfTables, tow: number) {
  const v1 = Math.round(linear(p.takeoff.v1, tow));
  return { v1, vr: v1 + p.takeoff.vr, v2: v1 + p.takeoff.v2, vt: p.takeoff.vt ?? 0 };
}

/** Landing speeds for a landing weight and flap setting (`conf`: CONF 3 = 3, FULL = 4). */
export function landingSpeeds(p: PerfTables, lw: number, conf = 0) {
  const t = p.landing;
  const vls = Math.round(linear(t.vls, lw) + (t.conf?.[conf] ?? 0));
  return {
    vls,
    vapp: vls + t.vapp,
    f: Math.round(vls * (t.f ?? 1)),
    s: Math.round(vls * (t.s ?? 1)),
    o: t.o ? Math.round(linear(t.o, lw)) : 0,
  };
}

export function climbSpeed(p: PerfTables, alt: number): number {
  const c = p.climb!;
  return Math.round(alt < c.lowBelow ? c.low : Math.min(c.max, c.max - (alt - c.from) * c.per));
}

/** Trip fuel of a distance (NM). */
export const tripFuelFor = (p: PerfTables, distNm: number) => p.trip[0] + distNm * p.trip[1];

/** Trip fuel of a plan (0 without a route). */
export function tripFuel(p: PerfTables, plan: Plan): number {
  const legs = planLegs(plan);
  return legs.length > 1 ? tripFuelFor(p, planDistance(legs)) : 0;
}
