/** A380: the Airbus family systems with the A380's weights, speeds and controls (EXAMPLE values). */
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

export const A380_SPEC: AirbusSpec = {
  zfwMin: 250,
  zfwMax: 373,
  blockMax: 254,
  maxFl: 431,
  mach: '.85',
  clb: 300,
  flexMax: 75,
  flapSpeeds: [230, 200, 180],
  guess: { tow: 420, lw: 380, apprLw: 380 },
  lesson: { zfw: 361.0, cg: 37 },

  wheelbase: 30.4,
  // Heavier than the A320, so a slower climb, and a ceiling near FL430.
  climb: [[0, 2200], [5000, 2100], [10000, 1900], [15000, 1700], [20000, 1450], [25000, 1250], [30000, 1000], [35000, 700], [39000, 450], [43000, 120]],
  refTow: 450,
  glideSpeed: 230,
  minSpeed: [180, 128, 122, 116, 112],
  maxSpeed: 340,
  block: [8, 0.028, 20, 250],
  // Four engines, about 12 t of fuel an hour in cruise.
  burnScale: 10.5,
};

/** Speed and fuel tables (made-up linear fits; weights in tonnes): see src/fms/perf.ts. */
export const A380_PERF: PerfTables = {
  takeoff: { v1: { ref: 400, at: 138, per: 0.17 }, vr: 4, v2: 10 },
  // VLS (+6 kt in CONF 3); F, S and green dot (O).
  landing: { vls: { ref: 350, at: 132, per: 0.11 }, vapp: 5, conf: { 3: 6 }, f: 1.28, s: 1.5, o: { ref: 0, at: 110, per: 0.35 } },
  // 250 kt below 10,000 ft, then 300 kt, and less in thin air (about Mach 0.85).
  climb: { low: 250, lowBelow: 10000, max: 300, from: 31000, per: 0.0042 },
  trip: [1.5, 0.0245],
  taxi: 1.5,
};

/**
 * The A320's systems with four engines, BAT ESS / APU BAT, four generators and the autobrake selector
 * with RTO; same tick order.
 */
const SYSTEMS = buildSystems([
  electrical({ batteries: ['elec.bat1', 'elec.bat2', 'elec.bat_ess', 'elec.bat_apu'], generators: ['elec.gen1', 'elec.gen2', 'elec.gen3', 'elec.gen4'] }),
  apu(AIRBUS_APU),
  adirs(AIRBUS_ADIRS),
  fadecEngines(['eng.master1', 'eng.master2', 'eng.master3', 'eng.master4']),
  airConditioning(['air.pack1', 'air.pack2']),
  groundSpoilers(),
  lightSelectors(),
  cabin({}),
  airbusGuidance(),
  ecam(),
  autobrake({
    names: ['', 'BTV', 'LO', '2', '3', 'HI'],
    decel: [0, 4, 3, 5, 7, 9],
    // The selector at LO.
    landing: 2,
    selector: 'autobrake.sel',
    rtoButton: 'autobrake.rto',
  }),
  movingMap(AIRBUS_ND),
]);

export const A380: AircraftModel = makeAirbus('a380', A380_SPEC, A380_PERF, SYSTEMS);
