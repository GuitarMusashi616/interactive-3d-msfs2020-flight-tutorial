/** Daher TBM 930: everything code-side (one chunk, see ../definitions.ts). */
import type { AircraftDefinition } from '../types';
import { APPROACHES, SIDS } from '../../sim/navdb';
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
  /** Where the route's departure, approach and transition are on the GTC's DEPARTURE / APPROACH pages. */
  lessonVars(r) {
    const sid = Math.max(0, (SIDS[r.origin.ident] ?? []).findIndex((x) => x.name === r.sid.name));
    const apps = APPROACHES[r.dest.ident] ?? [];
    const app = Math.max(0, apps.findIndex((x) => x.name === r.approach.name));
    const tr = Math.max(0, (apps[app]?.transitions ?? []).findIndex((x) => x.name === r.iaf));
    return {
      gtcSidLsk: `L${sid + 1}`,
      gtcSidLskLower: `l${sid + 1}`,
      gtcApprLsk: `R${app + 1}`,
      gtcApprLskLower: `r${app + 1}`,
      gtcTransLsk: `L${tr + 2}`,
      gtcTransLskLower: `l${tr + 2}`,
      /** Example BARO minimums: 200 ft above the runway. */
      gtcMins: Math.round((r.arrRwy.elevFt + 200) / 10) * 10,
    };
  },
};
