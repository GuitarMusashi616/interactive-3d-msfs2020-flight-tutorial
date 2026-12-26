import type { AircraftDefinition } from '../types';
import { columnListVars } from '../../fms/lessons';
import { B747, B747_CDU, B747_PERF } from './sim';
import { B747_COCKPIT } from './cockpit';
import { B747_DISPLAYS } from './displays';
import { B747_EXTERIOR } from './exterior';

export const definition: AircraftDefinition = {
  model: B747, perf: B747_PERF, fms: B747_CDU, cockpit: B747_COCKPIT,
  displays: B747_DISPLAYS, exterior: B747_EXTERIOR,
  lessonVars: r => columnListVars(r, { rows: 5, firstRow: 1, before: r.sid ? 1 : 0, firstPage: { rows: 2, firstRow: 4 } }),
};
