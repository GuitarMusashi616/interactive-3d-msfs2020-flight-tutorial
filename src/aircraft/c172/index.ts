import { lessonEntries, pagedKeys, procIndexes, selText } from '../../fms/lessons';
import type { AircraftDefinition } from '../types';
import { C172_COCKPIT } from './cockpit';
import { C172_DISPLAYS } from './displays';
import { C172_EXTERIOR } from './exterior';
import { G1000 } from './g1000';
import { C172, C172_PERF } from './sim';

export const definition: AircraftDefinition = {
  model: C172,
  fms: G1000,
  perf: C172_PERF,
  displays: C172_DISPLAYS,
  cockpit: C172_COCKPIT,
  exterior: C172_EXTERIOR,
  lessonVars(r) {
    const indexes = procIndexes(r);
    const keys = (index: number) => pagedKeys(index, 'L', 6);
    return {
      rwyKeys: keys(indexes.rwy),
      sidKeys: keys(indexes.sid),
      sidTransKeys: keys(indexes.sidTrans + 1),
      starKeys: keys(indexes.star),
      starTransKeys: keys(indexes.starTrans + 1),
      apprKeys: keys(indexes.appr),
      appTransKeys: keys(indexes.appTrans + 1),
      c172DescentAlt: Math.round(r.cfAlt / 100) * 100,
      c172IlsStandby: Math.round(Number(r.ils.freq) * 100),
      c172Course: Math.round(r.ils.course) % 360 || 360,
      route: lessonEntries({ ...r, route: r.route.map((e) => ({ ...e, via: 'DIRECT' })) }).map((e) => ({
        routePageKeys: keys(e.i + 2).slice(0, -1),
        routeRowKeys: keys(e.i + 2).slice(-1),
        sel: e.sel,
        selText: selText(e),
      })),
    };
  },
};
