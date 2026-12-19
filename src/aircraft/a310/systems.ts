/** The A310's own system module: the thrust rating panel (TRP) on the centre instrument panel. */
import type { SystemModule, TrpState } from '../../systems';
import { clamp, type ControlAction, type S, type SimState } from '../../sim/state';

/** N1 limit (%) of each TRP mode (EXAMPLE values; FLX falls with the flexible temperature). */
export function trpLimit(s: SimState): { mode: TrpState['mode']; n1: number; flex: number } {
  const t = s.sys.trp ?? { mode: 'TO', flex: 0 };
  const n1 = t.mode === 'TO' ? 96.2 : t.mode === 'FLX' ? (t.flex ? 96.2 - Math.max(0, t.flex - 30) * 0.28 : 96.2) : t.mode === 'MCT' ? 93.4 : t.mode === 'CL' ? 90.8 : 87.5;
  return { mode: t.mode, n1: Math.round(n1 * 10) / 10, flex: t.flex };
}

export const TRP_MODES: Record<string, TrpState['mode']> = {
  'trp.toga': 'TO',
  'trp.flx': 'FLX',
  'trp.mct': 'MCT',
  'trp.cl': 'CL',
  'trp.cr': 'CR',
};

/**
 * Thrust rating panel: mode pushbuttons (TO/GA, FLX TO, MCT, CL, CR), AUTO (the computer picks the mode
 * by flight phase) and the TEMP knob for the flexible takeoff temperature. It sets the N1 limit the
 * autothrottle and the engine gauges show; the lever positions still set the thrust in this trainer.
 */
export function thrustRatingPanel(): SystemModule<'trp'> {
  const t = (s: S) => s.sys.trp!;
  const mode = (m: TrpState['mode']): ControlAction => ({ click: (s) => void (t(s).mode = m) });
  const temp = (s: S, d: number) => {
    // Turning the knob from 0 starts at 30 °C (below that a flexible takeoff makes no sense).
    const v = t(s).flex || 29;
    t(s).flex = clamp(v + d, 30, 70);
    t(s).mode = 'FLX';
  };
  return {
    name: 'thrust rating panel',
    key: 'trp',
    init: (): TrpState => ({ mode: 'TO', flex: 0 }),
    actions: {
      ...Object.fromEntries(Object.entries(TRP_MODES).map(([id, m]) => [id, mode(m)])),
      'trp.auto': {
        click: (s) => {
          const f = s.flight;
          t(s).mode = f.onGround ? (t(s).flex ? 'FLX' : 'TO') : 'CL';
          return 'AUTO: the thrust limit follows the flight phase (takeoff, then CL after the thrust reduction).';
        },
      },
      'trp.flex_temp': {
        click: (s) => temp(s, 1),
        rclick: (s) => temp(s, -1),
        wheel: (s, a) => temp(s, (a.dir ?? 1) * (a.fast ? 5 : 1)),
      },
    },
    tick(s) {
      // After takeoff the limit changes to CL at the thrust reduction altitude.
      const u = t(s);
      if (!s.flight.onGround && s.flight.agl > 1500 && (u.mode === 'TO' || u.mode === 'FLX') && s.fgc.vert !== 'TO') u.mode = 'CL';
    },
    preset(s, id) {
      const u = t(s);
      u.mode = id === 'gate' || id === 'runway' ? 'TO' : id === 'climb' ? 'FLX' : 'CL';
      if (id === 'climb') u.flex = 50;
    },
  };
}
