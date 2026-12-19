/** Autobrake: pushbuttons (A320) or a selector with an RTO button (A380). */
import { clamp, type ControlAction, type S, type SimState } from '../sim/state';
import { settingsOf } from './index';
import type { AutobrakeState, SystemModule } from './types';

export interface AutobrakeSettings {
  /** Setting names as the ECAM shows them, index = state value ('' = off). */
  names: string[];
  /** Deceleration of each setting once the ground spoilers are up (kt/s). */
  decel: number[];
  /** Setting the preset for the final approach selects. */
  landing: number;
  /** Pushbuttons, each toggling its setting (control id → setting). */
  buttons?: Record<string, number>;
  /** Or a rotary selector (click = one position on, right-click = back). */
  selector?: string;
  /** RTO pushbutton: armed on the ground for the takeoff. */
  rtoButton?: string;
}

export function autobrake(settings: AutobrakeSettings): SystemModule<'autobrake'> {
  const b = (s: S) => s.sys.autobrake!;
  const max = settings.names.length - 1;
  const actions: Record<string, ControlAction> = {};
  for (const [id, v] of Object.entries(settings.buttons ?? {})) actions[id] = { click: (s) => void (b(s).setting = b(s).setting === v ? 0 : v) };
  if (settings.selector)
    actions[settings.selector] = {
      click: (s) => void (b(s).setting = Math.min(max, b(s).setting + 1)),
      rclick: (s) => void (b(s).setting = Math.max(0, b(s).setting - 1)),
      wheel: (s, a) => void (b(s).setting = clamp(b(s).setting + (a.dir ?? 1), 0, max)),
    };
  if (settings.rtoButton)
    actions[settings.rtoButton] = {
      click: (s) => {
        if (!s.flight.onGround) return 'RTO is armed on the ground, for the takeoff.';
        b(s).rto = !b(s).rto;
      },
    };
  return {
    name: 'autobrake',
    key: 'autobrake',
    init: (): AutobrakeState => ({ setting: 0, rto: false }),
    settings,
    actions,
    touchdown: (s) => void (b(s).rto = false),
    preset(s, id) {
      if (id === 'climb') b(s).rto = false;
      if (id === 'final') b(s).setting = b(s).setting || settings.landing;
    },
  };
}

/** The autobrake setting as the ECAM names it ('' = off). */
export function autoBrakeName(s: SimState): string {
  const set = settingsOf(s, 'autobrake');
  const b = s.sys.autobrake;
  if (!set || !b) return '';
  if (set.rtoButton && b.rto && s.flight.onGround) return 'RTO';
  return set.names[b.setting] ?? '';
}

/** The autobrake is set for takeoff (RTO armed, or MAX where there is no RTO button). */
export function takeoffBrakeSet(s: SimState): boolean {
  const set = settingsOf(s, 'autobrake');
  const b = s.sys.autobrake;
  if (!set || !b) return false;
  return set.rtoButton ? b.rto : b.setting === set.names.indexOf('MAX');
}

/** The autobrake's deceleration now (kt/s, before the ground spoilers' own). */
export function autobrakeDecel(s: SimState | S): number {
  const b = s.sys.autobrake;
  return b ? (settingsOf(s, 'autobrake')?.decel[b.setting] ?? 0) : 0;
}
