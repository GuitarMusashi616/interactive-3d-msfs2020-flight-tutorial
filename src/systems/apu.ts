/** Auxiliary power unit: MASTER SW, START, BLEED. */
import { approach, latch, type S, type SimState } from '../sim/state';
import type { ApuState, SystemModule } from './types';

export interface ApuSettings {
  /** The ECU has power (MASTER SW works). */
  powered(s: SimState): boolean;
  /** Message when it hasn't. */
  noPower: string;
}

export function apu(settings: ApuSettings): SystemModule<'apu'> {
  const a = (s: S) => s.sys.apu!;
  return {
    name: 'apu',
    key: 'apu',
    init: (): ApuState => ({ master: false, starting: false, n: 0, avail: false, bleed: false }),
    actions: {
      'apu.master': {
        click: (s) => {
          if (!settings.powered(s as SimState)) return settings.noPower;
          const u = a(s);
          u.master = !u.master;
          if (!u.master) {
            u.starting = false;
            u.avail = false;
            u.bleed = false;
          }
        },
        rclick: (s) => {
          const u = a(s);
          if (!u.master) return 'Already OFF: left-click to switch it ON.';
          Object.assign(u, { master: false, starting: false, avail: false, bleed: false });
        },
      },
      'apu.start': {
        click: (s) => {
          const u = a(s);
          if (!u.master) return 'Press the APU MASTER SW first (the APU flap opens and the ECU powers up).';
          if (u.avail) return 'The APU is already running (AVAIL).';
          u.n = Math.min(u.n, 5);
          u.starting = true;
        },
      },
      'apu.bleed': latch((s) => a(s).bleed, (s, v) => (a(s).bleed = v)),
    },
    tick(s, dt) {
      // ~25 s start (shortened), AVAIL at 95 %.
      const u = a(s);
      if (u.master && u.starting) {
        u.n = Math.min(100, u.n + 4.5 * dt);
        if (u.n >= 95) {
          u.avail = true;
          u.starting = false;
        }
      } else if (u.avail) u.n = approach(u.n, 100, 5 * dt);
      else u.n = approach(u.n, 0, 6 * dt);
      if (!u.master) u.avail = false;
    },
    patched(s, written) {
      // A lesson step that switches the APU off stops it; one that leaves it AVAIL has it running.
      const u = a(s);
      if (written.has('sys.apu.master') && !u.master) Object.assign(u, { avail: false, starting: false, bleed: false, n: 0 });
      else if (u.avail) Object.assign(u, { master: true, starting: false, n: 100 });
    },
  };
}
