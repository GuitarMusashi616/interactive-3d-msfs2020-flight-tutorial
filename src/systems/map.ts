/** The moving map (CJ4 MFD, Airbus ND): range and format, set with the aircraft's knobs. */
import { distanceNm } from '../sim/navdb';
import { activeLeg } from '../sim/lnav';
import { clamp, type ControlAction, type S, type SimState } from '../sim/state';
import { settingsOf } from './index';
import type { MapState, SystemModule } from './types';

export interface MapSettings {
  /** Short name on the map buttons ("Map", "ND") and the group's accessible name. */
  label: string;
  title: string;
  ranges: number[];
  formats: readonly string[];
  initial: { range: number; format: number };
  /** Range 0 = automatic: the next waypoint stays on the map (pushing the range knob selects it). */
  autoRange: boolean;
  /** Airport and data overlays (CJ4 MFD). */
  overlays: boolean;
  /** Range knob: wheel / ± changes the range (and, with `autoRange`, a push selects automatic). */
  rangeControl: string;
  /** Format control; `cycle` = a button that steps round, else a selector (click on, right-click back). */
  formatControl: string;
  formatCycles: boolean;
}

/** Range of the map (NM): the one selected, or (automatic) one that shows the next waypoint. */
export function mapRange(s: SimState): number {
  const m = s.sys.map;
  if (!m) return 0;
  if (m.range) return m.range;
  const ranges = settingsOf(s, 'map')?.ranges ?? [10];
  const to = activeLeg(s.fms)?.to;
  const d = to ? distanceNm(s.flight, to) : 10;
  return s.flight.onGround && d < 5 ? ranges[0] : (ranges.find((r) => r >= d * 1.25) ?? ranges[ranges.length - 1]);
}

/** One range step closer (−1) or further (+1). */
export function zoomMap(s: S, dir: number) {
  const ranges = settingsOf(s, 'map')!.ranges;
  const i = ranges.indexOf(mapRange(s as SimState));
  s.sys.map!.range = ranges[clamp(i + dir, 0, ranges.length - 1)];
}

export function movingMap(settings: MapSettings): SystemModule<'map'> {
  const m = (s: S) => s.sys.map!;
  const n = settings.formats.length;
  const actions: Record<string, ControlAction> = {
    [settings.rangeControl]: settings.autoRange
      ? { click: (s) => void (m(s).range = 0), wheel: (s, a) => zoomMap(s, a.dir ?? 1) }
      : { click: (s) => zoomMap(s, 1), rclick: (s) => zoomMap(s, -1), wheel: (s, a) => zoomMap(s, a.dir ?? 1) },
    [settings.formatControl]: settings.formatCycles
      ? { click: (s) => void (m(s).format = (m(s).format + 1) % n) }
      : {
          click: (s) => void (m(s).format = Math.min(n - 1, m(s).format + 1)),
          rclick: (s) => void (m(s).format = Math.max(0, m(s).format - 1)),
          wheel: (s, a) => void (m(s).format = clamp(m(s).format + (a.dir ?? 1), 0, n - 1)),
        },
  };
  return {
    name: 'moving map',
    key: 'map',
    settings,
    init: (): MapState => ({ ...settings.initial, ...(settings.overlays ? { airports: true, data: true } : {}) }),
    actions,
  };
}
