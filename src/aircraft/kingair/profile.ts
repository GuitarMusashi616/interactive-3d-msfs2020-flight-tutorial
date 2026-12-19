import type { AircraftProfile } from '../types';

/** Flap lever positions (degrees): UP, APPROACH, DOWN. */
export const KA_FLAPS = [0, 14, 35];

export const KINGAIR_PROFILE: AircraftProfile = {
  id: 'kingair',
  title: 'Beechcraft King Air 350i',
  short: 'King Air',
  flightId: 'N350KA',
  subtitle: 'Asobo King Air 350i · twin turboprop',
  assets: 'kingair',
  family: 'turboprop',
  cduName: 'MFD',
  fms: { kind: 'g3x', startPage: 'FPL', directEngagesNav: false, unpowered: 'AVIONICS MASTER off' },
  // Power levers: BETA / REVERSE below flight IDLE (ground only), then the power settings.
  detents: ['REV', 'IDLE', 'CRZ', 'CLB', 'TO'],
  idleDetent: 1,
  flapSteps: KA_FLAPS,
  flapLabel: (v) => (v === 0 ? 'UP' : v === 14 ? 'APPR' : 'DOWN'),
  fuelUnit: 'LB',
  managedSpeed: false,
  autothrust: false,
  altSelInit: 0,
  // PT6A: N1 is the gas generator (Ng), N2 the propeller (100 % = 1,700 RPM); low idle.
  engineIdle: { n1: 62, n2: 62, itt: 560, minN2: 45 },
  presetSpeeds: { climb: 150, cruise: 220, final: 110 },
  eyeHeight: 2.3,
  maxCruiseAlt: 35000,
  rangeNm: 1800,
  walk: { min: [-0.6, 0.5, -3.5], max: [0.6, 1.35, 2.2] },
  span: 17.6,
  cduFrame: ['cdu.screen', 'cdu.fpln', 'cdu.l1', 'cdu.r6'],
  cduOnPanel: true,
  hideableYokes: true,
  engines: 2,
  engineLever: [0, 1],
  audio: { fanHz: 110, fanGain: 0.05, whineHz: 2600, apuGain: 0, raCalls: [500, 100, 50, 40, 30, 20, 10], airbusAlerts: false, parkingBrakePan: -0.2 },
};
