import type { ScreenId } from '../../displays/types';
import { airbusDisplays } from '../airbus/displays';

/** A320: screen mesh / node name → display (null = hidden duplicate, 'blank' = dark glass). */
export const A320_SCREENS: Record<string, ScreenId | null> = {
  CPT_PFD_SCREEN: 'pfd1',
  CPT_ND_SCREEN: 'nd1',
  FO_PFD_SCREEN: 'pfd2',
  FO_ND_SCREEN: 'nd2',
  EWD_SCREEN: 'ewd',
  ECAM_SCREEN: 'sd',
  FMS1_SCREEN: 'cdu1',
  FMS2_SCREEN: 'cdu2',
  ISIS_SCREEN: 'stby',
  FCU_SCREEN: 'fcu',
  CPT_BARO_SCREEN: 'baro1',
  FO_BARO_SCREEN: 'baro2',
  BATT1_SCREEN: 'bat1',
  BATT2_SCREEN: 'bat2',
  CPT_EWD_SCREEN: null,
  FO_EWD_SCREEN: null,
  CPT_EWD_SCREEN_TFR: null,
  FO_EWD_SCREEN_TFR: null,
  CPT_PFD_SCREEN_TFR: null,
  CPT_ND_SCREEN_TFR: null,
  FO_PFD_SCREEN_TFR: null,
  FO_ND_SCREEN_TFR: null,
  EWD_SCREEN_TFR: null,
  ECAM_SCREEN_TFR: null,
  CPT_DCDU_SCREEN: 'blank',
  FO_DCDU_SCREEN: 'blank',
  RADIOS_SCREENS: 'blank',
  RUDDER_TRIM_SCREEN: 'blank',
  CLOCK_CHR_SCREEN: 'blank',
  CLOCK_ET_SCREEN: 'blank',
  CLOCK_UTC_SCREEN: 'blank',
  TCAS_SCREEN: 'blank',
  CPT_EFB_SCREEN: 'blank',
  FO_EFB_SCREEN: 'blank',
};

export const A320_DISPLAYS = airbusDisplays({ pfd2: 'pfd1', cdu2: 'cdu1', baro2: 'baro1' });
