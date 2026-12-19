/** Route-aware geometry helpers shared by the aircraft models, the flight model and the displays. */
import { bearingDeg, distanceNm, findAirport, type Airport } from './navdb';
import { currentRoute } from './route';
import { approachOf } from '../fms/plan';
import { angleDiff, clamp, type SimState } from './state';

/** The nearer of the flight's origin and destination (scenery, ground elevation, touchdown). */
export function nearestAirport(lat: number, lon: number): Airport {
  const r = currentRoute();
  const p = { lat, lon };
  return distanceNm(p, r.origin) <= distanceNm(p, r.dest) ? r.origin : r.dest;
}

/** Localizer / glideslope geometry for the loaded ILS approach. */
export function ilsGeometry(s: SimState) {
  const app = approachOf(s.fms.act);
  const apt = s.fms.act.dest ? findAirport(s.fms.act.dest) : undefined;
  const rw = app && apt?.runways.find((r) => r.id === app.runway);
  if (!rw?.ils) return null;
  const f = s.flight;
  const d = distanceNm(rw, f);
  const brgFromThr = bearingDeg(rw, f); // runway → aircraft
  const back = (rw.ils.course + 180) % 360;
  const off = angleDiff(back, brgFromThr); // angle off the extended centreline, seen from the threshold
  // + = aircraft LEFT of the inbound course (so the needle sits to the right: fly right).
  const xtkNm = d * Math.sin((off * Math.PI) / 180);
  /** Distance out along the extended centreline (NM): negative once past the threshold. */
  const along = d * Math.cos((off * Math.PI) / 180);
  /**
   * Inside the localizer's front course coverage (±35° out to 25 NM): on the approach side of the runway.
   * Past the threshold, or beside it, the beams give nothing to capture or follow.
   */
  const front = along > 0.3 && Math.abs(off) < 35 && d < 25;
  const locDev = clamp(off / 2.5, -2.5, 2.5); // dots (±2.5° full scale)
  const gsAlt = rw.elevFt + 50 + Math.max(0, along) * 318;
  const gsDev = clamp((f.alt - gsAlt) / Math.max(150, Math.max(0, along) * 60), -2.5, 2.5); // + = above
  return { rw, apt: apt!, d, along, front, xtkNm, locDev, gsAlt, gsDev, course: rw.ils.course, freqOk: s.fms.nav1 === rw.ils.freq };
}
