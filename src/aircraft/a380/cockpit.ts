/** The A380 cockpit model: screens, button lamps, levers and how each clip follows the simulator. */
import { cabinClips } from '../../systems/cabin';
import * as THREE from 'three';
import { screenMaterial, type ScreenId } from '../../displays/displays';
import { knob, remapUvs, uvFrame, type CockpitConfig } from '../../scene/cockpitConfig';
import type { SimState } from '../../sim/sim';
import { leverOf } from '../../sim/state';
import { mfdFields } from './mfd';
import { blankMaterial, ndMode, ndRange, recently, thr } from '../airbus/cockpit';
import { A380_SCREENS } from './displays';
import { abSys } from '../airbus/sys';

/** Long side (px) of each A380 screen's canvas; the aspect comes from the mesh's shape. */
const A380_RES: Partial<Record<ScreenId, number>> = {
  pfd1: 900,
  pfd2: 900,
  nd1: 900,
  nd2: 900,
  ewd: 900,
  sd: 900,
  cdu1: 900,
  mfd1: 800,
  cdu2: 900,
  stby: 512,
  bat1: 192,
};

/** Debug / backlight layers lying exactly on the screens: hidden, or they flicker against them. */
const A380_HIDDEN_MATS = new Set(['SCREEN_DISPLAY_BACKLIGHT', 'DISPLAY_RAINBOW_01_CHECKED']);

/** Lesson shortcuts mapped to the current MFD fields. */
export const A380_MFD_LSK = ['L', 'R'].flatMap((side) => [1, 2, 3, 4, 5, 6].map((n) => `MFD_CPT_LSK${n}_${side}`));

const lskMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, transparent: true, opacity: 0, depthWrite: false });
lskMaterial.name = 'MFD_LSK_HITBOX';

const updateAnchors = new WeakMap<THREE.Object3D, (s: SimState) => void>();

/** Retain the lesson camera anchors. Actual clicks use the screen UV and the current page. */
function addMfdKeys(root: THREE.Object3D): string[] {
  const screen = root.getObjectByName('SCREEN_DU_MFDL') as THREE.Mesh | undefined;
  if (!screen?.isMesh) return [];
  if (root.getObjectByName(A380_MFD_LSK[0])) return A380_MFD_LSK;
  remapUvs(screen, true);
  const f = uvFrame(screen.geometry);
  if (!f) return [];
  // Lift the boxes a few mm off the glass, towards the pilot (aft, −Z in the model).
  root.updateMatrixWorld(true);
  let normal = new THREE.Vector3().crossVectors(f.eu, f.ev).normalize();
  const worldN = normal.clone().transformDirection(screen.matrixWorld);
  if (worldN.z > 0) normal = normal.negate();
  const lift = normal.multiplyScalar(0.003);
  const at = (u: number, v: number) => f.o.clone().addScaledVector(f.eu, u).addScaledVector(f.ev, v).add(lift);
  const anchors = A380_MFD_LSK.map((name) => {
    const [, n, side] = /LSK(\d)_([LR])/.exec(name)!;
    const box = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), lskMaterial);
    box.name = name;
    box.visible = false;
    box.matrixAutoUpdate = false;
    box.raycast = () => {};
    screen.add(box);
    return { box, key: side + n };
  });
  let last: SimState['fms'] | undefined;
  updateAnchors.set(root, (s) => {
    if (last === s.fms) return;
    last = s.fms;
    const fields = mfdFields(s);
    for (const { box, key } of anchors) {
      const t = fields.get(key);
      box.visible = !!t;
      if (!t) continue;
      box.matrix.makeBasis(f.eu.clone().multiplyScalar(t.w / 640), f.ev.clone().multiplyScalar(t.h / 800), normal);
      box.matrix.setPosition(at((t.x + t.w / 2) / 640, (t.y + t.h / 2) / 800));
      box.updateMatrixWorld(true);
    }
  });
  return A380_MFD_LSK;
}

/**
 * A380 overhead toggles: the clip ends at the forward (ON) position, as FBW's anim value 0 = OFF.
 * The 3-position LAND (ON / OFF / RETRACT) and NOSE (T.O. / TAXI / OFF) switches run the other way:
 * their clips *start* at the forward position (checked against the keyframes: the same rotation as
 * BEACON's ON end), so the forward ON / T.O. position (state 2) is frame 0.
 */
const onFwd = (on: boolean) => (on ? 1 : 0);
const fwdFirst3 = (pos: number) => 1 - pos / 2;

export const A380_COCKPIT: CockpitConfig = {
  hidden: () => false,
  hitboxNodes: new Set(),
  screen: (mesh, mat) => {
    if (A380_HIDDEN_MATS.has(mat.name)) return null;
    const key = mesh.name in A380_SCREENS ? mesh.name : mat.name;
    const id = A380_SCREENS[key];
    if (id === null) return null;
    if (id === undefined) return undefined;
    if (id === 'blank') return blankMaterial;
    // The FCU windows are regions of one atlas: its UVs stay as they are (see drawFcuA380).
    if (id === 'fcu') return screenMaterial(id, 'a380', [2048, 1024]);
    const [aspect] = remapUvs(mesh, true);
    const long = A380_RES[id] ?? 512;
    const size: [number, number] =
      aspect >= 1 ? [long, Math.max(32, Math.round(long / aspect))] : [Math.max(32, Math.round(long * aspect)), long];
    return screenMaterial(id, 'a380', size);
  },
  unlitLegend: (name, mat) => /_SEQ\d$/.test(name) && mat.name === 'A380_PUSHBUTTON_DECAL',
  /** Korry pushbuttons: SEQ1 = upper legend (FAULT / AVAIL), SEQ2 = lower legend (ON / OFF). */
  lamps: {
    PUSH_OVHD_ELEC_BAT1_SEQ2: (s) => !abSys(s).elec.bat[0],
    PUSH_OVHD_ELEC_BAT2_SEQ2: (s) => !abSys(s).elec.bat[1],
    PUSH_OVHD_ELEC_BATESS_SEQ2: (s) => !abSys(s).elec.bat[2],
    PUSH_OVHD_ELEC_BATAPU_SEQ2: (s) => !abSys(s).elec.bat[3],
    PUSH_OVHD_ELEC_EXTPWR_SEQ1: (s) => abSys(s).elec.extAvail && !abSys(s).elec.extOn,
    PUSH_OVHD_ELEC_EXTPWR_SEQ2: (s) => abSys(s).elec.extOn,
    PUSH_OVHD_ELEC_GEN1_SEQ1: (s) => !s.eng[0].running,
    PUSH_OVHD_ELEC_GEN2_SEQ1: (s) => !s.eng[1]?.running,
    PUSH_OVHD_ELEC_GEN3_SEQ1: (s) => !s.eng[2]?.running,
    PUSH_OVHD_ELEC_GEN4_SEQ1: (s) => !s.eng[3]?.running,
    PUSH_OVHD_APU_MASTERSW_SEQ2: (s) => abSys(s).apu.master,
    PUSH_OVHD_APU_START_SEQ1: (s) => abSys(s).apu.avail,
    PUSH_OVHD_APU_START_SEQ2: (s) => abSys(s).apu.starting,
    PUSH_OVHD_PROBESWINDOW_SEQ2: (s) => s.pitot[0],
    PUSH_OVHD_AIRCOND_APUBLEED_SEQ2: (s) => abSys(s).apu.bleed,
    PUSH_OVHD_AIRCOND_PACK1_SEQ2: (s) => !abSys(s).air.packs[0],
    PUSH_OVHD_AIRCOND_PACK2_SEQ2: (s) => !abSys(s).air.packs[1],
    PUSH_RTO_ARM_SEQ2: (s) => abSys(s).autobrake.rto,
    // FCU / EFIS buttons: their `_SEQ2` decal is the always-backlit legend; the green ON bars are in
    // the emissive map of the button body itself.
    PUSH_EFIS_CS_LS: (s) => s.fgc.ls,
    PUSH_FCU_FD: (s) => s.fgc.fd,
    PUSH_FCU_AP1: (s) => s.fgc.ap,
    PUSH_FCU_ATHR: (s) => s.fgc.athr !== 'OFF',
    PUSH_FCU_LOC: (s) => !s.fgc.appr && (s.fgc.lat === 'LOC' || s.fgc.latArmed === 'LOC'),
    PUSH_FCU_APPR: (s) => s.fgc.appr,
    PUSH_GLARESHIELD_CS_MASTERCAUT_SEQ1: (s) => abSys(s).ecam.masterCaution,
    PUSH_GLARESHIELD_CS_MASTERWARN_SEQ1: (s) => recently(s, s.fgc.apDiscAt, 3) && s.t % 0.8 < 0.5,
    PUSH_AUTOBKR_LDGGEAR_1_SEQ2: (s) => s.gear === 'DOWN',
    PUSH_AUTOBKR_LDGGEAR_2_SEQ2: (s) => s.gear === 'DOWN',
    PUSH_AUTOBKR_LDGGEAR_3_SEQ2: (s) => s.gear === 'DOWN',
    ...Object.fromEntries(
      (
        [
          ['ENG', 'ENG'],
          ['APU', 'APU'],
          ['WHEEL', 'WHEEL'],
          ['DOOR', 'DOOR'],
          ['ELAC', 'ELEC'],
          ['FUEL', 'FUEL'],
          ['BLEED', 'BLEED'],
          ['STS', 'STS'],
          ['FCTL', 'FCTL'],
          ['HYD', 'HYD'],
        ] as const
      ).map(([btn, page]) => [`PUSH_ECAM_${btn}_SEQ1`, (s: SimState) => abSys(s).ecam.manual && abSys(s).ecam.page === page]),
    ),
  },
  anims: (s) => ({
    yoke_lever_stick_fore1_aft: 0.5 + s.input.pitch / 70,
    yoke_lever_stick1_l_r: 0.5 + s.input.roll / 70,
    pedals_lever_l_r: 0.5 + (s.flight.onGround ? s.input.yaw / 130 : 0),
    throttle_lever_1: thr(leverOf(s, 0)),
    throttle_lever_2: thr(leverOf(s, 1)),
    throttle_lever_3: thr(leverOf(s, 2)),
    throttle_lever_4: thr(leverOf(s, 3)),
    flaps_lever: s.flaps / 4,
    lever_landing_gear: s.gear === 'DOWN' ? 1 : 0,
    lever_parking_brake: s.parkBrake ? 1 : 0,
    // Frame 1 = pulled up (ARMED), frame 6 = RET, frame 20 = FULL (the ground spoilers deploy it).
    lever_speed_brake: abSys(s).spoilers.up ? 1 : s.speedbrake ? 0.62 : abSys(s).spoilers.arm ? 0 : 0.27,
    KNOB_ENGINES_MODE: abSys(s).engStart.mode / 2,
    SWITCH_ENGINES_ENG1: s.eng[0].runStop ? 1 : 0,
    SWITCH_ENGINES_ENG2: s.eng[1]?.runStop ? 1 : 0,
    SWITCH_ENGINES_ENG3: s.eng[2]?.runStop ? 1 : 0,
    SWITCH_ENGINES_ENG4: s.eng[3]?.runStop ? 1 : 0,
    KNOB_OVHD_ADIRS_1: abSys(s).adirs.modes[0] / 2,
    KNOB_OVHD_ADIRS_2: abSys(s).adirs.modes[1] / 2,
    KNOB_OVHD_ADIRS_3: abSys(s).adirs.modes[2] / 2,
    KNOB_SWITCHING_BRK: abSys(s).autobrake.setting / 5,
    SWITCH_OVHD_EXTLT_STROBE: abSys(s).extLights.strobe / 2,
    SWITCH_OVHD_EXTLT_BEACON: onFwd(s.lights.beacon),
    SWITCH_OVHD_EXTLT_WING: onFwd(s.lights.wing),
    SWITCH_OVHD_EXTLT_NAVLOGO: onFwd(s.lights.nav),
    SWITCH_OVHD_EXTLT_LOGO: onFwd(s.lights.nav),
    SWITCH_OVHD_EXTLT_RWY: onFwd(s.lights.taxi),
    SWITCH_OVHD_EXTLT_LANDL: fwdFirst3(abSys(s).extLights.land),
    SWITCH_OVHD_EXTLT_NOSE: fwdFirst3(abSys(s).extLights.nose),
    // OFF / AUTO / ON: the trainer has OFF and ON.
    SWITCH_OVHD_INTLT_SEATBELT: onFwd(s.lights.seatbelt),
    ...cabinClips(s, {
      sel: { SWITCH_OVHD_INTLT_NOSMOKING: 'noSmoking', SWITCH_OVHD_INTLT_EMEREXIT: 'emerExit', SWITCH_OVHD_INTLT_ANNLT: 'ann' },
      dim: { LIGHTING_Knob_Panel: 'integ', LIGHTING_Knob_Glareshield: 'flood', LIGHTING_Knob_Pedestal: 'flood' },
      door: ['COCKPITDOOR_OPEN_ANIM'],
      fwdFirst: true,
    }),
    KNOB_FCU_SPEED: knob(s.fgc.spd, 1),
    KNOB_FCU_HDG: knob(s.fgc.hdgBug, 1),
    KNOB_FCU_ALT: knob(s.fgc.altSel, 100),
    KNOB_FCU_UPDN: knob(s.fgc.vsTarget, 100),
    KNOB_EFIS_CS_BARO1: knob(Math.round(s.fgc.baro * 100), 1),
    KNOB_EFIS_CS_ROSE: ndMode(s),
    KNOB_EFIS_CS_RANGE: ndRange(s),
  }),
  // The cockpit door swings open and shut in about 1.4 s.
  slow: { COCKPITDOOR_OPEN_ANIM: 0.7 },
  instant: new Set(['KNOB_FCU_SPEED', 'KNOB_FCU_HDG', 'KNOB_FCU_ALT', 'KNOB_FCU_UPDN', 'KNOB_EFIS_CS_BARO1']),
  dynamicNodes: A380_MFD_LSK,
  updateParts: (root, s) => updateAnchors.get(root)?.(s),
  addParts: addMfdKeys,
};
