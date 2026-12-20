/**
 * The TBM 930 cockpit model: the G3000 screens, the autopilot (GMC 710) lamps, levers and switches,
 * and how each clip follows the simulator. The touch controller (GTC) is a screen: invisible click
 * boxes laid over it (addParts) stand for its touch buttons and keypad keys.
 */
import { cabinClips } from '../../systems/cabin';
import * as THREE from 'three';
import { screenMaterial, type ScreenId } from '../../displays/displays';
import { knob, remapUvs, uvFrame, type CockpitConfig } from '../../scene/cockpitConfig';
import { mapRange } from '../../systems/map';
import type { SimState } from '../../sim/sim';
import { leverOf } from '../../sim/state';
import { TBM_SCREENS } from './displays';
import { gtcBoxName, gtcButton, gtcKeys, type Rect } from './layout';
import { offOnAutoPos, TBM_MAP } from './sim';
import { TBM_FLT_IDLE } from './profile';

/** Long side (px) of each screen's canvas; the aspect comes from the mesh. */
const TBM_RES: Partial<Record<ScreenId, number>> = { pfd1: 1000, mfd1: 1000, cdu1: 760, stby: 400, stby2: 400 };

/** The touch buttons (L1–L6 / R1–R6) and keys of the GTC, with their rectangles on the screen. */
function gtcBoxes(): { name: string; r: Rect }[] {
  const out: { name: string; r: Rect }[] = [];
  for (const side of ['L', 'R'] as const) for (let n = 1; n <= 6; n++) out.push({ name: gtcBoxName(`${side}${n}`), r: gtcButton(side, n) });
  for (const { key, r } of gtcKeys()) out.push({ name: gtcBoxName(key), r });
  return out;
}

const boxMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false });
boxMaterial.name = 'GTC_HITBOX';

/** Invisible click boxes over the pilot's GTC screen (WT_TSC_L), named GEN_GTC_<key>. */
function addGtcKeys(root: THREE.Object3D): string[] {
  const boxes = gtcBoxes();
  const names = boxes.map((b) => b.name);
  if (root.getObjectByName(names[0])) return names;
  const screen = root.getObjectByName('WT_TSC_L') as THREE.Mesh | undefined;
  if (!screen?.isMesh) return [];
  remapUvs(screen, true);
  const f = uvFrame(screen.geometry);
  if (!f) return [];
  // A few mm off the glass, towards the pilot.
  root.updateMatrixWorld(true);
  let normal = new THREE.Vector3().crossVectors(f.eu, f.ev).normalize();
  const worldN = normal.clone().transformDirection(screen.matrixWorld);
  if (worldN.z > 0) normal = normal.negate();
  const lift = normal.multiplyScalar(0.002);
  const at = (u: number, v: number) => f.o.clone().addScaledVector(f.eu, u).addScaledVector(f.ev, v).add(lift);
  for (const { name, r } of boxes) {
    const corners = [at(r.x, r.y), at(r.x + r.w, r.y), at(r.x + r.w, r.y + r.h), at(r.x, r.y + r.h)];
    const geo = new THREE.BufferGeometry().setFromPoints(corners);
    geo.setIndex([0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]);
    geo.computeVertexNormals();
    const box = new THREE.Mesh(geo, boxMaterial);
    box.name = name;
    box.renderOrder = 2;
    screen.add(box);
  }
  return names;
}

/**
 * Power lever clips (TBM930_interior.xml): `lever_throttle` runs 0–50 % through the start gate
 * (CUT OFF, LO IDLE, HI IDLE, with the lever moved sideways into the gate) and 37–100 % through the
 * power range (FLT IDLE to MAX).
 */
function powerLever(s: SimState) {
  const v = leverOf(s, 0);
  if (v < TBM_FLT_IDLE) return { y: (v / 2) * 0.5, gate: true };
  return { y: 0.37 + (0.63 * (v - TBM_FLT_IDLE)) / 2, gate: false };
}

/** Asobo three-position switches: the first listed state is at 0 %, the second at 50 %, the rest at 100 %. */
const three = (pos: number) => pos / 2;
/**
 * A switch's clip from its position counted from the bottom (0 bottom, 2 top): the clips run from the top
 * position (0 %) down to the bottom one (100 %), e.g. SOURCE GPU / BATT / OFF, AUX BP AUTO / ON / OFF.
 */
const fromBottom = (pos: number) => 1 - pos / 2;

export const TBM_COCKPIT: CockpitConfig = {
  // Hidden with the yoke: the column and wheel; the base (…_VISIBILITY) stays, to click it back.
  yokes: ['YOKE_UPDN_LEFT', 'YOKE_UPDN_RIGHT'],
  // The legacy AS_* screens sit under the WT_* ones; the pilot figure and its seat belt aren't needed.
  hidden: (name) => /^AS_(PFD|MFD|TSC)/.test(name) || name === 'SOL_PILOT_MALE',
  hitboxNodes: new Set([
    'hitbox_ELECTRICPOWER_LEVER_GENERATORRESET',
    'hitbox_ENGINESTART_SWITCH_IGNITION',
    'hitbox_ENGINESTART_SWITCH_STARTER',
    'hitbox_LANDING_GEAR_LEVER',
    'hitbox_LEVER_FLAPS',
    'hitbox_LEVER_MAN_OVRD',
    'hitbox_LEVER_THROTTLE',
    'hitbox_PUSH_LEVER_THROTTLE',
    'hitbox_wheel_autopilot_vs_DN',
    'hitbox_wheel_autopilot_vs_UP',
  ]),
  screen: (mesh, mat) => {
    const id = TBM_SCREENS[mat.name];
    if (id === null) return null;
    if (id === undefined) return undefined;
    const [aspect] = remapUvs(mesh, true);
    const long = TBM_RES[id] ?? TBM_RES[id === 'pfd2' ? 'pfd1' : 'cdu1'] ?? 512;
    const size: [number, number] = aspect >= 1 ? [long, Math.max(32, Math.round(long / aspect))] : [Math.max(32, Math.round(long * aspect)), long];
    return screenMaterial(id, 'tbm930', size);
  },
  addParts: addGtcKeys,
  /** The green bars of the GMC 710 autopilot keys. */
  lamps: {
    push_autopilot_AP_active: (s) => s.fgc.ap,
    push_autopilot_YD_active: (s) => s.fgc.yd,
    push_autopilot_FD_active: (s) => s.fgc.fd,
    push_autopilot_HDG_active: (s) => s.fgc.lat === 'HDG',
    push_autopilot_NAV_active: (s) => s.fgc.lat === 'NAV' || s.fgc.latArmed === 'NAV' || s.fgc.lat === 'LOC' || (!s.fgc.appr && s.fgc.latArmed === 'LOC'),
    push_autopilot_APR_active: (s) => s.fgc.appr,
    push_autopilot_ALT_active: (s) => s.fgc.vert === 'ALT' || s.fgc.vert === 'ALTS',
    push_autopilot_VS_active: (s) => s.fgc.vert === 'VS',
    push_autopilot_FLC_active: (s) => s.fgc.vert === 'FLC',
    push_autopilot_VNV_active: (s) => s.fgc.vnav,
    push_autopilot_BANK_active: (s) => s.fgc.bank,
  },
  anims: (s) => {
    const lever = powerLever(s);
    const e = s.sys.srcElec;
    const t = s.sys.pt6;
    return {
      ...cabinClips(s, { sel: { SWITCH_LIGHT_CABIN: 'cabin' }, dim: { INTLIGHTS_KNOB_PANEL: 'integ' } }),
      lever_throttle: lever.y,
      // INVERT_ANIM: the clip's start is the lever moved sideways into the start gate.
      lever_throttle_horizontal: lever.gate ? 0 : 1,
      lever_throttle_leather_Left: lever.gate ? 0.5 : lever.y,
      lever_throttle_leather_Right: lever.gate ? lever.y * 2 : 1,
      lever_flap: s.flaps === 0 ? 0 : s.flaps === 10 ? 0.5 : 1,
      LANDING_GEAR_LEVER: s.gear === 'DOWN' ? 1 : 0,
      lever_stick_l_r: 0.5 + s.input.roll / 80,
      lever_stick_fore_aft: 0.5 + s.input.pitch / 80,
      HANDLING_RudderPedals_l_r: 0.5 + s.input.yaw / 130,
      PARKBRAKE_KNOB_L: s.parkBrake ? 1 : 0,
      // Crash lever: the clip runs from up (0) to down (1).
      ELECTRICPOWER_LEVER_GENERATORRESET: e?.crashBar ? 0 : 1,
      // SOURCE: GPU (0 %), BATT (50 %), OFF (100 %); GENERATOR: ST-BY, MAIN, OFF.
      ELECTRICPOWER_SWITCH_SOURCE: three(e ? [2, 1, 0][e.source] : 2),
      ELECTRICPOWER_SWITCH_GENERATOR: three(e ? [2, 1, 0][e.gen] : 2),
      // ON (0 %), OFF (50 %), ABORT (100 %): ON while the starter runs, ABORT for a moment (it springs back).
      ENGINESTART_SWITCH_STARTER: t?.starter ? 0 : t?.abortUntil !== undefined && s.t < t.abortUntil ? 1 : 0.5,
      // IGNITION and AUX BP: AUTO (0 %), ON (50 %), OFF (100 %).
      ENGINESTART_SWITCH_IGNITION: fromBottom(offOnAutoPos(t?.ignition ?? 1)),
      FUEL_SWITCH_AUXBP: fromBottom(offOnAutoPos(t?.auxBp ?? 0)),
      FUEL_PUSH_FUELSEL: t?.fuelAuto ? 0 : 1,
      DEICESYSTEM_SWITCH_INERTSEP: t?.inertSep ? 1 : 0,
      APTRIMS_SWITCH: t?.apTrims ? 1 : 0,
      PRESSURIZATION_SWITCH_BLEED: three(t?.bleed ?? 0),
      DEICESYSTEM_SWITCH_PITOT_L: s.pitot[0] ? 1 : 0,
      DEICESYSTEM_SWITCH_PITOT_R: s.pitot[1] ? 1 : 0,
      // LDG (0 %), TAXI (50 %), OFF (100 %).
      EXTLIGHTS_SWITCH_TAXI: fromBottom(s.lights.landing ? 2 : s.lights.taxi ? 1 : 0),
      EXTLIGHTS_PUSH_NAV: s.lights.nav ? 1 : 0,
      EXTLIGHTS_PUSH_STROBE: s.lights.strobe ? 1 : 0,
      knob_autopilot_HDG: knob(s.fgc.hdgBug, 1),
      knob_autopilot_ALTSEL: knob(s.fgc.altSel, 100),
      knob_autopilot_CRS1: knob(s.fgc.crs1, 1),
      knob_baro_STD_1: knob(Math.round(s.fgc.baro * 100), 1),
      AS580_KNOB_02_L: knob(TBM_MAP.ranges.indexOf(mapRange(s)), 1, 12),
      AS580_KNOB_02_R: knob(TBM_MAP.ranges.indexOf(mapRange(s)), 1, 12),
      // Sun visors stowed against the ceiling.
      SUN_VISOR_PILOT_part01: 0,
      SUN_VISOR_PILOT_part02: 0,
      SUN_VISOR_COPILOT_part01: 0,
      SUN_VISOR_COPILOT_part02: 0,
    };
  },
  instant: new Set(['knob_autopilot_HDG', 'knob_autopilot_ALTSEL', 'knob_autopilot_CRS1', 'knob_baro_STD_1', 'AS580_KNOB_02_L', 'AS580_KNOB_02_R']),
};
