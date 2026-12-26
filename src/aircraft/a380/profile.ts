import type { AircraftProfile } from '../types';
import { AIRBUS, AIRBUS_AUDIO } from '../airbus/profile';

export const A380_PROFILE: AircraftProfile = {
  ...AIRBUS,
  id: 'a380',
  title: 'Airbus A380X',
  short: 'A380',
  flightId: 'UAE201',
  subtitle: 'FlyByWire A380X · double-deck airliner',
  assets: 'a380',
  fieldEntry: true,
  cduName: 'MFD',
  // The FMS is on the MFD, which opens on aircraft status.
  fms: { kind: 'airbus', startPage: 'DATA', directEngagesNav: true, unpowered: 'no AC power' },
  presetSpeeds: { climb: 175, cruise: 290, final: 140 },
  eyeHeight: 7.9,
  maxCruiseAlt: 43000,
  rangeNm: 8000,
  walk: { min: [-0.8, 2.5, 30.6], max: [0.8, 3.6, 32.4] },
  cabin: {
    // Both decks (the up / down keys climb between them): the main deck aisles at eye height ≈ 2.65 m, the
    // upper deck's ≈ 5.3 m (its aisles are at x ≈ ±1 m; the centre is suites); from the cockpit door (z ≈ 30.3) to the aft stairs.
    walk: { min: [-2.6, 2.4, -19.0], max: [2.6, 5.35, 30.7] },
    doorZ: 30.5,
    seating: 'twin-aisle',
    lights: '^(FC_LIGHT2?_\\d+|PEC_SIDE_LIGHTS(\\.\\d+)?)$',
  },
  span: 79.8,
  // The FMS pages are on the MFD (beside the lower ECAM); the KCCU keyboard is in front of the pedestal.
  noCduPopout: true,
  cduFrame: ['cdu.screen', 'cdu.l1', 'cdu.r6', 'cdu.z', 'cdu.init', 'cdu.fpln'],
  engines: 4,
  engineLever: [0, 0, 1, 1],
  audio: { ...AIRBUS_AUDIO, fanHz: 50, fanGain: 0.12 },
};
