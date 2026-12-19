/** Lesson template variables of the Airbus types: the example load and the speeds it gives. */
import type { RouteInfo } from '../../sim/navdb';
import type { AirbusSpec } from './spec';

export function airbusLessonVars(spec: AirbusSpec, r: RouteInfo): Record<string, string | number> {
  const [b0, bPerNm, bMin, bMax] = spec.block;
  const blockT = Math.round(Math.min(bMax, Math.max(bMin, b0 + r.distanceNm * bPerNm)) * 10) / 10;
  const zfw = spec.lesson.zfw;
  const tow = zfw + blockT - spec.taxi;
  const tos = spec.takeoffSpeeds(tow);
  const app = spec.approachSpeeds(tow - (spec.trip[0] + r.distanceNm * spec.trip[1]), 4);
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
