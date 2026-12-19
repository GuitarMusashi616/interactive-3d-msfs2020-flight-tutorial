/** Each aircraft's displays (kept apart from the profiles: they bring the drawing code). */
import type { AircraftId } from './ids';
import type { DisplaySet } from '../displays/types';
import { CJ4_DISPLAYS } from './cj4/displays';
import { A320_DISPLAYS } from './a320/displays';
import { A380_DISPLAYS } from './a380/displays';

export const DISPLAYS: Record<AircraftId, DisplaySet> = { cj4: CJ4_DISPLAYS, a320: A320_DISPLAYS, a380: A380_DISPLAYS };
