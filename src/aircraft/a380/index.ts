/** Airbus A380: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { pressMcdu, renderMcdu } from '../airbus/mcdu';
import { airbusLessonVars } from '../airbus/vars';
import { A380, A380_SPEC } from './sim';
import { A380_DISPLAYS } from './displays';
import { A380_COCKPIT } from './cockpit';
import { A380_EXTERIOR } from './exterior';

export const definition: AircraftDefinition = {
  model: A380,
  fms: { press: pressMcdu, render: renderMcdu },
  displays: A380_DISPLAYS,
  cockpit: A380_COCKPIT,
  exterior: A380_EXTERIOR,
  lessonVars: (r) => airbusLessonVars(A380_SPEC, r),
  airbus: A380_SPEC,
};
