/** Airbus A320neo: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { AIRBUS_MCDU } from '../airbus/mcdu';
import { airbusLessonVars } from '../airbus/vars';
import { A320, A320_PERF, A320_SPEC } from './sim';
import { A320_DISPLAYS } from './displays';
import { A320_COCKPIT } from './cockpit';
import { A320_EXTERIOR } from './exterior';

export const definition: AircraftDefinition = {
  model: A320,
  fms: AIRBUS_MCDU,
  perf: A320_PERF,
  displays: A320_DISPLAYS,
  cockpit: A320_COCKPIT,
  exterior: A320_EXTERIOR,
  lessonVars: (r) => airbusLessonVars(A320_SPEC, A320_PERF, r),
  airbus: A320_SPEC,
};
