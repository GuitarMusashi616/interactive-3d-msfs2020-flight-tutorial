/**
 * Per-aircraft facts about the cockpit model: which meshes are screens, button lamps, levers and
 * how each animation clip follows the simulator (as a 0..1 fraction of the clip).
 */
import * as THREE from 'three';
import type { AircraftId } from '../config';
import { A320_SCREENS, A380_SCREENS, SCREEN_IDS, screenMaterial, type ScreenId } from '../displays/displays';
import { MAP_RANGES, mapRange } from '../sim/cj4';
import { DETENT_ANIM, type SimState } from '../sim/sim';
import { leverOf } from '../sim/state';
import { MFD_LAYOUT, mfdRowH, mfdRowV } from '../displays/drawA380';

/** Big controls that stand in front of others: what they cover can be clicked through them. */
const COVERING = new Set(['yoke', 'yoke_hider_l', 'yoke_hider_r', 'sidestick']);
export const isCoveringControl = (id: string) => COVERING.has(id);

export interface CockpitConfig {
  /** Nodes that are never shown (stray parts, duplicated screens…). */
  hidden: (name: string, parentName: string) => boolean;
  /** Nodes shown / hidden or otherwise changed while running (besides the animated ones). */
  dynamicNodes?: string[];
  /** Invisible click-box meshes that must stay raycastable. */
  hitboxNodes: Set<string>;
  /** Replacement material for a screen mesh (null = hide the mesh, undefined = not a screen). */
  screen: (mesh: THREE.Mesh, firstMaterial: THREE.Material) => THREE.Material | null | undefined;
  lamps: Record<string, (s: SimState) => boolean>;
  /**
   * Legend meshes that glow by themselves in the model (a constant emissive) but are not driven by
   * `lamps`: they are shown unlit (e.g. the A380's FAULT legends).
   */
  unlitLegend?: (name: string, mat: THREE.Material) => boolean;
  anims: (s: SimState) => Record<string, number>;
  /** Clips that turn freely (knobs): shown at the goal immediately instead of gliding. */
  instant?: Set<string>;
  /**
   * Adds made-up parts to the loaded model (e.g. click boxes over a screen) and returns their names,
   * which then count as model nodes for controls.json. Must be safe to run twice on the same scene.
   */
  addParts?: (root: THREE.Object3D) => string[];
}

/** Value for a lever between two detents. */
const between = (at: readonly number[], v: number) => {
  const i = Math.min(Math.floor(v), at.length - 2);
  return at[i] + (at[i + 1] - at[i]) * (v - i);
};
const knob = (v: number, step: number, detents = 36) => ((((v / step) % detents) + detents) % detents) / detents;

// ---------------------------------------------------------------- CJ4

const CJ4_STRAY = new Set(['HANDLING_Yoke_Base', 'HANDLING_YOKE_BASE_1']);

const CJ4: CockpitConfig = {
  // Stray parts ~4.5 m ahead of the nose; legacy "AS_*" screen meshes overlapping the WT_* ones.
  hidden: (name, parent) => CJ4_STRAY.has(name) || /^AS_(PFD|MFD|FMS)_Screen/.test(name) || /^AS_(PFD|MFD|FMS)_Screen/.test(parent),
  dynamicNodes: ['HANDLING_Yoke_Hider_1', 'HANDLING_Yoke_Hider_2'],
  hitboxNodes: new Set(['HANDLING_Yoke_Hider_1_Add_2', 'HANDLING_Yoke_Hider_2_Add_2']),
  screen: (_mesh, mat) => (SCREEN_IDS[mat.name] ? screenMaterial(SCREEN_IDS[mat.name], 'cj4') : undefined),
  /** The `*_SEQ1` / `*_SEQ2` decal meshes carry the lit legend (RUN/STOP: SEQ1 = RUN, SEQ2 = STOP). */
  lamps: {
    LIGHTING_Push_Light_Beacon_1_SEQ1: (s) => s.lights.beacon,
    LIGHTING_Push_Light_Navigation_1_SEQ1: (s) => s.lights.nav,
    LIGHTING_Push_Light_Taxi_1_SEQ1: (s) => s.lights.taxi,
    LIGHTING_Push_Light_Logo_1_SEQ1: (s) => s.lights.logo,
    LIGHTING_Push_Light_Strobe_1_SEQ1: (s) => s.lights.strobe,
    LIGHTING_Push_Light_Landing_1_SEQ1: (s) => s.lights.landing,
    LIGHTING_Push_Light_SeatBelt_SEQ1: (s) => s.lights.seatbelt,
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
    HANDLING_YOKE_Lever_StickLR: 0.5 + s.input.roll / 80,
    HANDLING_YOKE_Lever_StickForeAft: 0.5 + s.input.pitch / 80,
    HANDLING_RudderPedals: 0.5 + s.input.yaw / 130,
    HANDLING_Lever_Flaps: s.flaps === 0 ? 0 : s.flaps === 15 ? 0.5 : 1,
    ENGINE_Lever_Throttle_1: between(DETENT_ANIM, s.throttle[0]),
    ENGINE_Lever_Throttle_2: between(DETENT_ANIM, s.throttle[1]),
    LANDING_GEAR_Lever_Gear: s.gear === 'DOWN' ? 1 : 0,
    LANDING_GEAR_Switch_ParkingBrake: s.parkBrake ? 1 : 0,
    ELECTRICAL_Switch_Battery_Master_1: s.elec.battery === 'ON' ? 0 : s.elec.battery === 'OFF' ? 0.5 : 1,
    ELECTRICAL_Switch_Avionics_Bus_1: s.elec.avionics ? 0 : 0.5,
    HANDLING_Lever_Spoilers: s.speedbrake ? 1 : 0,
    AUTOPILOT_Knob_Heading: knob(s.fgc.hdgBug, 1),
    AUTOPILOT_Knob_Altitude: knob(s.fgc.altSel, 100),
    AUTOPILOT_Knob_SpeedMach: knob(s.fgc.spd, 1),
    AUTOPILOT_Knob_Course_1: knob(s.fgc.crs1, 1),
    AUTOPILOT_Knob_Baro_1: knob(Math.round(s.fgc.baro * 100), 1),
    MFD_Knob_Range_1: knob(MAP_RANGES.indexOf(mapRange(s)), 1, 12),
  }),
  instant: new Set(['MFD_Knob_Range_1', 'AUTOPILOT_Knob_Heading', 'AUTOPILOT_Knob_Altitude', 'AUTOPILOT_Knob_SpeedMach', 'AUTOPILOT_Knob_Course_1', 'AUTOPILOT_Knob_Baro_1']),
};

// ---------------------------------------------------------------- A320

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

/**
 * The iniBuilds screens are cut-outs of shared texture atlases ($Main_Displays is a 3×3 grid of
 * displays). Each screen mesh gets its own copy of the geometry with the UVs stretched over the
 * whole 0..1 range, so one canvas per display maps onto it. The atlases are square, so the UV
 * region's aspect is the screen's aspect.
 */
function remapUvs(mesh: THREE.Mesh, physicalAspect = false): [number, number] {
  const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute | undefined;
  if (!uv) return [1, 1];
  if (!mesh.userData.uvRemapped) {
    mesh.geometry = mesh.geometry.clone();
    const a = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
    // Only the vertices this mesh draws: primitives of one glTF mesh may share a vertex buffer.
    const used = usedVertices(mesh.geometry);
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (const i of used) {
      u0 = Math.min(u0, a.getX(i));
      u1 = Math.max(u1, a.getX(i));
      v0 = Math.min(v0, a.getY(i));
      v1 = Math.max(v1, a.getY(i));
    }
    const du = Math.max(u1 - u0, 1e-6), dv = Math.max(v1 - v0, 1e-6);
    const out = new Float32Array(a.count * 2);
    for (let i = 0; i < a.count; i++) {
      out[i * 2] = (a.getX(i) - u0) / du;
      out[i * 2 + 1] = (a.getY(i) - v0) / dv;
    }
    mesh.geometry.setAttribute('uv', new THREE.BufferAttribute(out, 2));
    mesh.userData.uvRemapped = true;
    if (physicalAspect) {
      const f = uvFrame(mesh.geometry);
      mesh.userData.uvAspect = f ? f.eu.length() / Math.max(f.ev.length(), 1e-6) : du / dv;
    } else mesh.userData.uvAspect = du / dv;
  }
  return [mesh.userData.uvAspect as number, 1];
}

function usedVertices(geo: THREE.BufferGeometry): number[] {
  const n = geo.getAttribute('position').count;
  if (!geo.index) return Array.from({ length: n }, (_, i) => i);
  const set = new Set<number>();
  const { start, count } = geo.drawRange;
  const end = Math.min(geo.index.count, count === Infinity ? geo.index.count : start + count);
  for (let i = start; i < end; i++) set.add(geo.index.getX(i));
  return [...set];
}

/**
 * Least-squares fit of position = o + u·eu + v·ev over a flat screen mesh (mesh-local space), so
 * points of the screen picture can be placed in 3D.
 */
function uvFrame(geo: THREE.BufferGeometry): { o: THREE.Vector3; eu: THREE.Vector3; ev: THREE.Vector3 } | null {
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  const used = usedVertices(geo);
  if (used.length < 3) return null;
  // Normal equations for [1 u v] → x, y, z.
  const m = new THREE.Matrix3();
  let s1 = 0, su = 0, sv = 0, suu = 0, suv = 0, svv = 0;
  const b = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const p = new THREE.Vector3();
  for (const i of used) {
    const u = uv.getX(i), v = uv.getY(i);
    p.fromBufferAttribute(pos, i);
    s1 += 1; su += u; sv += v; suu += u * u; suv += u * v; svv += v * v;
    b[0].add(p);
    b[1].addScaledVector(p, u);
    b[2].addScaledVector(p, v);
  }
  m.set(s1, su, sv, su, suu, suv, sv, suv, svv);
  if (Math.abs(m.determinant()) < 1e-12) return null;
  const inv = m.clone().invert().elements; // column-major
  const row = (r: number) => b[0].clone().multiplyScalar(inv[r]).addScaledVector(b[1], inv[3 + r]).addScaledVector(b[2], inv[6 + r]);
  return { o: row(0), eu: row(1), ev: row(2) };
}

const blankMaterial = new THREE.MeshBasicMaterial({ color: '#05070a', toneMapped: false });

const ndMode = (s: SimState) => s.ab.ndMode / 4;
const ndRange = (s: SimState) => Math.max(0, [10, 20, 40, 80, 160, 320].indexOf(s.ab.ndRange)) / 5;
/** Throttle travel: TLA −20° (full reverse) … 0 IDLE … 25 CL … 35 FLX/MCT … 45 TOGA over the clip. */
const TLA = [-20, 0, 25, 35, 45];
const thr = (d: number) => (between(TLA, d) + 20) / 65;
const recently = (s: SimState, t: number, secs: number) => t > 0 && s.t - t < secs;

const A320: CockpitConfig = {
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
    ELEC_BAT1_SEQ2: (s) => !s.ab.bat[0],
    ELEC_BAT2_SEQ2: (s) => !s.ab.bat[1],
    ELEC_EXT_SEQ1: (s) => s.ab.extAvail && !s.ab.extOn,
    ELEC_EXT_SEQ2: (s) => s.ab.extOn,
    ELEC_GEN1_SEQ1: (s) => !s.eng[0].running,
    ELEC_GEN2_SEQ1: (s) => !s.eng[1].running,
    APU_MASTER_SEQ2: (s) => s.ab.apuMaster,
    APU_START_SEQ1: (s) => s.ab.apuAvail,
    APU_START_SEQ2: (s) => s.ab.apuStarting,
    PROBE_HEAT_SEQ2: (s) => s.pitot[0],
    ND_SEL_FD_CPT_SEQ1: (s) => s.fgc.fd,
    ND_SEL_FD_CPT_SEQ2: (s) => s.fgc.fd,
    ND_SEL_LS_CPT_SEQ1: (s) => s.fgc.ls,
    ND_SEL_LS_CPT_SEQ2: (s) => s.fgc.ls,
    APU_BLEED_SEQ2: (s) => s.ab.apuBleed,
    AC_PACK1_SEQ2: (s) => !s.ab.packs[0],
    AC_PACK2_SEQ2: (s) => !s.ab.packs[1],
    ADIRS_ONBAT_SEQ1: (s) => s.ab.adirs.some((m) => m > 0) && s.ab.irsAlign < 0.04,
    AUTO_BRK_LO_SEQ2: (s) => s.ab.autobrake === 1,
    AUTO_BRK_MED_SEQ2: (s) => s.ab.autobrake === 2,
    AUTO_BRK_MAX_SEQ2: (s) => s.ab.autobrake === 3,
    AUTO_BRK_LO_SEQ1: (s) => s.ab.autobrake === 1 && s.ab.spoilersUp && s.flight.gs > 5,
    AUTO_BRK_MED_SEQ1: (s) => s.ab.autobrake === 2 && s.ab.spoilersUp && s.flight.gs > 5,
    FCU_SEL_AP1_SEQ1: (s) => s.fgc.ap,
    FCU_SEL_ATHR_SEQ1: (s) => s.fgc.athr !== 'OFF',
    FCU_SEL_LOC_SEQ1: (s) => !s.fgc.appr && (s.fgc.lat === 'LOC' || s.fgc.latArmed === 'LOC'),
    FCU_SEL_APPR_SEQ1: (s) => s.fgc.appr,
    MASTER_CAUT_CPT_SEQ1: (s) => s.ab.masterCaution,
    MASTER_CAUT_CPT_SEQ2: (s) => s.ab.masterCaution,
    MASTER_WARN_CPT_SEQ1: (s) => recently(s, s.ab.apDiscAt, 3) && s.t % 0.8 < 0.5,
    MASTER_WARN_CPT_SEQ2: (s) => recently(s, s.ab.apDiscAt, 3) && s.t % 0.8 < 0.5,
    GEAR_ANN_MAIN_LEFT_SEQ2: (s) => s.gear === 'DOWN',
    GEAR_ANN_MAIN_RIGHT_SEQ2: (s) => s.gear === 'DOWN',
    GEAR_ANN_NOSE_SEQ2: (s) => s.gear === 'DOWN',
    ...Object.fromEntries(
      (['ENG', 'APU', 'WHEEL', 'DOOR', 'ELEC', 'FUEL', 'BLEED', 'STS', 'FCTL', 'HYD'] as const).map((p) => [
        `ECAM_CP_SEL_${p}_SEQ1`,
        (s: SimState) => s.ab.sdManual && s.ab.sdPage === p,
      ]),
    ),
  },
  anims: (s) => ({
    SIDE_STICK_PITCH_CPT: 0.5 + s.input.pitch / 70,
    SIDE_STICK_ROLL_CPT: 0.5 + s.input.roll / 70,
    TILLERS: 0.5 + (s.flight.onGround ? s.input.yaw / 130 : 0),
    THR_1: thr(s.throttle[0]),
    THR_2: thr(s.throttle[1]),
    FLAPS: s.flaps / 4,
    GEAR_LEVER: s.gear === 'DOWN' ? 1 : 0,
    PARKING_BRAKE: s.parkBrake ? 1 : 0,
    // Armed = lever pulled up (start of the clip), retracted ≈ 25 %, then the speed-brake travel.
    SPEEDBRAKE: s.ab.spoilersUp ? 1 : s.speedbrake ? 0.62 : s.ab.spoilerArm ? 0 : 0.25,
    ENG_MODE: s.ab.engMode / 2,
    ENG1_SWITCH: s.eng[0].runStop ? 1 : 0,
    ENG2_SWITCH: s.eng[1].runStop ? 1 : 0,
    ADIRS_1: s.ab.adirs[0] / 2,
    ADIRS_2: s.ab.adirs[1] / 2,
    ADIRS_3: s.ab.adirs[2] / 2,
    LT_STROBE: s.ab.strobe / 2,
    LT_BEACON: s.lights.beacon ? 1 : 0,
    LT_WING: s.lights.wing ? 1 : 0,
    LT_NAVLOGO: s.lights.nav ? 1 : 0,
    LT_RWYTURN: s.lights.taxi ? 1 : 0,
    LT_LDG_L: s.ab.land / 2,
    LT_LDG_R: s.ab.land / 2,
    LT_TAXI: s.ab.nose / 2,
    LT_SIGN_SEATBELTS: s.lights.seatbelt ? 1 : 0,
    FCU_SPD: knob(s.fgc.spd, 1),
    FCU_HDG: knob(s.fgc.hdgBug, 1),
    FCU_ALT: knob(s.fgc.altSel, 100),
    FCU_VS: knob(s.fgc.vsTarget, 100),
    QNH_CPT: knob(Math.round(s.fgc.baro * 100), 1),
    ND_MAP_MODE_CPT: ndMode(s),
    ND_MAP_RANGE_CPT: ndRange(s),
  }),
  instant: new Set(['FCU_SPD', 'FCU_HDG', 'FCU_ALT', 'FCU_VS', 'QNH_CPT']),
};

// ---------------------------------------------------------------- A380

/** Long side (px) of each A380 screen's canvas; the aspect comes from the mesh's shape. */
const A380_RES: Partial<Record<ScreenId, number>> = {
  pfd1: 900,
  pfd2: 900,
  nd1: 900,
  nd2: 900,
  ewd: 900,
  sd: 900,
  cdu1: 900,
  cdu2: 900,
  stby: 512,
  bat1: 192,
};

/** Debug / backlight layers lying exactly on the screens: hidden, or they flicker against them. */
const A380_HIDDEN_MATS = new Set(['SCREEN_DISPLAY_BACKLIGHT', 'DISPLAY_RAINBOW_01_CHECKED']);

/** The six field rows at each side of the captain's MFD: names of the generated click boxes. */
export const A380_MFD_LSK = ['L', 'R'].flatMap((side) => [1, 2, 3, 4, 5, 6].map((n) => `MFD_CPT_LSK${n}_${side}`));

const lskMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false });
lskMaterial.name = 'MFD_LSK_HITBOX';

/**
 * Invisible boxes over the field rows of the captain's MFD, so the MCDU-style line select keys of
 * the procedures can be clicked on the screen itself (the real MFD uses the KCCU trackball cursor).
 */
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
  for (const name of A380_MFD_LSK) {
    const [, n, side] = /LSK(\d)_([LR])/.exec(name)!;
    const v = mfdRowV(Number(n));
    const h = mfdRowH() * 0.92;
    const [ua, ub] = side === 'L' ? [0, MFD_LAYOUT.edge] : [1 - MFD_LAYOUT.edge, 1];
    const corners = [at(ua, v - h / 2), at(ub, v - h / 2), at(ub, v + h / 2), at(ua, v + h / 2)];
    const geo = new THREE.BufferGeometry().setFromPoints(corners);
    geo.setIndex([0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]);
    geo.computeVertexNormals();
    const box = new THREE.Mesh(geo, lskMaterial);
    box.name = name;
    box.renderOrder = 2;
    screen.add(box);
  }
  return A380_MFD_LSK;
}

/**
 * A380 overhead toggles: the clip ends at the forward (ON) position, as FBW's anim value 0 = OFF.
 * (The 3-position LAND and NOSE switches run the other way: their clips start at the aft position.)
 */
const onFwd = (on: boolean) => (on ? 1 : 0);

const A380: CockpitConfig = {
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
    const size: [number, number] = aspect >= 1 ? [long, Math.max(32, Math.round(long / aspect))] : [Math.max(32, Math.round(long * aspect)), long];
    return screenMaterial(id, 'a380', size);
  },
  unlitLegend: (name, mat) => /_SEQ\d$/.test(name) && mat.name === 'A380_PUSHBUTTON_DECAL',
  /** Korry pushbuttons: SEQ1 = upper legend (FAULT / AVAIL), SEQ2 = lower legend (ON / OFF). */
  lamps: {
    PUSH_OVHD_ELEC_BAT1_SEQ2: (s) => !s.ab.bat[0],
    PUSH_OVHD_ELEC_BAT2_SEQ2: (s) => !s.ab.bat[1],
    PUSH_OVHD_ELEC_BATESS_SEQ2: (s) => !s.ab.bat[2],
    PUSH_OVHD_ELEC_BATAPU_SEQ2: (s) => !s.ab.bat[3],
    PUSH_OVHD_ELEC_EXTPWR_SEQ1: (s) => s.ab.extAvail && !s.ab.extOn,
    PUSH_OVHD_ELEC_EXTPWR_SEQ2: (s) => s.ab.extOn,
    PUSH_OVHD_ELEC_GEN1_SEQ1: (s) => !s.eng[0].running,
    PUSH_OVHD_ELEC_GEN2_SEQ1: (s) => !s.eng[1]?.running,
    PUSH_OVHD_ELEC_GEN3_SEQ1: (s) => !s.eng[2]?.running,
    PUSH_OVHD_ELEC_GEN4_SEQ1: (s) => !s.eng[3]?.running,
    PUSH_OVHD_APU_MASTERSW_SEQ2: (s) => s.ab.apuMaster,
    PUSH_OVHD_APU_START_SEQ1: (s) => s.ab.apuAvail,
    PUSH_OVHD_APU_START_SEQ2: (s) => s.ab.apuStarting,
    PUSH_OVHD_PROBESWINDOW_SEQ2: (s) => s.pitot[0],
    PUSH_OVHD_AIRCOND_APUBLEED_SEQ2: (s) => s.ab.apuBleed,
    PUSH_OVHD_AIRCOND_PACK1_SEQ2: (s) => !s.ab.packs[0],
    PUSH_OVHD_AIRCOND_PACK2_SEQ2: (s) => !s.ab.packs[1],
    PUSH_RTO_ARM_SEQ2: (s) => s.ab.rtoArm,
    PUSH_EFIS_CS_LS_SEQ2: (s) => s.fgc.ls,
    PUSH_FCU_FD_SEQ2: (s) => s.fgc.fd,
    PUSH_FCU_AP1_SEQ2: (s) => s.fgc.ap,
    PUSH_FCU_ATHR_SEQ2: (s) => s.fgc.athr !== 'OFF',
    PUSH_FCU_LOC_SEQ2: (s) => !s.fgc.appr && (s.fgc.lat === 'LOC' || s.fgc.latArmed === 'LOC'),
    PUSH_FCU_APPR_SEQ2: (s) => s.fgc.appr,
    PUSH_GLARESHIELD_CS_MASTERCAUT_SEQ1: (s) => s.ab.masterCaution,
    PUSH_GLARESHIELD_CS_MASTERWARN_SEQ1: (s) => recently(s, s.ab.apDiscAt, 3) && s.t % 0.8 < 0.5,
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
      ).map(([btn, page]) => [`PUSH_ECAM_${btn}_SEQ1`, (s: SimState) => s.ab.sdManual && s.ab.sdPage === page]),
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
    lever_speed_brake: s.ab.spoilersUp ? 1 : s.speedbrake ? 0.62 : s.ab.spoilerArm ? 0 : 0.27,
    KNOB_ENGINES_MODE: s.ab.engMode / 2,
    SWITCH_ENGINES_ENG1: s.eng[0].runStop ? 1 : 0,
    SWITCH_ENGINES_ENG2: s.eng[1]?.runStop ? 1 : 0,
    SWITCH_ENGINES_ENG3: s.eng[2]?.runStop ? 1 : 0,
    SWITCH_ENGINES_ENG4: s.eng[3]?.runStop ? 1 : 0,
    KNOB_OVHD_ADIRS_1: s.ab.adirs[0] / 2,
    KNOB_OVHD_ADIRS_2: s.ab.adirs[1] / 2,
    KNOB_OVHD_ADIRS_3: s.ab.adirs[2] / 2,
    KNOB_SWITCHING_BRK: s.ab.autobrake / 5,
    SWITCH_OVHD_EXTLT_STROBE: s.ab.strobe / 2,
    SWITCH_OVHD_EXTLT_BEACON: onFwd(s.lights.beacon),
    SWITCH_OVHD_EXTLT_WING: onFwd(s.lights.wing),
    SWITCH_OVHD_EXTLT_NAVLOGO: onFwd(s.lights.nav),
    SWITCH_OVHD_EXTLT_LOGO: onFwd(s.lights.nav),
    SWITCH_OVHD_EXTLT_RWY: onFwd(s.lights.taxi),
    SWITCH_OVHD_EXTLT_LANDL: s.ab.land / 2,
    SWITCH_OVHD_EXTLT_NOSE: s.ab.nose / 2,
    // OFF / AUTO / ON: the trainer has OFF and ON.
    SWITCH_OVHD_INTLT_SEATBELT: onFwd(s.lights.seatbelt),
    KNOB_FCU_SPEED: knob(s.fgc.spd, 1),
    KNOB_FCU_HDG: knob(s.fgc.hdgBug, 1),
    KNOB_FCU_ALT: knob(s.fgc.altSel, 100),
    KNOB_FCU_UPDN: knob(s.fgc.vsTarget, 100),
    KNOB_EFIS_CS_BARO1: knob(Math.round(s.fgc.baro * 100), 1),
    KNOB_EFIS_CS_ROSE: ndMode(s),
    KNOB_EFIS_CS_RANGE: ndRange(s),
  }),
  instant: new Set(['KNOB_FCU_SPEED', 'KNOB_FCU_HDG', 'KNOB_FCU_ALT', 'KNOB_FCU_UPDN', 'KNOB_EFIS_CS_BARO1']),
  addParts: addMfdKeys,
};

export const COCKPITS: Record<AircraftId, CockpitConfig> = { cj4: CJ4, a320: A320, a380: A380 };
