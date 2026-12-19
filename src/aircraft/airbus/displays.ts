import { power, type SimState } from '../../sim/sim';
import { drawCdu } from '../../displays/cdu';
import { baroText, drawAbNd, drawAbPfd, drawEwd, drawFcu, drawIsis, drawLcd, drawSd } from './draw';
import type { DisplaySet, ScreenId } from '../../displays/types';
import { abSys } from './sys';

type Draw = DisplaySet['draw'];

/** The Airbus displays; a plane replaces the screens it draws its own way (`own`). */
export function airbusDisplays(sameAs: DisplaySet['sameAs'], own: Partial<Record<ScreenId, Draw>> = {}): DisplaySet {
  return {
    sameAs,
    powered(id, s) {
      if (id === 'blank') return false;
      if (id === 'bat1' || id === 'bat2') return batteryShown(id, s);
      if (id === 'stby') return power.lamps(s);
      return power.avionics(s);
    },
    draw(id, g, W, H, s) {
      const mine = own[id];
      if (mine) return mine(id, g, W, H, s);
      switch (id) {
        case 'pfd1':
        case 'pfd2':
          return drawAbPfd(g, W, H, s);
        case 'nd1':
        case 'nd2':
          return drawAbNd(g, W, H, s, id === 'nd2');
        case 'ewd':
          return drawEwd(g, W, H, s);
        case 'sd':
          return drawSd(g, W, H, s);
        case 'cdu1':
        case 'cdu2':
          return drawCdu(g, W, H, s);
        case 'stby':
          return drawIsis(g, W, H, s);
        case 'fcu':
          return drawFcu(g, W, H, s);
        case 'baro1':
        case 'baro2':
          return drawLcd(g, W, H, baroText(s));
        case 'bat1':
        case 'bat2':
          return drawLcd(g, W, H, batteryShown(id, s) ? '28.2' : '');
      }
    },
  };
}

const batteryShown = (id: 'bat1' | 'bat2', s: SimState) => abSys(s).elec.bat[id === 'bat1' ? 0 : 1] || power.avionics(s);
