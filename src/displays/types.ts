import type { SimState } from '../sim/sim';

export type ScreenId =
  | 'pfd1'
  | 'pfd2'
  | 'mfd1'
  | 'mfd2'
  | 'nd1'
  | 'nd2'
  | 'ewd'
  | 'sd'
  | 'cdu1'
  | 'cdu2'
  | 'stby'
  | 'stby2'
  | 'clock'
  | 'mcpIas'
  | 'mcpHdg'
  | 'mcpAlt'
  | 'mcpVs'
  | 'fcu'
  | 'baro1'
  | 'baro2'
  | 'bat1'
  | 'bat2'
  | 'eng'
  | 'trp'
  | 'fuel'
  | 'irs'
  | 'radios'
  | 'loadsheet'
  | 'blank';

/** One aircraft's displays (see src/aircraft/<id>/displays.ts). */
export interface DisplaySet {
  cduHit?(s: SimState, u: number, v: number): string | undefined;
  /** Screens that always show the same picture as another one share its canvas and texture. */
  sameAs: Partial<Record<ScreenId, ScreenId>>;
  /** The screen has power (otherwise it is dark). */
  powered(id: ScreenId, s: SimState): boolean;
  /** Draws a screen's picture on a W × H canvas. */
  draw(id: ScreenId, g: CanvasRenderingContext2D, W: number, H: number, s: SimState): void;
}
