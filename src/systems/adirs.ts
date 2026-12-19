/** Air data / inertial reference units: mode selectors and the alignment. */
import { clamp, type ControlAction, type S, type SimState } from '../sim/state';
import type { AdirsState, SystemModule } from './types';

export interface AdirsSettings {
  /** Selector control ids (one per unit). */
  controls: string[];
  /** Alignment time (s); several minutes in the aircraft. */
  alignS: number;
  /** The units have power to align. */
  powered(s: SimState): boolean;
}

export function adirs(settings: AdirsSettings): SystemModule<'adirs'> {
  const d = (s: S) => s.sys.adirs!;
  const selector = (i: number): ControlAction => ({
    // OFF / NAV / ATT: click = NAV, right-click = OFF.
    click: (s) => void (d(s).modes[i] = 1),
    rclick: (s) => {
      d(s).modes[i] = 0;
      d(s).align = 0;
    },
    wheel: (s, a) => {
      d(s).modes[i] = clamp(d(s).modes[i] + (a.dir ?? 1), 0, 2);
      if (d(s).modes[i] === 0) d(s).align = 0;
    },
  });
  return {
    name: 'adirs',
    key: 'adirs',
    init: (): AdirsState => ({ modes: settings.controls.map(() => 0), align: 0 }),
    actions: Object.fromEntries(settings.controls.map((id, i) => [id, selector(i)])),
    tick(s, dt) {
      const u = d(s);
      if (settings.powered(s as SimState) && u.modes.every((m) => m > 0)) u.align = Math.min(1, u.align + dt / settings.alignS);
      else if (!u.modes.some((m) => m > 0)) u.align = 0;
    },
    patched(s) {
      const u = d(s);
      if (u.modes.every((m) => m > 0) && u.align > 0) u.align = 1;
    },
    preset(s, id) {
      if (id === 'gate') return;
      const u = d(s);
      u.modes = u.modes.map(() => 1);
      u.align = 1;
    },
  };
}

export const irsAligned = (s: SimState) => !!s.sys.adirs && s.sys.adirs.align >= 1 && s.sys.adirs.modes.every((m) => m > 0);
