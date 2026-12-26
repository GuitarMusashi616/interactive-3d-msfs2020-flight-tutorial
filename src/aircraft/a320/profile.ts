import type { AircraftProfile } from '../types';
import { AIRBUS, AIRBUS_AUDIO } from '../airbus/profile';

export const A320_PROFILE: AircraftProfile = {
  ...AIRBUS,
  id: 'a320',
  title: 'Airbus A320neo V2',
  short: 'A320neo',
  flightId: 'AAL1623',
  subtitle: 'iniBuilds A320neo V2 · airliner',
  assets: 'a320',
  cduName: 'MCDU',
  fms: { kind: 'airbus', startPage: 'MENU', directEngagesNav: true, unpowered: 'no AC power' },
  presetSpeeds: { climb: 165, cruise: 280, final: 135 },
  eyeHeight: 5.0,
  maxCruiseAlt: 39000,
  rangeNm: 3400,
  walk: { min: [-0.75, 0.55, 10.75], max: [0.75, 1.55, 13.0] },
  cabin: {
    // The aisle, standing, from the cockpit door (z ≈ 10.9) to the aft galley.
    walk: { min: [-0.6, 0.55, -13.6], max: [0.6, 1.7, 10.9] },
    doorZ: 10.8,
    seating: 'single-aisle',
    lights: '^CABIN_LIGHT_CABIN_(ROOF|SIDE)$',
    seatbelt: '^CABIN_LIGHT_SEATBELT$',
    noSmoking: '^CABIN_LIGHT_NO_SMOKING$',
    exit: '^CABIN_LIGHT_(SIGNS|FLOOR)$',
  },
  span: 35.8,
  cduFrame: ['cdu.screen', 'cdu.l1', 'cdu.r1', 'cdu.l6', 'cdu.r6', 'cdu.z', 'cdu.dir', 'cdu.clr'],
  engines: 2,
  engineLever: [0, 1],
  audio: { ...AIRBUS_AUDIO, fanHz: 66, fanGain: 0.09 },
};
