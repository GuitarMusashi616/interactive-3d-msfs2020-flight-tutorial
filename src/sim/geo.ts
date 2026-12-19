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
  // + = aircraft LEFT of the inbound course (so the needle sits to the right: fly right).
  const xtkNm = d * Math.sin((angleDiff(back, brgFromThr) * Math.PI) / 180);
  const locDev = clamp(angleDiff(back, brgFromThr) / 2.5, -2.5, 2.5); // dots (±2.5° full scale)
  const gsAlt = rw.elevFt + 50 + d * 318;
  const gsDev = clamp((f.alt - gsAlt) / Math.max(150, d * 60), -2.5, 2.5); // + = above
  return { rw, apt: apt!, d, xtkNm, locDev, gsAlt, gsDev, course: rw.ils.course, freqOk: s.fms.nav1 === rw.ils.freq };
}
