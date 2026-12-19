import { power } from '../../sim/sim';
import { drawCdu } from '../../displays/cdu';
import { drawMfd, drawMfd2, drawPfd, drawStby } from './draw';
import type { DisplaySet, ScreenId } from '../../displays/types';

/** CJ4: glTF material name → display. */
export const CJ4_SCREENS: Record<string, ScreenId> = {
  PFD_Screen_L: 'pfd1',
  PFD_Screen_R: 'pfd2',
  MFD_Screen_L: 'mfd1',
  MFD_Screen_R: 'mfd2',
  FMS_Screen_L: 'cdu1',
  FMS_Screen_R: 'cdu2',
  AttitudeBackup_Screen: 'stby',
};

export const CJ4_DISPLAYS: DisplaySet = {
  sameAs: { cdu2: 'cdu1' },
  powered: (id, s) => (id === 'pfd1' || id === 'mfd1' || id === 'stby' ? power.left(s) : power.avionics(s)),
  draw(id, g, W, H, s) {
    if (id === 'pfd1' || id === 'pfd2') drawPfd(g, W, H, s, id === 'pfd2');
    else if (id === 'mfd1') drawMfd(g, W, H, s);
    else if (id === 'mfd2') drawMfd2(g, W, H, s);
    else if (id === 'stby') drawStby(g, W, H, s);
    else drawCdu(g, W, H, s);
  },
};
