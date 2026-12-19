/** The moving-map state (`s.map`, CJ4 MFD): range and format. */
import { distanceNm } from './navdb';
import { activeLeg } from './lnav';
import type { SimState } from './state';

export const MAP_RANGES = [5, 10, 25, 50, 100, 200, 300];
export const MAP_FORMATS = ['ARC', 'ROSE', 'PLAN'] as const;
/** Range of the MFD map (NM): the one selected, or one that shows the next waypoint. */
export function mapRange(s: SimState): number {
  if (s.map.range) return s.map.range;
  const to = activeLeg(s.fms)?.to;
  const d = to ? distanceNm(s.flight, to) : 10;
  return s.flight.onGround && d < 5 ? 5 : (MAP_RANGES.find((r) => r >= d * 1.25) ?? 300);
}
