/** Lesson template variables of the Airbus types: the example load and the speeds it gives. */
import type { RouteInfo } from '../../sim/navdb';
import type { AirbusSpec } from './spec';
import { landingSpeeds, takeoffSpeeds, tripFuelFor, type PerfTables } from '../../fms/perf';

export function airbusLessonVars(spec: AirbusSpec, perf: PerfTables, r: RouteInfo): Record<string, string | number> {
  const [b0, bPerNm, bMin, bMax] = spec.block;
  const blockT = Math.round(Math.min(bMax, Math.max(bMin, b0 + r.distanceNm * bPerNm)) * 10) / 10;
  const zfw = spec.lesson.zfw;
  const tow = zfw + blockT - perf.taxi!;
  const tos = takeoffSpeeds(perf, tow);
  const app = landingSpeeds(perf, tow - tripFuelFor(perf, r.distanceNm), 4);
  return {
    zfw,
    zfwEntry: `${zfw.toFixed(1)}/${spec.lesson.cg}`,
    block: blockT,
    v1: tos.v1,
    vr: tos.vr,
    v2: tos.v2,
    flex: 50,
    vapp: app.vapp,
    qnh: '1013',
    dh: 200,
  };
}
