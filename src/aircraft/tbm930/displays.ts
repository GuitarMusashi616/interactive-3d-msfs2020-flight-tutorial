import { drawGtc, drawMfd, drawPfd, drawStbyAttitude, drawStbySpeedAlt, standbyPowered } from './draw';
import { busOn } from './sim';
import type { DisplaySet, ScreenId } from '../../displays/types';

/**
 * TBM 930: glTF material name → display. The WT_* meshes carry these; the older AS_* screen meshes
 * under them (PFD_Screens, MFD_Screens, TSC_Screens_*) are hidden. `null` = hidden.
 */
export const TBM_SCREENS: Record<string, ScreenId | null> = {
  PFD_Screen_L: 'pfd1',
  PFD_Screen_R: 'pfd2',
  MFD_Screen: 'mfd1',
  TSC_Screen_L: 'cdu1',
  TSC_Screen_R: 'cdu2',
  AttitudeDisplay: 'stby',
  SpeedDisplay: 'stby2',
  PFD_Screens: null,
  MFD_Screens: null,
  TSC_Screens_1: null,
  TSC_Screens_2: null,
};

export const TBM_DISPLAYS: DisplaySet = {
  // The right PFD and the right touch controller show the same pages as the left ones in this trainer.
  sameAs: { pfd2: 'pfd1', cdu2: 'cdu1' },
  powered: (id, s) => (id === 'stby' || id === 'stby2' ? standbyPowered(s) : busOn(s)),
  draw(id, g, W, H, s) {
    if (id === 'pfd1' || id === 'pfd2') drawPfd(g, W, H, s);
    else if (id === 'mfd1') drawMfd(g, W, H, s);
    else if (id === 'stby') drawStbyAttitude(g, W, H, s);
    else if (id === 'stby2') drawStbySpeedAlt(g, W, H, s);
    else drawGtc(g, W, H, s);
  },
};
