import type { AircraftProfile } from '../types';

/** Power lever positions, aft to forward (see TBM_DETENTS in sim.ts for what each one does). */
export const TBM_DETENTS = ['CUT OFF', 'LO IDLE', 'HI IDLE', 'FLT IDLE', 'CRZ', 'MAX'];
/** Index of FLT IDLE: the first position of the power range (the three below it are the start gate). */
export const TBM_FLT_IDLE = 3;

export const TBM930_PROFILE: AircraftProfile = {
  id: 'tbm930',
  title: 'Daher TBM 930',
  short: 'TBM 930',
  flightId: 'N930TB',
  subtitle: 'Garmin G3000 · single-engine turboprop',
  assets: 'tbm930',
  family: 'turboprop',
  cduName: 'GTC',
  // The touch controller opens on the MFD home page.
  fms: { kind: 'gtc', startPage: 'HOME', directEngagesNav: false, unpowered: 'no electrical power' },
  // One power lever: the start gate (CUT OFF / LO IDLE / HI IDLE, propeller feathered), then the power range.
  detents: TBM_DETENTS,
  idleDetent: TBM_FLT_IDLE,
  flapSteps: [0, 10, 34],
  flapLabel: (v) => (v === 0 ? 'UP' : v === 10 ? 'TO' : 'LDG'),
  fuelUnit: 'LB',
  managedSpeed: false,
  autothrust: false,
  altSelInit: 0,
  // n1 is the torque (%) in this model, n2 the gas generator speed (Ng %).
  engineIdle: { n1: 8, n2: 66, itt: 560, minN2: 60 },
  presetSpeeds: { climb: 125, cruise: 200, final: 85 },
  eyeHeight: 2.1,
  maxCruiseAlt: 31000,
  // ~124 kt at 2,000 → 600 ft/min: about 500 ft per NM on average up to FL300 (an airliner: ~300).
  climbFtPerNm: 500,
  rangeNm: 1700,
  walk: { min: [-0.45, 0.6, -0.9], max: [0.45, 1.1, 0.35] },
  span: 12.8,
  cduFrame: ['cdu.screen', 'cdu.l1', 'cdu.r1', 'cdu.l6', 'cdu.r6', 'cdu.home', 'cdu.ent'],
  hideableYokes: true,
  // The AP / TRIM DISC button is on the yoke: a step that uses it shows the yoke.
  yokeControls: ['ap.ap_disc'],
  engines: 1,
  engineLever: [0],
  // A five-blade propeller at 2,000 rpm: a ~170 Hz blade tone; the PT6A's compressor whine on top.
  audio: { fanHz: 170, fanGain: 0.07, whineHz: 3000, apuGain: 0, raCalls: [500, 100, 50, 40, 30, 20, 10], airbusAlerts: false, parkingBrakePan: -0.2 },
};
