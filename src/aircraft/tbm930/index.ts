/** Daher TBM 930: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { columnListVars } from '../../fms/lessons';
import { GTC } from './gtc';
import { TBM, TBM_PERF } from './sim';
import { TBM_DISPLAYS } from './displays';
import { TBM_COCKPIT } from './cockpit';
import { TBM_EXTERIOR } from './exterior';

export const definition: AircraftDefinition = {
  model: TBM,
  fms: GTC,
  perf: TBM_PERF,
  displays: TBM_DISPLAYS,
  cockpit: TBM_COCKPIT,
  exterior: TBM_EXTERIOR,
  /** Flight plan: three route lines a page (rows 3–5). */
  lessonVars(r) {
    return {
      ...columnListVars(r, { rows: 3, firstRow: 3 }),
      /** Example BARO minimums: 200 ft above the runway. */
      gtcMins: Math.round((r.arrRwy.elevFt + 200) / 10) * 10,
    };
  },
};
