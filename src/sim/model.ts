/** What the generic simulation needs from an aircraft model (see cj4.ts and a320.ts). */
import type { AircraftId } from '../config';
import type { RouteInfo } from './navdb';
import type { ControlAction, S, SimState } from './state';

export interface Vspeeds {
  v1: number;
  vr: number;
  v2: number;
  vapp: number;
  /** Takeoff / approach speeds have been set by the pilot (FMS), so the bugs are shown. */
  toSet: boolean;
  appSet: boolean;
}

export type PresetId = 'gate' | 'runway' | 'climb' | 'cruise' | 'descent' | 'approach' | 'final' | 'rollout';

export interface AircraftModel {
  id: AircraftId;
  actions: Record<string, ControlAction>;
  /** Captain-side displays powered. */
  powerLeft(s: SimState): boolean;
  /** Everything else (other displays, CDU / MCDU). */
  powerAvionics(s: SimState): boolean;
  /** Annunciator lamps (DC power). */
  powerLamps(s: SimState): boolean;
  vspeeds(s: SimState): Vspeeds;
  /** Engines and aircraft systems, every tick. */
  systems(s: S, dt: number): void;
  /** Ground speed change for this tick (sets s.flight.ias) for the average N1 of the running engines. */
  groundSpeed(s: S, dt: number, n1: number): void;
  /** Airborne speed change for this tick (sets s.flight.ias). */
  airSpeed(s: S, dt: number, n1: number): void;
  /** Called once on touchdown, after the generic code reset the autopilot. */
  touchdown(s: S): void;
  /** Aircraft-specific state for a scenario preset (after the generic code placed the aircraft). */
  preset(s: S, id: PresetId, r: RouteInfo): void;
  /** Fuel loaded for a trip (lb). */
  tripFuelLb(r: RouteInfo): number;
}
