/** Exterior lights on multi-position selectors (STROBE OFF/AUTO/ON, LAND, NOSE), driving `s.lights`. */
import { clamp, type ControlAction, type S } from '../sim/state';
import type { ExtLightsState, SystemModule } from './types';

/** Overhead 3-position switch: click = up one position, right-click = down one. */
export const sel3 = (get: (s: S) => number, put: (s: S, v: number) => void, max = 2): ControlAction => ({
  click: (s) => put(s, Math.min(max, get(s) + 1)),
  rclick: (s) => put(s, Math.max(0, get(s) - 1)),
  wheel: (s, a) => put(s, clamp(get(s) + (a.dir ?? 1), 0, max)),
});

export function lightSelectors(ids = { strobe: 'lights.strobe', land: 'lights.land', nose: 'lights.nose' }): SystemModule<'extLights'> {
  const l = (s: S) => s.sys.extLights!;
  return {
    name: 'light selectors',
    key: 'extLights',
    init: (): ExtLightsState => ({ strobe: 0, nose: 0, land: 0 }),
    actions: {
      [ids.strobe]: sel3((s) => l(s).strobe, (s, v) => (l(s).strobe = v)),
      [ids.land]: sel3((s) => l(s).land, (s, v) => (l(s).land = v)),
      [ids.nose]: sel3((s) => l(s).nose, (s, v) => (l(s).nose = v)),
    },
    tick(s) {
      const a = l(s);
      s.lights.strobe = a.strobe === 2 || (a.strobe === 1 && !s.flight.onGround);
      s.lights.landing = a.land === 2;
      s.lights.taxi = a.nose >= 1;
    },
  };
}
