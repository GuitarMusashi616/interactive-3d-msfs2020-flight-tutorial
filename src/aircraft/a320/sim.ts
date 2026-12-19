/** A320neo: the Airbus family systems with the A320's weights, speeds and controls (EXAMPLE values). */
import type { AircraftModel } from '../../sim/model';
import type { AirbusSpec } from '../airbus/spec';
import { makeAirbus } from '../airbus/sim';
import { AIRBUS_ADIRS, AIRBUS_APU, AIRBUS_ND, airbusGuidance, ecam, fadecEngines } from '../airbus/systems';
import { buildSystems } from '../../systems';
import { electrical } from '../../systems/power';
import { apu } from '../../systems/apu';
import { adirs } from '../../systems/adirs';
import { airConditioning } from '../../systems/air';
import { groundSpoilers } from '../../systems/spoilers';
import { autobrake } from '../../systems/autobrake';
import { lightSelectors } from '../../systems/lights';
import { movingMap } from '../../systems/map';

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
};

/** The A320's systems, in tick order. */
const SYSTEMS = buildSystems([
  electrical({ batteries: ['elec.bat1', 'elec.bat2'], generators: ['elec.gen1', 'elec.gen2'] }),
  apu(AIRBUS_APU),
  adirs(AIRBUS_ADIRS),
  fadecEngines(['eng.master1', 'eng.master2']),
  airConditioning(['air.pack1', 'air.pack2']),
  groundSpoilers(),
  lightSelectors(),
  airbusGuidance(),
  ecam(),
  autobrake({
    names: ['', 'LO', 'MED', 'MAX'],
    decel: [0, 3, 5, 8],
    landing: 1,
    buttons: { 'autobrake.lo': 1, 'autobrake.med': 2, 'autobrake.max': 3 },
  }),
  movingMap(AIRBUS_ND),
]);

export const A320: AircraftModel = makeAirbus('a320', A320_SPEC, SYSTEMS);
