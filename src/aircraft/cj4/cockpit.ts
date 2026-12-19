/** The CJ4 cockpit model: screens, button lamps, levers and how each clip follows the simulator. */
import { cabinClips } from '../../systems/cabin';
import { screenMaterial } from '../../displays/displays';
import { between, knob, type CockpitConfig } from '../../scene/cockpitConfig';
import { mapRange } from '../../systems/map';
import { CJ4_MAP } from './sim';
import { DETENT_ANIM } from '../../sim/sim';
import { CJ4_SCREENS } from './displays';

const CJ4_STRAY = new Set(['HANDLING_Yoke_Base', 'HANDLING_YOKE_BASE_1']);

export const CJ4_COCKPIT: CockpitConfig = {
  // Stray parts ~4.5 m ahead of the nose; legacy "AS_*" screen meshes overlapping the WT_* ones.
  hidden: (name, parent) => CJ4_STRAY.has(name) || /^AS_(PFD|MFD|FMS)_Screen/.test(name) || /^AS_(PFD|MFD|FMS)_Screen/.test(parent),
  dynamicNodes: ['HANDLING_Yoke_Hider_1', 'HANDLING_Yoke_Hider_2'],
  hitboxNodes: new Set(['HANDLING_Yoke_Hider_1_Add_2', 'HANDLING_Yoke_Hider_2_Add_2']),
  screen: (_mesh, mat) => (CJ4_SCREENS[mat.name] ? screenMaterial(CJ4_SCREENS[mat.name], 'cj4') : undefined),
  /** The `*_SEQ1` / `*_SEQ2` decal meshes carry the lit legend (RUN/STOP: SEQ1 = RUN, SEQ2 = STOP). */
  lamps: {
    LIGHTING_Push_Light_Beacon_1_SEQ1: (s) => s.lights.beacon,
    LIGHTING_Push_Light_Navigation_1_SEQ1: (s) => s.lights.nav,
    LIGHTING_Push_Light_Taxi_1_SEQ1: (s) => s.lights.taxi,
    LIGHTING_Push_Light_Logo_1_SEQ1: (s) => s.lights.logo,
    LIGHTING_Push_Light_Strobe_1_SEQ1: (s) => s.lights.strobe,
    LIGHTING_Push_Light_Landing_1_SEQ1: (s) => s.lights.landing,
    LIGHTING_Push_Light_SeatBelt_SEQ1: (s) => s.lights.seatbelt,
    LIGHTING_Push_Light_Safety_SEQ1: (s) => (s.sys.cabin?.noSmoking ?? 0) > 0,
    FUEL_Push_RunStop_1_SEQ1: (s) => s.eng[0].runStop,
    FUEL_Push_RunStop_2_SEQ1: (s) => s.eng[1].runStop,
    ENGINE_Push_Starter_1_SEQ1: (s) => s.eng[0].starting,
    ENGINE_Push_Starter_2_SEQ1: (s) => s.eng[1].starting,
    ENGINE_Push_Ignition_1_SEQ1: (s) => s.eng[0].ign,
    ENGINE_Push_Ignition_2_SEQ1: (s) => s.eng[1].ign,
    DEICE_Push_Pitot_1_SEQ1: (s) => s.pitot[0],
    DEICE_Push_Pitot_2_SEQ1: (s) => s.pitot[1],
  },
  /**
   * The yokes sit at mid-clip = neutral, which is what CJ4_Cockpit.xml's HANDLING_YOKE_Lever_StickLR /
   * StickForeAft anims show at zero input (ANIM_LENGTH 200, bias 100).
   */
  anims: (s) => ({
    ...cabinClips(s, {
      sel: { LIGHTING_Knob_Cabin_1: 'cabin', LIGHTING_Knob_Cabin_2: 'cabin' },
      dim: { LIGHTING_Knob_Master: 'integ', LIGHTING_Knob_Flood: 'flood' },
      brt: { LIGHTING_Knob_PFD_1: 'pfd1', LIGHTING_Knob_PFD_2: 'pfd2', LIGHTING_Knob_Avionics_MFD_1: 'mfd1', LIGHTING_Knob_Avionics_MFD_2: 'mfd2' },
    }),
    HANDLING_YOKE_Lever_StickLR: 0.5 + s.input.roll / 80,
    HANDLING_YOKE_Lever_StickForeAft: 0.5 + s.input.pitch / 80,
    HANDLING_RudderPedals: 0.5 + s.input.yaw / 130,
    HANDLING_Lever_Flaps: s.flaps === 0 ? 0 : s.flaps === 15 ? 0.5 : 1,
    ENGINE_Lever_Throttle_1: between(DETENT_ANIM, s.levers[0]),
    ENGINE_Lever_Throttle_2: between(DETENT_ANIM, s.levers[1]),
    LANDING_GEAR_Lever_Gear: s.gear === 'DOWN' ? 1 : 0,
    LANDING_GEAR_Switch_ParkingBrake: s.parkBrake ? 1 : 0,
    ELECTRICAL_Switch_Battery_Master_1: s.sys.power?.battery === 'ON' ? 0 : s.sys.power?.battery === 'EMER' ? 1 : 0.5,
    ELECTRICAL_Switch_Avionics_Bus_1: s.sys.power?.avionics ? 0 : 0.5,
    HANDLING_Lever_Spoilers: s.speedbrake ? 1 : 0,
    AUTOPILOT_Knob_Heading: knob(s.fgc.hdgBug, 1),
    AUTOPILOT_Knob_Altitude: knob(s.fgc.altSel, 100),
    AUTOPILOT_Knob_SpeedMach: knob(s.fgc.spd, 1),
    AUTOPILOT_Knob_Course_1: knob(s.fgc.crs1, 1),
    AUTOPILOT_Knob_Baro_1: knob(Math.round(s.fgc.baro * 100), 1),
    MFD_Knob_Range_1: knob(CJ4_MAP.ranges.indexOf(mapRange(s)), 1, 12),
  }),
  instant: new Set(['MFD_Knob_Range_1', 'AUTOPILOT_Knob_Heading', 'AUTOPILOT_Knob_Altitude', 'AUTOPILOT_Knob_SpeedMach', 'AUTOPILOT_Knob_Course_1', 'AUTOPILOT_Knob_Baro_1']),
};
