import { screenMaterial } from '../../displays/displays';
import { knob, remapUvs, type CockpitConfig } from '../../scene/cockpitConfig';
import { clamp } from '../../sim/state';
import { cabinClips } from '../../systems/cabin';
import { piston } from './systems';

const flag = (v: boolean) => v ? 1 : 0;

export const C172_COCKPIT: CockpitConfig = {
  hidden: (name) => /^SOL_PILOT|^PERSON_|^COLLISION_Yoke/.test(name),
  yokes: ['YOKE_UPDN_LEFT', 'YOKE_UPDN_RIGHT'],
  hitboxNodes: new Set(),
  screen(mesh, mat) {
    if (mat.name !== '$AS1000_PFD_1' && mat.name !== '$AS1000_PFD_2') return;
    const [aspect] = remapUvs(mesh, true);
    return screenMaterial(mat.name.endsWith('_1') ? 'pfd1' : 'mfd1', 'c172', [800, Math.round(800 / aspect)]);
  },
  lamps: {
    SAFETY_Light_SbyBattery: (s) => piston(s).standby === 0 && piston(s).battery,
    AS1000_MID_Push_COM_1_Active_1: (s) => piston(s).bus1,
    AS1000_MID_Push_COM_Mic_1_Active_1: (s) => piston(s).bus1,
  },
  instant: new Set(['INSTRUMENT_Dial_Compass', 'Autopilot_Knob_Heading_1', 'Autopilot_Knob_Heading_2']),
  anims(s) {
    const p = piston(s);
    const f = s.flight;
    const g = s.fgc;
    const alt = Math.max(0, f.alt);
    const panel = {
      ...cabinClips(s, {
        dim: { LIGHTING_Knob_Panel: 'integ', LIGHTING_Knob_Glareshield: 'flood', LIGHTING_Knob_Light_Pilot: 'flood', LIGHTING_Knob_Light_Copilot: 'flood' },
        brt: { LIGHTING_Knob_Avionics: 'pfd1' },
      }),
      ELECTRICAL_Switch_Battery_Master_1: flag(p.battery),
      ELECTRICAL_Switch_Alternator_1: flag(p.alternator),
      ELECTRICAL_Switch_Battery_STBY: p.standby / 2,
      ELECTRICAL_Switch_Avionics_Master_1: flag(p.bus1),
      ELECTRICAL_Switch_Avionics_Master_2: flag(p.bus2),
      ELECTRICAL_Switch_Magneto: p.magnetos / 4,
      FUEL_Lever_Selector: p.fuelTank / 2,
      FUEL_Switch_Cutoff_1: flag(!p.fuelOpen),
      FUEL_Switch_Pump_1: flag(p.pump),
      FUEL_Lever_Mixture_1: p.mixture,
      ENGINE_Lever_Throttle_1: s.levers[0] / 3,
      PASSENGER_Switch_Cabin_Heat_1: flag(p.cabinHeat),
      PASSENGER_Switch_Cabin_Air_1: flag(p.cabinAir),
      LANDING_GEAR_Switch_ParkingBrake: flag(s.parkBrake),
      HANDLING_Lever_Flaps: s.flaps / 30,
      LANDING_Indicator_Flaps: s.flaps / 30,
      HANDLING_Indicator_Flaps: s.flaps / 30,
      HANDLING_Yoke_Lever_StickForeAft: 0.5 + s.input.pitch / 80,
      HANDLING_Yoke_Lever_StickLR: 0.5 + s.input.roll / 80,
      HANDLING_RudderPedals: 0.5 + s.input.yaw / 130,
      HANDLING_RudderPedals_Brake_l: s.input.brake,
      HANDLING_RudderPedals_Brake_r: s.input.brake,
      HANDLING_Wheel_ElevatorTrim: s.trim === 'TO' ? 0.5 : 0,
      HANDLING_Indicator_ElevatorTrim: s.trim === 'TO' ? 0.5 : 0,
      LIGHTING_Switch_Light_Beacon_1: flag(s.lights.beacon),
      LIGHTING_Switch_Light_Strobe_1: flag(s.lights.strobe),
      LIGHTING_Switch_Light_Landing_1: flag(s.lights.landing),
      LIGHTING_Switch_Light_Taxi_1: flag(s.lights.taxi),
      LIGHTING_Switch_Light_Nav_1: flag(s.lights.nav),
      DEICE_Switch_PitotHeat: flag(s.pitot[0]),
      INSTRUMENT_Dial_Compass: f.hdg / 360,
      INSTRUMENT_Needle_Airspeed_1: clamp(f.ias / 200, 0, 1),
      INSTRUMENT_Needle_Altimeter_100_1: alt % 1000 / 1000,
      INSTRUMENT_Needle_Altimeter_1000_1: alt % 10000 / 10000,
      INSTRUMENT_Needle_Altimeter_10000_1: alt % 100000 / 100000,
      INSTRUMENT_AttitudeIndicator_Bank_1: clamp(0.5 + f.roll / 180, 0, 1),
      INSTRUMENT_AttitudeIndicator_Pitch_1: clamp(0.5 + f.pitch / 90, 0, 1),
    };
    return {
      ...panel,
      ...Object.fromEntries([1, 2].flatMap((i) => [
        [`Autopilot_Knob_Heading_${i}`, knob(g.hdgBug, 1)],
        [`Autopilot_Knob_Altitude_Hundred_${i}`, knob(g.altSel, 100)],
        [`Autopilot_Knob_Altitude_Thousand_${i}`, knob(g.altSel, 1000)],
        [`AS1000_PFD_Knob_Baro_${i}`, knob(g.baro, 0.01)],
        [`AS1000_PFD_Knob_Course_${i}`, knob(g.crs1, 1)],
        [`AS1000_PFD_Knob_COM_Mhz_${i}`, knob(s.fms.g1000!.comStandby, 1000)],
        [`AS1000_PFD_Knob_COM_Khz_${i}`, knob(s.fms.g1000!.comStandby, 25)],
        [`AS1000_PFD_Knob_NAV_Mhz_${i}`, knob(s.fms.g1000!.navStandby, 100)],
        [`AS1000_PFD_Knob_NAV_Khz_${i}`, knob(s.fms.g1000!.navStandby, 5)],
      ])),
    };
  },
};
