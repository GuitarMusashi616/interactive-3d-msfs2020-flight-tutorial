/** Airbus A380: everything code-side (one chunk, see ../definitions.ts). */
import { AIRPORTS, distanceNm } from '../../sim/navdb';
import type { AircraftDefinition } from '../types';
import { A380_FMS } from './fms';
import { airbusLessonVars } from '../airbus/vars';
import { A380, A380_PERF, A380_SPEC } from './sim';
import { A380_DISPLAYS } from './displays';
import { A380_COCKPIT } from './cockpit';
import { A380_EXTERIOR } from './exterior';

export const definition: AircraftDefinition = {
  model: A380,
  fms: A380_FMS,
  perf: A380_PERF,
  displays: A380_DISPLAYS,
  cockpit: A380_COCKPIT,
  exterior: A380_EXTERIOR,
  lessonVars: (r) => ({
    ...airbusLessonVars(A380_SPEC, A380_PERF, r, true),
    zfwCg: A380_SPEC.lesson.cg,
    taxiFuel: A380_PERF.taxi!,
    alternate: AIRPORTS.filter((a) => a.ident !== r.origin.ident && a.ident !== r.dest.ident).sort(
      (a, b) => distanceNm(a, r.dest) - distanceNm(b, r.dest),
    )[0].ident,
  }),
  airbus: A380_SPEC,
};
