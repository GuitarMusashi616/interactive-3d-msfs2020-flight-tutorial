/** What the exterior code needs to know about an aircraft's exterior model (each aircraft's own is in
 * src/aircraft/<id>/exterior.ts). */
import type { SimState } from '../sim/sim';

export type LightKind = 'nav_red' | 'nav_green' | 'nav_white' | 'beacon' | 'strobe' | 'landing' | 'taxi' | 'wing' | 'logo';

export interface ExteriorConfig {
  /** Nodes / materials that are effects, frost overlays, ground-service props or blur variants. */
  hidden: (name: string, parentIsRoot: boolean, materialName: string) => boolean;
  /** Clip fractions from the simulator (animations: 0–100 % of travel; surfaces are neutral at 50 %). */
  anims: (s: SimState) => Record<string, number>;
  /** Spinning parts: clip → revolutions per second. */
  spin: (s: SimState) => Record<string, number>;
  /** Clips that are landing gear (slow travel). */
  isGear: (clip: string) => boolean;
  /** Seconds for a gear clip to run from 0 to 1. */
  gearClipSeconds: number;
  lights: Record<string, LightKind>;
  /** Clips left alone (not played), so their parts keep the pose they were modelled in. */
  ignore?: RegExp;
}

/** Wheel revolutions per second for a tyre of the given radius. */
export const wheelRps = (s: SimState, r: number) => ((s.flight.onGround ? s.flight.gs : 0) * 0.5144) / (2 * Math.PI * r);
