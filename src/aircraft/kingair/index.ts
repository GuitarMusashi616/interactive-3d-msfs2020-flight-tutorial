/** Beechcraft King Air 350i: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { columnListVars } from '../../fms/lessons';
import { G3X } from './g3x';
import { KINGAIR, KA_PERF } from './sim';
import { KA_DISPLAYS } from './displays';
import { KA_COCKPIT } from './cockpit';
import { KA_EXTERIOR } from './exterior';

export const definition: AircraftDefinition = {
  model: KINGAIR,
  fms: G3X,
  perf: KA_PERF,
  displays: KA_DISPLAYS,
  cockpit: KA_COCKPIT,
  exterior: KA_EXTERIOR,
  /** FPL: three route lines a page (rows 3–5). */
  lessonVars: (r) => columnListVars(r, { rows: 3, firstRow: 3 }),
};
