/** A320neo: the Airbus family systems with the A320's weights, speeds and controls (EXAMPLE values). */
import type { AircraftModel } from '../../sim/model';
import type { AirbusSpec } from '../airbus/spec';
import { AIRBUS_ACTIONS, makeAirbus } from '../airbus/sim';

export const A320_SPEC: AirbusSpec = {
  zfwMin: 35,
  zfwMax: 64.3,
  blockMax: 19,
  taxi: 0.2,
  trip: [0.3, 0.0052],
  maxFl: 398,
  mach: '.78',
  clb: 290,
  flexMax: 75,
  // Made-up linear fits.
  takeoffSpeeds(towT) {
    const v1 = Math.round(120 + (towT - 55) * 1.4);
    return { v1, vr: v1 + 3, v2: v1 + 7 };
  },
  approachSpeeds(lwT, conf) {
    const vls = Math.round(118 + (lwT - 55) * 1.0 + (conf === 3 ? 5 : 0));
    return { vls, vapp: vls + 5, f: Math.round(vls * 1.17), s: Math.round(vls * 1.32), o: Math.round(2 * lwT + 85) };
  },
  flapSpeeds: [210, 185, 165],
  /** 250 kt below 10,000 ft, then 290 kt, and less in thin air (about Mach 0.78). */
  climbSpeed: (alt) => Math.round(alt < 10000 ? 250 : Math.min(290, 290 - (alt - 29000) * 0.0043)),
  guess: { tow: 64, lw: 60, apprLw: 64 },
  lesson: { zfw: 60.5, cg: 25 },

  wheelbase: 12.6,
  // Brisk near the ground, about 1,500 ft/min in the mid twenties and a few hundred near the ceiling,
  // as published climb profiles show.
  climb: [[0, 2400], [5000, 2300], [10000, 2100], [15000, 1900], [20000, 1600], [24000, 1400], [30000, 1100], [35000, 750], [39000, 400], [41000, 150]],
  refTow: 65,
  glideSpeed: 205,
  minSpeed: [155, 128, 118, 113, 108],
  maxSpeed: 350,
  block: [4.0, 0.0058, 5, 18.5],
  burnScale: 4.2,

  autobrake: [0, 3, 5, 8],
  autobrakeNames: ['', 'LO', 'MED', 'MAX'],
  rto: false,
  landingAutobrake: 1,
};

export const A320: AircraftModel = makeAirbus('a320', A320_SPEC, AIRBUS_ACTIONS);
