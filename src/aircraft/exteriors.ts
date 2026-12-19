/** Each aircraft's exterior-model wiring (scene code: kept apart from the profiles). */
import type { AircraftId } from './ids';
import type { ExteriorConfig } from '../scene/exteriorConfig';
import { CJ4_EXTERIOR } from './cj4/exterior';
import { A320_EXTERIOR } from './a320/exterior';
import { A380_EXTERIOR } from './a380/exterior';

export const EXTERIORS: Record<AircraftId, ExteriorConfig> = { cj4: CJ4_EXTERIOR, a320: A320_EXTERIOR, a380: A380_EXTERIOR };
