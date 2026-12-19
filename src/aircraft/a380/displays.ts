import type { ScreenId } from '../../displays/types';
import { baroText } from '../../displays/drawA320';
import { drawFcuA380, drawMfdFms } from '../../displays/drawA380';
import { airbusDisplays } from '../airbus/displays';

/**
 * A380 (FlyByWire): screen mesh name → display. DYN_SCREEN is one mesh with a material per small
 * display (standby instruments, clock, battery voltmeter): those go by material name.
 */
export const A380_SCREENS: Record<string, ScreenId | null> = {
  SCREEN_DU_PFDL: 'pfd1',
  SCREEN_DU_PFDR: 'pfd2',
  SCREEN_DU_NDL: 'nd1',
  SCREEN_DU_NDR: 'nd2',
  SCREEN_DU_EWD: 'ewd',
  SCREEN_DU_SD: 'sd',
  SCREEN_DU_MFDL: 'cdu1',
  SCREEN_DU_MFDR: 'cdu2',
  SCREEN_AUTOPILOT: 'fcu',
  SCREEN_ISIS_1: 'stby',
  $BAT: 'bat1',
  SCREEN_ISIS_2: 'blank',
  $RTPI: 'blank',
  $CLOCK: 'blank',
  SCREEN_OIT_LEFT: 'blank',
  SCREEN_OIT_RIGHT: 'blank',
  SCREEN_RMP_1: 'blank',
  SCREEN_RMP_2: 'blank',
  SCREEN_RMP_3: 'blank',
  SCREEN_EFB: 'blank',
  SCREEN_EFB_FO: 'blank',
};

export const A380_DISPLAYS = airbusDisplays(
  { pfd2: 'pfd1', cdu2: 'cdu1' },
  {
    // The FMS pages are on the MFD; the FCU is the A380's own glareshield panel.
    cdu1: (_id, g, W, H, s) => drawMfdFms(g, W, H, s),
    fcu: (_id, g, W, H, s) => drawFcuA380(g, W, H, s, baroText(s)),
  },
);
