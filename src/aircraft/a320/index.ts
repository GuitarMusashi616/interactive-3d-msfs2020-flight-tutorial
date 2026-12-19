/** Airbus A320neo: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { pressMcdu, renderMcdu } from '../airbus/mcdu';
import { airbusLessonVars } from '../airbus/vars';
import { A320, A320_SPEC } from './sim';
import { A320_DISPLAYS } from './displays';
import { A320_COCKPIT } from './cockpit';
import { A320_EXTERIOR } from './exterior';

export const definition: AircraftDefinition = {
  model: A320,
  fms: { press: pressMcdu, render: renderMcdu },
  displays: A320_DISPLAYS,
  cockpit: A320_COCKPIT,
  exterior: A320_EXTERIOR,
  lessonVars: (r) => airbusLessonVars(A320_SPEC, r),
  airbus: A320_SPEC,
};
