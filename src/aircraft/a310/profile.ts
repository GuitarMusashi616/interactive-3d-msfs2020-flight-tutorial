import type { AircraftProfile } from '../types';
import { AIRBUS, AIRBUS_AUDIO } from '../airbus/profile';

/**
 * A310-300 (iniBuilds, in the sim's base package). An Airbus of the first generation: a conventional
 * two-crew cockpit with control columns, an FCU with PROFILE / LVL/CH / HDG SEL / NAV buttons, a thrust
 * rating panel, EFIS (EADI / EHSI) and ECAM CRTs, and electromechanical engine gauges.
 */
export const A310_PROFILE: AircraftProfile = {
  ...AIRBUS,
  id: 'a310',
  title: 'Airbus A310-300',
  short: 'A310',
  flightId: 'DLH2710',
  subtitle: 'iniBuilds A310-300 · classic widebody',
  assets: 'a310',
  cduName: 'MCDU',
  fms: { kind: 'airbus', startPage: 'STATUS', directEngagesNav: true, unpowered: 'no AC power' },
  // The thrust levers have no detents: the autothrottle drives them to the limit chosen on the thrust
  // rating panel (TO/GA, FLX TO, MCT, CL). The trainer keeps those limits as lever positions.
  detents: ['REV', 'IDLE', 'CL', 'FLX/MCT', 'TO/GA'],
  // Slats / flaps: 0, 15/0, 15/15, 15/20, 30/40.
  flapLabel: (v: number) => ['0', '15/0', '15/15', '15/20', '30/40'][v] ?? String(v),
  // The A310 FCU shows a speed in its window at power-up: PROFILE takes the FMS speeds.
  managedSpeed: true,
  presetSpeeds: { climb: 170, cruise: 290, final: 140 },
  eyeHeight: 5.6,
  maxCruiseAlt: 41000,
  rangeNm: 4800,
  walk: { min: [-0.75, 0.85, 14.6], max: [0.75, 1.85, 16.0] },
  span: 43.9,
  cduFrame: ['cdu.screen', 'cdu.l1', 'cdu.r1', 'cdu.l6', 'cdu.r6', 'cdu.z', 'cdu.dir', 'cdu.clr'],
  guideFirstCduNode: true,
  hideableYokes: false,
  engines: 2,
  engineLever: [0, 1],
  // GE CF6-80C2: a big slow fan.
  audio: { ...AIRBUS_AUDIO, fanHz: 58, fanGain: 0.1 },
};
