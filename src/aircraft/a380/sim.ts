/** A380: the Airbus family systems with the A380's weights, speeds and controls (EXAMPLE values). */
import type { AircraftModel } from '../../sim/model';
import { clamp, toggle, type ControlAction } from '../../sim/state';
import type { AirbusSpec } from '../airbus/spec';
import { AIRBUS_ACTIONS, makeAirbus, master } from '../airbus/sim';

export const A380_SPEC: AirbusSpec = {
  zfwMin: 250,
  zfwMax: 373,
  blockMax: 254,
  taxi: 1.5,
  trip: [1.5, 0.0245],
  maxFl: 431,
  mach: '.85',
  clb: 300,
  flexMax: 75,
  // Made-up linear fits.
  takeoffSpeeds(towT) {
    const v1 = Math.round(138 + (towT - 400) * 0.17);
    return { v1, vr: v1 + 4, v2: v1 + 10 };
  },
  approachSpeeds(lwT, conf) {
    const vls = Math.round(132 + (lwT - 350) * 0.11 + (conf === 3 ? 6 : 0));
    return { vls, vapp: vls + 5, f: Math.round(vls * 1.28), s: Math.round(vls * 1.5), o: Math.round(0.35 * lwT + 110) };
  },
  flapSpeeds: [230, 200, 180],
  /** 250 kt below 10,000 ft, then 300 kt, and less in thin air (about Mach 0.85). */
  climbSpeed: (alt) => Math.round(alt < 10000 ? 250 : Math.min(300, 300 - (alt - 31000) * 0.0042)),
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

  // DISARM, BTV, LO, 2, 3, HI
  autobrake: [0, 4, 3, 5, 7, 9],
  autobrakeNames: ['', 'BTV', 'LO', '2', '3', 'HI'],
  rto: true,
  // The selector at LO.
  landingAutobrake: 2,
};

/** Same panels as the A320, plus engines 3 and 4, BAT ESS / APU BAT and the autobrake selector with RTO. */
const { 'autobrake.lo': _lo, 'autobrake.med': _med, 'autobrake.max': _max, ...SHARED } = AIRBUS_ACTIONS;
void _lo;
void _med;
void _max;
const ACTIONS: Record<string, ControlAction> = {
  ...SHARED,
  'elec.bat_ess': { click: toggle((s) => s.ab.bat[2], (s, v) => (s.ab.bat[2] = v)) },
  'elec.bat_apu': { click: toggle((s) => s.ab.bat[3], (s, v) => (s.ab.bat[3] = v)) },
  'elec.gen3': { click: () => 'Engine generators are left ON: they take over when the engines run.' },
  'elec.gen4': { click: () => 'Engine generators are left ON: they take over when the engines run.' },
  'eng.master3': master(2),
  'eng.master4': master(3),
  // Selector: DISARM, BTV, LO, 2, 3, HI (click = one position clockwise, right-click = back).
  'autobrake.sel': {
    click: (s) => void (s.ab.autobrake = Math.min(5, s.ab.autobrake + 1)),
    rclick: (s) => void (s.ab.autobrake = Math.max(0, s.ab.autobrake - 1)),
    wheel: (s, a) => void (s.ab.autobrake = clamp(s.ab.autobrake + (a.dir ?? 1), 0, 5)),
  },
  'autobrake.rto': {
    click: (s) => {
      if (!s.flight.onGround) return 'RTO is armed on the ground, for the takeoff.';
      s.ab.rtoArm = !s.ab.rtoArm;
    },
  },
};

export const A380: AircraftModel = makeAirbus('a380', A380_SPEC, ACTIONS);
