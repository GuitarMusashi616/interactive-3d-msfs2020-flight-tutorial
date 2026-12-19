/** Beechcraft King Air 350i: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { APPROACHES, SIDS, type RouteInfo } from '../../sim/navdb';
import { G3X } from './g3x';
import { KINGAIR, KA_PERF } from './sim';
import { KA_DISPLAYS } from './displays';
import { KA_COCKPIT } from './cockpit';
import { KA_EXTERIOR } from './exterior';

/** Rows of the G3X DEPARTURE / APPROACH lists that hold the route's SID, approach and transition. */
function g3xLessonVars(r: RouteInfo) {
  const row = (i: number) => Math.max(0, i) + 1;
  const sid = row((SIDS[r.origin.ident] ?? []).findIndex((x) => x.name === r.sid.name));
  const apps = APPROACHES[r.dest.ident] ?? [];
  const app = row(apps.findIndex((a) => a.name === r.approach.name));
  const trans = row(r.approach.transitions.findIndex((t) => t.name === r.iaf));
  return {
    g3xSidLsk: `L${sid}`,
    g3xSidLskLower: `l${sid}`,
    g3xAprLsk: `L${app}`,
    g3xAprLskLower: `l${app}`,
    g3xTransLsk: `R${trans}`,
    g3xTransLskLower: `r${trans}`,
  };
}

export const definition: AircraftDefinition = {
  model: KINGAIR,
  fms: G3X,
  perf: KA_PERF,
  displays: KA_DISPLAYS,
  cockpit: KA_COCKPIT,
  exterior: KA_EXTERIOR,
  lessonVars: g3xLessonVars,
};
