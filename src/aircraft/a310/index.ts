/** Airbus A310-300: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { A310_MCDU } from './mcdu';
import { airbusLessonVars } from '../airbus/vars';
import { A310, A310_PERF, A310_SPEC } from './sim';
import { A310_DISPLAYS } from './displays';
import { A310_COCKPIT } from './cockpit';
import { A310_EXTERIOR } from './exterior';

export const definition: AircraftDefinition = {
  model: A310,
  fms: A310_MCDU,
  perf: A310_PERF,
  displays: A310_DISPLAYS,
  cockpit: A310_COCKPIT,
  exterior: A310_EXTERIOR,
  lessonVars: (r) => airbusLessonVars(A310_SPEC, A310_PERF, r),
  airbus: A310_SPEC,
};
