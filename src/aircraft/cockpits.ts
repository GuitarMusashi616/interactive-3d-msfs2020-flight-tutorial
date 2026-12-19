/** Each aircraft's cockpit-model wiring (scene code: kept apart from the profiles). */
import type { AircraftId } from './ids';
import type { CockpitConfig } from '../scene/cockpitConfig';
import { CJ4_COCKPIT } from './cj4/cockpit';
import { A320_COCKPIT } from './a320/cockpit';
import { A380_COCKPIT } from './a380/cockpit';

export const COCKPITS: Record<AircraftId, CockpitConfig> = { cj4: CJ4_COCKPIT, a320: A320_COCKPIT, a380: A380_COCKPIT };
