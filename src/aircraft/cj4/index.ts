/** Cessna Citation CJ4: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { WT_CDU } from './cdu';
import { CJ4, CJ4_PERF } from './sim';
import { CJ4_DISPLAYS } from './displays';
import { CJ4_COCKPIT } from './cockpit';
import { CJ4_EXTERIOR } from './exterior';

export const definition: AircraftDefinition = {
  model: CJ4,
  fms: WT_CDU,
  perf: CJ4_PERF,
  displays: CJ4_DISPLAYS,
  cockpit: CJ4_COCKPIT,
  exterior: CJ4_EXTERIOR,
};
