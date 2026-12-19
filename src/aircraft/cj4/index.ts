/** Cessna Citation CJ4: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { WT_CDU } from './cdu';
import { CJ4, CJ4_PERF } from './sim';
import { CJ4_DISPLAYS } from './displays';
import { CJ4_COCKPIT } from './cockpit';
import { CJ4_EXTERIOR } from './exterior';
import { columnListVars } from '../../fms/lessons';

export const definition: AircraftDefinition = {
  model: CJ4,
  fms: WT_CDU,
  perf: CJ4_PERF,
  displays: CJ4_DISPLAYS,
  cockpit: CJ4_COCKPIT,
  exterior: CJ4_EXTERIOR,
  /** FPLN: the SID line, then the route; two route lines on page 1 (LSK 4–5), five on the next pages. */
  lessonVars: (r) => columnListVars(r, { rows: 5, firstRow: 1, before: r.sid ? 1 : 0, firstPage: { rows: 2, firstRow: 4 } }),
};
