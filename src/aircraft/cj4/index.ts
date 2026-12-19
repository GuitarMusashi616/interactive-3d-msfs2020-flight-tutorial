/** Cessna Citation CJ4: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { pressKey, renderCdu } from '../../sim/fms';
import { CJ4 } from './sim';
import { CJ4_DISPLAYS } from './displays';
import { CJ4_COCKPIT } from './cockpit';
import { CJ4_EXTERIOR } from './exterior';

export const definition: AircraftDefinition = {
  model: CJ4,
  fms: { press: pressKey, render: renderCdu },
  displays: CJ4_DISPLAYS,
  cockpit: CJ4_COCKPIT,
  exterior: CJ4_EXTERIOR,
};
