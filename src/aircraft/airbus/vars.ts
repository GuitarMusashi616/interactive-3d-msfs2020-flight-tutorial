/** Lesson template variables of the Airbus types: the example load and the speeds it gives. */
import type { RouteInfo } from '../../sim/route';
import type { AirbusSpec } from './spec';
import { landingSpeeds, takeoffSpeeds, tripFuelFor, type PerfTables } from '../../fms/perf';
import { lessonEntries, lskTarget, procIndexes, scrolledKeys, type LessonVars } from '../../fms/lessons';
import { sidsFor, starsFor } from '../../fms/plan';
import { standardPlan } from '../../sim/route';

/**
 * Where the route's procedures are on the DEPARTURE / ARRIVAL tabs (rows 2–5, UP scrolls; "NO SID",
 * "NO TRANS", "NO STAR" end the lists), and the AIRWAYS page entries: VIA / TO on rows 1–5 (typed then
 * the line key on the MCDU; the line key, the text and ENTER on the A380 MFD).
 */
export function airbusListVars(r: RouteInfo, mfd: boolean): LessonVars {
  const idx = procIndexes(r);
  const plan = standardPlan(r);
  const pick = (i: number, none: number) => (i >= 0 ? i : none);
  const keys = {
    rwyKeys: scrolledKeys(idx.rwy),
    sidKeys: scrolledKeys(pick(idx.sid, sidsFor({ ...plan, sid: null }).length)),
    sidTransKeys: scrolledKeys(pick(idx.sidTrans, r.sid?.transitions.length ?? 0)),
    apprKeys: scrolledKeys(idx.appr),
    appTransKeys: scrolledKeys(idx.appTrans),
    starKeys: scrolledKeys(pick(idx.star, starsFor({ ...plan, star: null }).length)),
    starTransKeys: scrolledKeys(pick(idx.starTrans, r.star?.transitions.length ?? 0)),
  };
  const out: LessonVars = { ...keys };
  for (const [k, v] of Object.entries(keys)) out[k.replace('Keys', 'Target')] = lskTarget(v);
  out.sidTransAb = r.sidTrans ?? 'NO TRANS';
  out.starTransAb = r.starTrans ?? 'NO TRANS';
  out.appTransAb = r.appTrans === 'VECTORS' ? 'NO VIA' : r.appTrans;
  out.route = lessonEntries(r).map((e) => {
    const row = Math.min(e.i + 1, 5);
    const via = e.awy ? e.via : 'DCT';
    return {
      viaAb: via,
      viaKeys: mfd ? [`L${row}`, via, 'ENT'] : [via, `L${row}`],
      toKeys: mfd ? [`R${row}`, e.to, 'ENT', ...e.sel] : [e.to, `R${row}`, ...e.sel],
      viaTarget: `cdu.l${row}`,
      toTarget: `cdu.r${row}`,
      toWhy: e.awy
        ? `You only give the point where you leave the airway: the computer adds every waypoint up to ${e.to} by itself.`
        : `A direct leg: no VIA is needed. A TO typed on an empty line is a straight line (DCT) to ${e.to}.`,
      row,
    };
  });
  return out;
}

export function airbusLessonVars(spec: AirbusSpec, perf: PerfTables, r: RouteInfo, mfd = false): LessonVars {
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
    ...airbusListVars(r, mfd),
  };
}
