/** Airbus A310-300: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { AIRBUS_MCDU } from '../airbus/mcdu';
import { airbusLessonVars } from '../airbus/vars';
import { A310, A310_PERF, A310_SPEC } from './sim';
import { A310_DISPLAYS } from './displays';
import { A310_COCKPIT } from './cockpit';
import { A310_EXTERIOR } from './exterior';

export const definition: AircraftDefinition = {
  model: A310,
  // The A310's MCDU pages work like the A320's (INIT, F-PLN, the TO/APPR performance page…).
  fms: AIRBUS_MCDU,
  perf: A310_PERF,
  displays: A310_DISPLAYS,
  cockpit: A310_COCKPIT,
  exterior: A310_EXTERIOR,
  lessonVars: (r) => airbusLessonVars(A310_SPEC, A310_PERF, r),
  airbus: A310_SPEC,
};
