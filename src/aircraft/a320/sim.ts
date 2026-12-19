/** A320neo: the Airbus family systems with the A320's weights, speeds and controls (EXAMPLE values). */
import type { AircraftModel } from '../../sim/model';
import type { AirbusSpec } from '../airbus/spec';
import type { PerfTables } from '../../fms/perf';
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
import { cabin } from '../../systems/cabin';
import { movingMap } from '../../systems/map';

export const A320_SPEC: AirbusSpec = {
  zfwMin: 35,
  zfwMax: 64.3,
  blockMax: 19,
  maxFl: 398,
  mach: '.78',
  clb: 290,
  flexMax: 75,
  flapSpeeds: [210, 185, 165],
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

/** Speed and fuel tables (made-up linear fits; weights in tonnes): see src/fms/perf.ts. */
export const A320_PERF: PerfTables = {
  takeoff: { v1: { ref: 55, at: 120, per: 1.4 }, vr: 3, v2: 7 },
  // VLS (+5 kt in CONF 3); F, S and green dot (O).
  landing: { vls: { ref: 55, at: 118, per: 1.0 }, vapp: 5, conf: { 3: 5 }, f: 1.17, s: 1.32, o: { ref: 0, at: 85, per: 2 } },
  // 250 kt below 10,000 ft, then 290 kt, and less in thin air (about Mach 0.78).
  climb: { low: 250, lowBelow: 10000, max: 290, from: 29000, per: 0.0043 },
  trip: [0.3, 0.0052],
  taxi: 0.2,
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
  cabin({ brightness: { 'brt.pfd1': ['pfd1'], 'brt.nd1': ['nd1'], 'brt.pfd2': ['pfd2'], 'brt.nd2': ['nd2'], 'brt.ewd': ['ewd'], 'brt.sd': ['sd'] } }),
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

export const A320: AircraftModel = makeAirbus('a320', A320_SPEC, A320_PERF, SYSTEMS);
