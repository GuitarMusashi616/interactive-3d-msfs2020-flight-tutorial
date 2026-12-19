/** Airbus A380: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { AIRBUS_MCDU } from '../airbus/mcdu';
import { airbusLessonVars } from '../airbus/vars';
import { A380, A380_PERF, A380_SPEC } from './sim';
import { A380_DISPLAYS } from './displays';
import { A380_COCKPIT } from './cockpit';
import { A380_EXTERIOR } from './exterior';

export const definition: AircraftDefinition = {
  model: A380,
  fms: AIRBUS_MCDU,
  perf: A380_PERF,
  displays: A380_DISPLAYS,
  cockpit: A380_COCKPIT,
  exterior: A380_EXTERIOR,
  lessonVars: (r) => airbusLessonVars(A380_SPEC, A380_PERF, r),
  airbus: A380_SPEC,
};
