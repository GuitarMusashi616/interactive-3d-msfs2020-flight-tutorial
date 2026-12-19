/** What the generic simulation needs from an aircraft model (see cj4.ts and a320.ts). */
import type { AircraftId } from '../config';
import type { RouteInfo } from './route';
import type { ControlAction, S, SimState } from './state';
import type { Performance } from './flying';
import type { Systems } from '../systems/types';

export interface Vspeeds {
  v1: number;
  vr: number;
  v2: number;
  vapp: number;
  /** Takeoff / approach speeds have been set by the pilot (FMS), so the bugs are shown. */
  toSet: boolean;
  appSet: boolean;
}

export type PresetId = 'gate' | 'runway' | 'climb' | 'cruise' | 'descent' | 'tod' | 'approach' | 'final' | 'rollout';

export interface AircraftModel {
  id: AircraftId;
  /** The aircraft's system modules: state sections, ticks, their controls (see src/systems). */
  sys: Systems;
  /** Every cockpit control: the modules' and the aircraft's own. */
  actions: Record<string, ControlAction>;
  /** Captain-side displays powered. */
  powerLeft(s: SimState): boolean;
  /** Everything else (other displays, CDU / MCDU). */
  powerAvionics(s: SimState): boolean;
  /** Annunciator lamps (DC power). */
  powerLamps(s: SimState): boolean;
  vspeeds(s: SimState): Vspeeds;
  performance: Performance;
  /** Nose wheel to main gear (m): how tightly it turns. */
  wheelbase: number;
  /** Speed (kt) the climb, descent and takeoff modes hold with the pitch. */
  pitchSpeed(s: S): number;
  /** On the ground: push (+) or reverse (−) of the engines, and the brakes that work by themselves (kt/s). */
  groundForces(s: S, n1: number): { drive: number; brake: number };
  /** Lessons only: the trainer keeps the speed within these limits (kt). The thrust sets it in between. */
  speedLimits(s: S): [min: number, max: number];
  /** Flight pad: what the active autothrust does (aircraft with `autothrust`). */
  athrNote?(s: SimState): string;
  /** Called once on touchdown, after the generic code reset the autopilot and the modules' hooks ran. */
  touchdown(s: S): void;
  /** Aircraft-specific state for a scenario preset (after the generic code placed the aircraft and the modules' presets). */
  preset(s: S, id: PresetId, r: RouteInfo): void;
  /** Fuel loaded for a trip (lb). */
  tripFuelLb(r: RouteInfo): number;
  /** Fuel flow per running engine, relative to the CJ4's. */
  burnScale: number;
}
