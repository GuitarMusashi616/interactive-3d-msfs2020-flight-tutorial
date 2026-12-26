import { screenMaterial } from '../../displays/displays';
import type { ScreenId } from '../../displays/types';
import { knob, remapUvs, type CockpitConfig } from '../../scene/cockpitConfig';
import { cabinClips } from '../../systems/cabin';
import { mapRange } from '../../systems/map';
import { B747_FLAPS } from './profile';
import { B747_MAP } from './sim';

const SCREENS: Record<string, ScreenId> = {
  SCREEN_PFD1: 'pfd1', SCREEN_PFD2: 'pfd2',
  SCREEN_MFD1: 'mfd1', SCREEN_MFD2: 'mfd2',
  SCREEN_FMC1: 'cdu1', SCREEN_FMC2: 'cdu2', SCREEN_FMC3: 'cdu2',
  SCREEN_EICAS1: 'ewd', SCREEN_EICAS2: 'sd', SCREEN_AttitudeDisplay: 'stby',
  SCREEN_FCU_IAS: 'mcpIas', SCREEN_FCU_HDG: 'mcpHdg', SCREEN_FCU_ALT: 'mcpAlt', SCREEN_FCU_VSPEED: 'mcpVs',
};

export const B747_COCKPIT: CockpitConfig = {
  hidden: name => /^(FROST|FX_)/i.test(name),
  hitboxNodes: new Set(),
  screen(mesh) {
    const id = SCREENS[mesh.name];
    if (!id) return;
    remapUvs(mesh);
    return screenMaterial(id, 'b747');
  },
  lamps: {
    push_ovhd_electrics_battery_SEQ1: s => !s.sys.elec?.bat[0],
    push_ovhd_electrics_ext_pwr_01_SEQ1: s => !!s.sys.elec?.extAvail,
    push_ovhd_electrics_ext_pwr_01_SEQ2: s => !!s.sys.elec?.extOn,
    CDU_Exec_Active_1: s => !!s.fms.mod,
    CDU_Exec_Active_2: s => !!s.fms.mod,
    CDU_Exec_Active_3: s => !!s.fms.mod,
    ...Object.fromEntries([1, 2, 3, 4].map(n => [`Light_startseq_${n}`, (s: Parameters<CockpitConfig['anims']>[0]) => s.eng[n - 1].starting])),
  },
  anims: s => ({
    ...cabinClips(s, {
      sel: { ovhd_knob_lights_dome: 'dome', ovhd_push_lights_ind_lts_test: 'ann', ovhd_switch_misc_emer_light: 'emerExit' },
      dim: { ovhd_knob_lights_flood: 'flood', ovhd_knob_lights_glareshield_panelflood: 'integ' },
      brt: { eicas_master_knob_brt_upr: 'ewd', eicas_master_knob_brt_lwr: 'sd' },
    }),
    yoke_lever_stick_fore_aft: 0.5 + s.input.pitch / 80,
    yoke_lever_stick_l_r: 0.5 + s.input.roll / 80,
    HANDLING_RudderPedals: 0.5 + s.input.yaw / 130,
    flaps_lever: B747_FLAPS.indexOf(s.flaps) / (B747_FLAPS.length - 1),
    gears_lever_landing_gear: s.gear === 'DOWN' ? 1 : 0,
    parking_brake_lever: Number(s.parkBrake),
    speed_brake_lever: s.sys.spoilers?.up || s.speedbrake ? 1 : s.sys.spoilers?.arm ? 0.25 : 0,
    gears_knob_altn_autobrake: (s.sys.autobrake?.setting ?? 0) / 5,
    ovhd_knob_electrics_apu: s.sys.apu?.starting ? 1 : s.sys.apu?.master ? 0.5 : 0,
    ovhd_knob_irs_l: (s.sys.adirs?.modes[0] ?? 0) / 2,
    ovhd_knob_irs_c: (s.sys.adirs?.modes[1] ?? 0) / 2,
    ovhd_knob_irs_r: (s.sys.adirs?.modes[2] ?? 0) / 2,
    autopilot_switch_at_arm: Number(s.fgc.athr !== 'OFF'),
    autopilot_switch_fd_l: Number(s.fgc.fd),
    autopilot_switch_fd_r: Number(s.fgc.fd),
    autopilot_knob_alt: knob(s.fgc.altSel, 100),
    autopilot_knob_heading: knob(s.fgc.hdgBug, 1),
    autopilot_knob_speed: knob(s.fgc.spd, 1),
    autopilot_wheel_vert_speed: knob(s.fgc.vsTarget, 100),
    afds_knob_ctr_l: (s.sys.map?.format ?? 0) / 2,
    afds_knob_tfc_l: Math.max(0, B747_MAP.ranges.indexOf(mapRange(s))) / (B747_MAP.ranges.length - 1),
    overhead_lights_switch_taxi_light: Number(s.lights.taxi),
    PASSENGERS_Switch_SeatBeltSign: Number(s.lights.seatbelt),
    ...Object.fromEntries(['outbd_L', 'outbd_R', 'inbd_L', 'inbd_R'].map(k => [`ovhd_landing_switch_${k}`, Number(s.lights.landing)])),
    ...Object.fromEntries(s.eng.flatMap((e, i) => [
      [`throttle_lever_${i}`, s.levers[i] / 3],
      [`throttle_lever_${i}_rear`, Number(s.sys.eicas?.reverse[i])],
      [`btn_fuel_flow_ctrl_${i + 1}`, Number(e.runStop)],
      [`ovhd_switch_start_fuel_engine_light_0${i + 1}`, Number(e.starting)],
    ])),
  }),
  instant: new Set(['autopilot_knob_alt', 'autopilot_knob_heading', 'autopilot_knob_speed', 'autopilot_wheel_vert_speed']),
};
