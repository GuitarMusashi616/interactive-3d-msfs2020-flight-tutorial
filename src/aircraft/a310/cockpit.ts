/** The A310 cockpit model: screens, button lamps, levers and how each clip follows the simulator. */
import { cabinClips } from '../../systems/cabin';
import * as THREE from 'three';
import { screenMaterial, type ScreenId } from '../../displays/displays';
import { remapUvs, type CockpitConfig } from '../../scene/cockpitConfig';
import type { SimState } from '../../sim/sim';
import { blankMaterial, recently } from '../airbus/cockpit';
import { abSys } from '../airbus/sys';
import { IDLE, TOGA } from '../airbus/sim';
import { A310_FCU_MESHES, A310_SCREENS } from './displays';

/** Display materials of the iniBuilds model: unmapped meshes using them stay dark. */
const A310_DISPLAY_MATS = new Set(['$PFD_CPT', '$PFD_FO', '$ND_CPT', '$ND_FO', '$ECAM_1', '$ECAM_2', '$FMS1', '$FMS2', '$FCU', '$ENG_P', '$TRP', '$FUEL', '$IRS', '$RADIOS', '$TCAS', '$EFB1']);

/** Long side (px) of each screen's canvas; the aspect comes from the mesh's UV region. */
const A310_RES: Partial<Record<ScreenId, number>> = {
  pfd1: 768,
  pfd2: 768,
  nd1: 768,
  nd2: 768,
  ewd: 768,
  sd: 768,
  cdu1: 640,
  cdu2: 640,
  eng: 512,
  trp: 384,
  fuel: 384,
  irs: 512,
  loadsheet: 960,
};

/**
 * The FCU windows are cut-outs of one atlas: map the atlas region u 0–0.8, v 0–0.2 onto the shared
 * 'fcu' canvas (4 : 1), so each window shows its part of one picture (see draw.ts FCU_WIN).
 */
function fcuUvs(mesh: THREE.Mesh) {
  if (mesh.userData.fcuUvs) return;
  mesh.geometry = mesh.geometry.clone();
  const a = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
  const out = new Float32Array(a.count * 2);
  for (let i = 0; i < a.count; i++) {
    out[i * 2] = a.getX(i) / 0.8;
    out[i * 2 + 1] = a.getY(i) / 0.2;
  }
  mesh.geometry.setAttribute('uv', new THREE.BufferAttribute(out, 2));
  mesh.userData.fcuUvs = true;
}

const sd = (s: SimState) => abSys(s);
const page = (p: string) => (s: SimState) => sd(s).ecam.manual && sd(s).ecam.page === p;

/** Slat and flap angles per lever position (0, 15/0, 15/15, 15/20, 30/40) for the indicator needles. */
const SLATS = [0, 15, 15, 15, 30];
const FLAPS = [0, 0, 15, 20, 40];

export const A310_COCKPIT: CockpitConfig = {
  hidden: () => false,
  hitboxNodes: new Set(),
  screen: (mesh, mat) => {
    const id = mesh.name in A310_SCREENS ? A310_SCREENS[mesh.name] : A310_SCREENS[mesh.parent?.name ?? ''];
    if (id === null) return null;
    if (id === undefined && !A310_DISPLAY_MATS.has(mat.name)) return undefined;
    if (id === undefined || id === 'blank') return blankMaterial;
    if (A310_FCU_MESHES.has(mesh.name)) {
      fcuUvs(mesh);
      return screenMaterial('fcu', 'a310', [1024, 256]);
    }
    if (id === 'radios') return screenMaterial(id, 'a310', [1024, 1024]);
    const [aspect] = remapUvs(mesh, id === 'loadsheet');
    const long = A310_RES[id] ?? 512;
    const size: [number, number] = aspect >= 1 ? [long, Math.max(32, Math.round(long / aspect))] : [Math.max(32, Math.round(long * aspect)), long];
    return screenMaterial(id, 'a310', size);
  },
  /** Korry pushbuttons: SEQ1 = upper legend (FAULT / AVAIL / ON), SEQ2 = lower legend (OFF / ON). */
  lamps: {
    BATT_1_SEQ2: (s) => !sd(s).elec.bat[0],
    BATT_2_SEQ2: (s) => !sd(s).elec.bat[1],
    BATT_3_SEQ2: (s) => !sd(s).elec.bat[2],
    EXT_PWR_SEQ1: (s) => sd(s).elec.extAvail && !sd(s).elec.extOn,
    EXT_PWR_SEQ2: (s) => sd(s).elec.extOn,
    GEN_1_SEQ1: (s) => !s.eng[0].running,
    GEN_2_SEQ1: (s) => !s.eng[1].running,
    APU_GEN_SEQ1: (s) => sd(s).apu.master && !sd(s).apu.avail,
    APU_START_SEQ2: (s) => sd(s).apu.starting,
    APU_START_SEQ1: (s) => sd(s).apu.avail,
    APU_AVAIL_SEQ1: (s) => sd(s).apu.avail,
    APU_AVAIL_SEQ2: (s) => sd(s).apu.avail,
    ENG_1_START_SEQ2: (s) => !!sd(s).engStart.valve?.[0],
    ENG_2_START_SEQ2: (s) => !!sd(s).engStart.valve?.[1],
    PACK_1_VALVE_SEQ2: (s) => !sd(s).air.packs[0],
    PACK_2_VALVE_SEQ2: (s) => !sd(s).air.packs[1],
    CAPT_HEAT_SEQ2: (s) => !s.pitot[0],
    FO_HEAT_SEQ2: (s) => !s.pitot[1],
    CAPT_PITOT_SEQ1: (s) => !s.pitot[0] && s.eng.some((e) => e.running),
    AUTO_BRK_LO_SEQ2: (s) => sd(s).autobrake.setting === 1,
    AUTO_BRK_MID_SEQ2: (s) => sd(s).autobrake.setting === 2,
    AUTO_BRK_MAX_SEQ2: (s) => sd(s).autobrake.setting === 3,
    AUTO_BRK_LO_SEQ1: (s) => sd(s).autobrake.setting === 1 && sd(s).spoilers.up && s.flight.gs > 5,
    AUTO_BRK_MID_SEQ1: (s) => sd(s).autobrake.setting === 2 && sd(s).spoilers.up && s.flight.gs > 5,
    PROFILE_Button_SEQ2: (s) => s.fgc.vnav && (s.fgc.vert === 'FLC' || s.fgc.vert === 'VPTH' || s.fgc.vert === 'ALT' || s.fgc.vert === 'TO' || s.fgc.vert === 'ALTS'),
    LVLCH_Button_SEQ2: (s) => !s.fgc.vnav && s.fgc.vert === 'FLC',
    ALTHLD_Button_SEQ2: (s) => !s.fgc.vnav && (s.fgc.vert === 'ALT' || s.fgc.vert === 'ALTS'),
    VL_Button_SEQ2: (s) => s.fgc.vert === 'VS',
    HDGSEL_Button_SEQ2: (s) => s.fgc.lat === 'HDG',
    NAV_Button_SEQ2: (s) => s.fgc.lat === 'NAV' || s.fgc.latArmed === 'NAV',
    LAND_Button_SEQ2: (s) => s.fgc.appr,
    ATHR_Button_SEQ2: (s) => s.fgc.athr !== 'OFF',
    TRP_TOGA_SEQ1: (s) => s.sys.trp?.mode === 'TO',
    TRP_FLEXTO_SEQ1: (s) => s.sys.trp?.mode === 'FLX',
    TRP_MCT_SEQ1: (s) => s.sys.trp?.mode === 'MCT',
    TRP_CL_SEQ1: (s) => s.sys.trp?.mode === 'CL',
    TRP_CR_SEQ1: (s) => s.sys.trp?.mode === 'CR',
    MASTER_CAUTION_CPT_SEQ1: (s) => sd(s).ecam.masterCaution,
    MASTER_WARNING_CPT_SEQ1: (s) => recently(s, s.fgc.apDiscAt, 3) && s.t % 0.8 < 0.5,
    CREW_O2_SUPPLY_SEQ2: s => !s.sys.cabin?.crewOxygen,
    ECAM_DC_SEQ1: page('DC'),
    ECAM_COND_SEQ1: page('COND'),
    ECAM_PRESS_SEQ1: page('PRESS'),
    ECAM_ENG_SEQ1: page('ENG'),
    ECAM_APU_SEQ1: page('APU'),
    ECAM_WHEEL_SEQ1: page('WHEEL'),
    ECAM_DOOR_SEQ1: page('DOOR'),
    ECAM_AC_SEQ1: page('ELEC'),
    ECAM_FUEL_SEQ1: page('FUEL'),
    ECAM_BLEED_SEQ1: page('BLEED'),
    ECAM_FCTL_SEQ1: page('FCTL'),
    ECAM_HYD_SEQ1: page('HYD'),
  },
  anims: (s) => {
    const lever = (v: number) => Math.max(0, Math.min(1, (v - IDLE) / (TOGA - IDLE)));
    const f = Math.max(0, Math.min(4, Math.round(s.flaps)));
    return {
      ...cabinClips(s, { door: ['COCKPIT_DOOR'] }),
      BATT_1: Number(sd(s).elec.bat[0]),
      BATT_2: Number(sd(s).elec.bat[1]),
      BATT_3: Number(sd(s).elec.bat[2]),
      EXT_PWR: Number(sd(s).elec.extOn),
      APU_START: Number(sd(s).apu.starting),
      CREW_O2_SUPPLY: Number(!!s.sys.cabin?.crewOxygen),
      CPT_CONTROL_COLUMN: 0.5 + s.input.pitch / 70,
      FO_CONTROL_COLUMN: 0.5 + s.input.pitch / 70,
      CPT_YOKE: 0.5 + s.input.roll / 70,
      FO_YOKE: 0.5 + s.input.roll / 70,
      THROTTLE_ENG1: lever(s.levers[0]),
      THROTTLE_ENG2: lever(s.levers[1]),
      ENG1_REVERSE: s.levers[0] < IDLE ? 1 : 0,
      ENG2_REVERSE: s.levers[1] < IDLE ? 1 : 0,
      SPEEDBRAKE_LEVER: sd(s).spoilers.up ? 1 : s.speedbrake ? 0.6 : 0,
      FLAP_INDICATOR: FLAPS[f] / 40,
      SLAT_INDICATOR: SLATS[f] / 30,
    };
  },
};
