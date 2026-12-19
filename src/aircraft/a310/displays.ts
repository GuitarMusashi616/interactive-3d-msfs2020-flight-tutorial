import type { ScreenId } from '../../displays/types';
import { airbusDisplays } from '../airbus/displays';
import { drawLoadsheet, drawRadios } from './pedestal';
import { drawInspection } from './inspection';
import { drawEadi, drawEcamWarn, drawEngCounters, drawFcuA310, drawFuelLcd, drawIrs, drawTrp } from './draw';

/**
 * A310 (iniBuilds): screen mesh name → display. The four FCU windows and the two EFIS-panel windows
 * share the $FCU atlas: they are all the one 'fcu' canvas (see cockpit.ts).
 */
export const A310_SCREENS: Record<string, ScreenId | null> = {
  ND_CAPT003: 'pfd1',
  ND_FO003: 'pfd2',
  ND_CAPT002: 'nd1',
  ND_FO002: 'nd2',
  ECAM_CAPT002: 'ewd',
  ECAM_FO006: 'sd',
  FMS1_SCREEN: 'cdu1',
  FMS2_SCREEN: 'cdu2',
  LCD_Speed: 'fcu',
  LCD_HDG_SEL: 'fcu',
  LCD_ALT_SEL: 'fcu',
  LCD_VS_Sel: 'fcu',
  EFIS_CAPT_screen: 'fcu',
  EFIS_FO_Screen: 'fcu',
  LCD_Engine_Gauges: 'eng',
  TCS_GLASS003: 'trp',
  FUEL_GAUGE: 'fuel',
  IRS_DISPLAY: 'irs',
  VOR_CAPT_SCREEN002: 'radios',
  TCAS_Glass006: 'blank',
  TCAS_Glass007: 'blank',
  screen001: 'loadsheet',
  screen002: 'loadsheet',
};

/** The FCU meshes, mapped from one shared atlas region (not stretched one by one). */
export const A310_FCU_MESHES = new Set(['LCD_Speed', 'LCD_HDG_SEL', 'LCD_ALT_SEL', 'LCD_VS_Sel', 'EFIS_CAPT_screen', 'EFIS_FO_Screen']);

export const A310_DISPLAYS = airbusDisplays(
  { pfd2: 'pfd1', cdu2: 'cdu1' },
  {
    pfd1: (_id, g, W, H, s) => drawEadi(g, W, H, s),
    radios: (_id, g, W, H, s) => drawRadios(g, W, H, s),
    loadsheet: (_id, g, W, H, s) => drawLoadsheet(g, W, H, s),
    sd: (_id, g, W, H, s) => drawInspection(g, W, H, s),
    ewd: (_id, g, W, H, s) => drawEcamWarn(g, W, H, s),
    fcu: (_id, g, W, H, s) => drawFcuA310(g, W, H, s),
    eng: (_id, g, W, H, s) => drawEngCounters(g, W, H, s),
    trp: (_id, g, W, H, s) => drawTrp(g, W, H, s),
    fuel: (_id, g, W, H, s) => drawFuelLcd(g, W, H, s),
    irs: (_id, g, W, H, s) => drawIrs(g, W, H, s),
  },
);
