import { power } from '../../sim/sim';
import { drawMfd, drawPfd, drawStby } from './draw';
import type { DisplaySet, ScreenId } from '../../displays/types';

/** King Air: glTF screen mesh name → display. Both PFD meshes use the $AS1000_PFD texture; the MFD is in the middle. */
export const KA_SCREENS: Record<string, ScreenId> = {
  AS1000_PFD_Screen: 'pfd1',
  AS1000_MFD_Screen: 'mfd1',
  AS1000_PFD_Screen_ID_2: 'pfd2',
  AttitudeBackup: 'stby',
};

export const KA_DISPLAYS: DisplaySet = {
  sameAs: {},
  // The pilot's PFD and the standby run on the battery; the MFD and the copilot's PFD on the avionics bus.
  powered: (id, s) => (id === 'pfd1' || id === 'stby' ? power.left(s) : power.avionics(s)),
  draw(id, g, W, H, s) {
    if (id === 'pfd1' || id === 'pfd2') drawPfd(g, W, H, s, id === 'pfd2');
    else if (id === 'mfd1') drawMfd(g, W, H, s);
    else drawStby(g, W, H, s);
  },
};
