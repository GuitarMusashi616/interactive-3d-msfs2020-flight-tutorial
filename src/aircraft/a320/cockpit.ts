/** The A320 cockpit model: screens, button lamps, levers and how each clip follows the simulator. */
import { cabinClips } from '../../systems/cabin';
import { screenMaterial, type ScreenId } from '../../displays/displays';
import { knob, remapUvs, type CockpitConfig } from '../../scene/cockpitConfig';
import type { SimState } from '../../sim/sim';
import { blankMaterial, ndMode, ndRange, recently, thr } from '../airbus/cockpit';
import { A320_SCREENS } from './displays';
import { abSys } from '../airbus/sys';

/** Display materials of the iniBuilds model: unmapped meshes using them stay dark. */
const A320_DISPLAY_MATS = new Set(['$Main_Displays', 'Misc_Displays', 'Radio_Displays', 'Clock_DME_Display', '$EFB_Screen', 'REG_SCREEN']);

/** Long side (px) of each screen's canvas; the aspect comes from the mesh's UV region. */
const A320_RES: Partial<Record<ScreenId, number>> = {
  pfd1: 768,
  pfd2: 768,
  nd1: 768,
  nd2: 768,
  ewd: 768,
  sd: 768,
  cdu1: 640,
  cdu2: 640,
  stby: 512,
  fcu: 1664,
  baro1: 256,
  baro2: 256,
  bat1: 192,
  bat2: 192,
};

export const A320_COCKPIT: CockpitConfig = {
  hidden: () => false,
  hitboxNodes: new Set(),
  screen: (mesh, mat) => {
    // Not `??`: null means "hidden duplicate". Falling through would leave the duplicates visible as
    // dark glass, exactly in the plane of the real screens, and the two flicker against each other.
    const id = mesh.name in A320_SCREENS ? A320_SCREENS[mesh.name] : A320_SCREENS[mesh.parent?.name ?? ''];
    if (id === null) return null;
    if (id === undefined && !A320_DISPLAY_MATS.has(mat.name)) return undefined;
    if (id === undefined || id === 'blank') return blankMaterial;
    const [aspect] = remapUvs(mesh);
    const long = A320_RES[id] ?? 512;
    const size: [number, number] = aspect >= 1 ? [long, Math.max(32, Math.round(long / aspect))] : [Math.max(32, Math.round(long * aspect)), long];
    return screenMaterial(id, 'a320', size);
  },
  /** Korry pushbuttons: SEQ1 = upper legend (FAULT / AVAIL), SEQ2 = lower legend (ON / OFF). */
  lamps: {
    ELEC_BAT1_SEQ2: (s) => !abSys(s).elec.bat[0],
    ELEC_BAT2_SEQ2: (s) => !abSys(s).elec.bat[1],
    ELEC_EXT_SEQ1: (s) => abSys(s).elec.extAvail && !abSys(s).elec.extOn,
    ELEC_EXT_SEQ2: (s) => abSys(s).elec.extOn,
    ELEC_GEN1_SEQ1: (s) => !s.eng[0].running,
    ELEC_GEN2_SEQ1: (s) => !s.eng[1].running,
    APU_MASTER_SEQ2: (s) => abSys(s).apu.master,
    APU_START_SEQ1: (s) => abSys(s).apu.avail,
    APU_START_SEQ2: (s) => abSys(s).apu.starting,
    PROBE_HEAT_SEQ2: (s) => s.pitot[0],
    LT_SIGN_EMEREXIT_ANN_SEQ2: (s) => (s.sys.cabin?.emerExit ?? 0) === 0,
    ND_SEL_FD_CPT_SEQ1: (s) => s.fgc.fd,
    ND_SEL_FD_CPT_SEQ2: (s) => s.fgc.fd,
    ND_SEL_LS_CPT_SEQ1: (s) => s.fgc.ls,
    ND_SEL_LS_CPT_SEQ2: (s) => s.fgc.ls,
    APU_BLEED_SEQ2: (s) => abSys(s).apu.bleed,
    AC_PACK1_SEQ2: (s) => !abSys(s).air.packs[0],
    AC_PACK2_SEQ2: (s) => !abSys(s).air.packs[1],
    ADIRS_ONBAT_SEQ1: (s) => abSys(s).adirs.modes.some((m) => m > 0) && abSys(s).adirs.align < 0.04,
    AUTO_BRK_LO_SEQ2: (s) => abSys(s).autobrake.setting === 1,
    AUTO_BRK_MED_SEQ2: (s) => abSys(s).autobrake.setting === 2,
    AUTO_BRK_MAX_SEQ2: (s) => abSys(s).autobrake.setting === 3,
    AUTO_BRK_LO_SEQ1: (s) => abSys(s).autobrake.setting === 1 && abSys(s).spoilers.up && s.flight.gs > 5,
    AUTO_BRK_MED_SEQ1: (s) => abSys(s).autobrake.setting === 2 && abSys(s).spoilers.up && s.flight.gs > 5,
    FCU_SEL_AP1_SEQ1: (s) => s.fgc.ap,
    FCU_SEL_ATHR_SEQ1: (s) => s.fgc.athr !== 'OFF',
    FCU_SEL_LOC_SEQ1: (s) => !s.fgc.appr && (s.fgc.lat === 'LOC' || s.fgc.latArmed === 'LOC'),
    FCU_SEL_APPR_SEQ1: (s) => s.fgc.appr,
    MASTER_CAUT_CPT_SEQ1: (s) => abSys(s).ecam.masterCaution,
    MASTER_CAUT_CPT_SEQ2: (s) => abSys(s).ecam.masterCaution,
    MASTER_WARN_CPT_SEQ1: (s) => recently(s, s.fgc.apDiscAt, 3) && s.t % 0.8 < 0.5,
    MASTER_WARN_CPT_SEQ2: (s) => recently(s, s.fgc.apDiscAt, 3) && s.t % 0.8 < 0.5,
    GEAR_ANN_MAIN_LEFT_SEQ2: (s) => s.gear === 'DOWN',
    GEAR_ANN_MAIN_RIGHT_SEQ2: (s) => s.gear === 'DOWN',
    GEAR_ANN_NOSE_SEQ2: (s) => s.gear === 'DOWN',
    ...Object.fromEntries(
      (['ENG', 'APU', 'WHEEL', 'DOOR', 'ELEC', 'FUEL', 'BLEED', 'STS', 'FCTL', 'HYD'] as const).map((p) => [
        `ECAM_CP_SEL_${p}_SEQ1`,
        (s: SimState) => abSys(s).ecam.manual && abSys(s).ecam.page === p,
      ]),
    ),
  },
  anims: (s) => ({
    ...cabinClips(s, {
      sel: { LT_SIGN_NOSMOKING: 'noSmoking', LT_SIGN_EMEREXIT: 'emerExit', LT_DOME: 'dome', LT_ANN: 'ann' },
      dim: { LT_INTEG: 'integ', LT_PED_INTEG: 'integ', LT_FCU_INTEG: 'integ', LT_PED_FLOOD_CPT: 'flood', LT_PED_FLOOD_FO: 'flood' },
      brt: { PFD_BRT_CPT: 'pfd1', ND_BRT_CPT: 'nd1', PFD_BRT_FO: 'pfd2', ND_BRT_FO: 'nd2', ECAM_BRT_UPPER: 'ewd', ECAM_BRT_LOWER: 'sd' },
      door: ['COCKPITDOOR'],
    }),
    SIDE_STICK_PITCH_CPT: 0.5 + s.input.pitch / 70,
    SIDE_STICK_ROLL_CPT: 0.5 + s.input.roll / 70,
    TILLERS: 0.5 + (s.flight.onGround ? s.input.yaw / 130 : 0),
    THR_1: thr(s.levers[0]),
    THR_2: thr(s.levers[1]),
    FLAPS: s.flaps / 4,
    GEAR_LEVER: s.gear === 'DOWN' ? 1 : 0,
    PARKING_BRAKE: s.parkBrake ? 1 : 0,
    // Armed = lever pulled up (start of the clip), retracted ≈ 25 %, then the speed-brake travel.
    SPEEDBRAKE: abSys(s).spoilers.up ? 1 : s.speedbrake ? 0.62 : abSys(s).spoilers.arm ? 0 : 0.25,
    ENG_MODE: abSys(s).engStart.mode / 2,
    ENG1_SWITCH: s.eng[0].runStop ? 1 : 0,
    ENG2_SWITCH: s.eng[1].runStop ? 1 : 0,
    ADIRS_1: abSys(s).adirs.modes[0] / 2,
    ADIRS_2: abSys(s).adirs.modes[1] / 2,
    ADIRS_3: abSys(s).adirs.modes[2] / 2,
    LT_STROBE: abSys(s).extLights.strobe / 2,
    LT_BEACON: s.lights.beacon ? 1 : 0,
    LT_WING: s.lights.wing ? 1 : 0,
    LT_NAVLOGO: s.lights.nav ? 1 : 0,
    LT_RWYTURN: s.lights.taxi ? 1 : 0,
    LT_LDG_L: abSys(s).extLights.land / 2,
    LT_LDG_R: abSys(s).extLights.land / 2,
    LT_TAXI: abSys(s).extLights.nose / 2,
    LT_SIGN_SEATBELTS: s.lights.seatbelt ? 1 : 0,
    FCU_SPD: knob(s.fgc.spd, 1),
    FCU_HDG: knob(s.fgc.hdgBug, 1),
    FCU_ALT: knob(s.fgc.altSel, 100),
    FCU_VS: knob(s.fgc.vsTarget, 100),
    QNH_CPT: knob(Math.round(s.fgc.baro * 100), 1),
    ND_MAP_MODE_CPT: ndMode(s),
    ND_MAP_RANGE_CPT: ndRange(s),
  }),
  // The cockpit door swings open and shut in about 1.4 s.
  slow: { COCKPITDOOR: 0.7 },
  instant: new Set(['FCU_SPD', 'FCU_HDG', 'FCU_ALT', 'FCU_VS', 'QNH_CPT']),
};
