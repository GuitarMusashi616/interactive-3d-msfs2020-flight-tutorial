import type { AircraftProfile } from '../types';
import { AIRBUS, AIRBUS_AUDIO } from '../airbus/profile';

export const A380_PROFILE: AircraftProfile = {
  ...AIRBUS,
  id: 'a380',
  title: 'Airbus A380X',
  short: 'A380',
  subtitle: 'FlyByWire A380X · double-deck airliner',
  assets: 'a380',
  cduName: 'MFD',
  // The FMS is on the MFD, which opens on the flight plan.
  fms: { kind: 'airbus', startPage: 'AFPLN', directEngagesNav: true, unpowered: 'no AC power' },
  presetSpeeds: { climb: 175, cruise: 290, final: 140 },
  eyeHeight: 7.9,
  maxCruiseAlt: 43000,
  rangeNm: 8000,
  walk: { min: [-0.8, 2.5, 30.6], max: [0.8, 3.6, 32.4] },
  span: 79.8,
  // The FMS pages are on the MFD (beside the lower ECAM); the KCCU keyboard is in front of the pedestal.
  cduFrame: ['cdu.screen', 'cdu.l1', 'cdu.r6', 'cdu.z', 'cdu.init', 'cdu.fpln'],
  engines: 4,
  engineLever: [0, 0, 1, 1],
  audio: { ...AIRBUS_AUDIO, fanHz: 50, fanGain: 0.12 },
  phoneTextures: { color: 512, data: 256 },
};
