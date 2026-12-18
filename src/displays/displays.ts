/**
 * Canvas-texture displays mapped onto the real screen meshes of the cockpit model.
 * The screen UVs run (0,0) = top-left, so a canvas maps directly with flipY = false. (The A320's
 * screens share texture atlases: their UVs are remapped to a full 0..1 quad when the model loads.)
 */
import * as THREE from 'three';
import { isAirbus, type AircraftId } from '../config';
import { power, type SimState } from '../sim/sim';
import { drawCdu, drawMfd, drawMfd2, drawPfd, drawStby } from './draw';
import { drawFcuA380, drawMfdFms } from './drawA380';
import { baroText, drawAbNd, drawAbPfd, drawEwd, drawFcu, drawIsis, drawLcd, drawSd } from './drawA320';

export type ScreenId =
  | 'pfd1'
  | 'pfd2'
  | 'mfd1'
  | 'mfd2'
  | 'nd1'
  | 'nd2'
  | 'ewd'
  | 'sd'
  | 'cdu1'
  | 'cdu2'
  | 'stby'
  | 'fcu'
  | 'baro1'
  | 'baro2'
  | 'bat1'
  | 'bat2'
  | 'blank';

/** CJ4: glTF material name → display. */
export const SCREEN_IDS: Record<string, ScreenId> = {
  PFD_Screen_L: 'pfd1',
  PFD_Screen_R: 'pfd2',
  MFD_Screen_L: 'mfd1',
  MFD_Screen_R: 'mfd2',
  FMS_Screen_L: 'cdu1',
  FMS_Screen_R: 'cdu2',
  AttitudeBackup_Screen: 'stby',
};

/** A320: screen mesh / node name → display (null = hidden duplicate, 'blank' = dark glass). */
export const A320_SCREENS: Record<string, ScreenId | null> = {
  CPT_PFD_SCREEN: 'pfd1',
  CPT_ND_SCREEN: 'nd1',
  FO_PFD_SCREEN: 'pfd2',
  FO_ND_SCREEN: 'nd2',
  EWD_SCREEN: 'ewd',
  ECAM_SCREEN: 'sd',
  FMS1_SCREEN: 'cdu1',
  FMS2_SCREEN: 'cdu2',
  ISIS_SCREEN: 'stby',
  FCU_SCREEN: 'fcu',
  CPT_BARO_SCREEN: 'baro1',
  FO_BARO_SCREEN: 'baro2',
  BATT1_SCREEN: 'bat1',
  BATT2_SCREEN: 'bat2',
  CPT_EWD_SCREEN: null,
  FO_EWD_SCREEN: null,
  CPT_EWD_SCREEN_TFR: null,
  FO_EWD_SCREEN_TFR: null,
  CPT_PFD_SCREEN_TFR: null,
  CPT_ND_SCREEN_TFR: null,
  FO_PFD_SCREEN_TFR: null,
  FO_ND_SCREEN_TFR: null,
  EWD_SCREEN_TFR: null,
  ECAM_SCREEN_TFR: null,
  CPT_DCDU_SCREEN: 'blank',
  FO_DCDU_SCREEN: 'blank',
  RADIOS_SCREENS: 'blank',
  RUDDER_TRIM_SCREEN: 'blank',
  CLOCK_CHR_SCREEN: 'blank',
  CLOCK_ET_SCREEN: 'blank',
  CLOCK_UTC_SCREEN: 'blank',
  TCAS_SCREEN: 'blank',
  CPT_EFB_SCREEN: 'blank',
  FO_EFB_SCREEN: 'blank',
};

/**
 * A380 (FlyByWire): screen mesh name → display. DYN_SCREEN is one mesh with a material per small
 * display (standby instruments, clock, battery voltmeter): those go by material name.
 */
export const A380_SCREENS: Record<string, ScreenId | null> = {
  SCREEN_DU_PFDL: 'pfd1',
  SCREEN_DU_PFDR: 'pfd2',
  SCREEN_DU_NDL: 'nd1',
  SCREEN_DU_NDR: 'nd2',
  SCREEN_DU_EWD: 'ewd',
  SCREEN_DU_SD: 'sd',
  SCREEN_DU_MFDL: 'cdu1',
  SCREEN_DU_MFDR: 'cdu2',
  SCREEN_AUTOPILOT: 'fcu',
  SCREEN_ISIS_1: 'stby',
  $BAT: 'bat1',
  SCREEN_ISIS_2: 'blank',
  $RTPI: 'blank',
  $CLOCK: 'blank',
  SCREEN_OIT_LEFT: 'blank',
  SCREEN_OIT_RIGHT: 'blank',
  SCREEN_RMP_1: 'blank',
  SCREEN_RMP_2: 'blank',
  SCREEN_RMP_3: 'blank',
  SCREEN_EFB: 'blank',
  SCREEN_EFB_FO: 'blank',
};

/** Screens that always show the same picture as another one share its canvas and texture. */
const SAME_AS: Record<AircraftId, Partial<Record<ScreenId, ScreenId>>> = {
  cj4: { cdu2: 'cdu1' },
  a320: { pfd2: 'pfd1', cdu2: 'cdu1', baro2: 'baro1' },
  a380: { pfd2: 'pfd1', cdu2: 'cdu1' },
};

const DEFAULT_SIZES: Partial<Record<ScreenId, [number, number]>> = {
  pfd1: [540, 734],
  pfd2: [540, 734],
  mfd1: [540, 734],
  mfd2: [540, 734],
  cdu1: [620, 500],
  cdu2: [620, 500],
  stby: [400, 400],
};

interface Screen {
  aircraft: AircraftId;
  id: ScreenId;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  material: THREE.MeshBasicMaterial;
  wasOn: boolean | null;
}

const screens = new Map<string, Screen>();

function make(aircraft: AircraftId, id: ScreenId, size?: [number, number]): Screen {
  const [w, h] = size ?? DEFAULT_SIZES[id] ?? [512, 512];
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.anisotropy = 8;
  const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
  material.name = `display:${id}`;
  return { aircraft, id, canvas, ctx, texture, material, wasOn: null };
}

/** The display material for a screen (created on first use, at `size` pixels if given). */
export function screenMaterial(id: ScreenId, aircraft: AircraftId = 'cj4', size?: [number, number]): THREE.MeshBasicMaterial {
  id = SAME_AS[aircraft][id] ?? id;
  const key = `${aircraft}:${id}`;
  if (!screens.has(key)) screens.set(key, make(aircraft, id, size));
  return screens.get(key)!.material;
}

export function screenCanvas(id: ScreenId, aircraft: AircraftId = 'cj4'): HTMLCanvasElement | undefined {
  return screens.get(`${aircraft}:${id}`)?.canvas;
}

function powered(id: ScreenId, s: SimState): boolean {
  if (id === 'blank') return false;
  if (isAirbus(s.aircraft)) {
    if (id === 'bat1' || id === 'bat2') return s.ab.bat[id === 'bat1' ? 0 : 1] || power.avionics(s);
    if (id === 'stby') return power.lamps(s);
    return power.avionics(s);
  }
  if (id === 'pfd1' || id === 'mfd1' || id === 'stby') return power.left(s);
  return power.avionics(s);
}

function drawA320(id: ScreenId, g: CanvasRenderingContext2D, W: number, H: number, s: SimState) {
  switch (id) {
    case 'pfd1':
    case 'pfd2':
      return drawAbPfd(g, W, H, s);
    case 'nd1':
    case 'nd2':
      return drawAbNd(g, W, H, s, id === 'nd2');
    case 'ewd':
      return drawEwd(g, W, H, s);
    case 'sd':
      return drawSd(g, W, H, s);
    case 'cdu1':
    case 'cdu2':
      return s.aircraft === 'a380' ? drawMfdFms(g, W, H, s) : drawCdu(g, W, H, s);
    case 'stby':
      return drawIsis(g, W, H, s);
    case 'fcu':
      return s.aircraft === 'a380' ? drawFcuA380(g, W, H, s, baroText(s)) : drawFcu(g, W, H, s);
    case 'baro1':
    case 'baro2':
      return drawLcd(g, W, H, baroText(s));
    case 'bat1':
    case 'bat2':
      return drawLcd(g, W, H, s.ab.bat[id === 'bat1' ? 0 : 1] || power.avionics(s) ? '28.2' : '');
  }
}

let cursor = 0;
let owed = 0;

/**
 * Redraw the displays of the current aircraft from the simulation state, each of them `hz` times a
 * second. They take turns, so the work is spread over the frames instead of coming in bursts.
 */
export function drawDisplays(s: SimState, dt: number, hz: number) {
  const mine = [...screens.values()].filter((scr) => scr.aircraft === s.aircraft);
  if (!mine.length) return;
  owed = Math.min(owed + mine.length * hz * dt, mine.length);
  for (; owed >= 1; owed--) {
    const scr = mine[cursor++ % mine.length];
    const { id, ctx, canvas } = scr;
    const on = powered(id, s);
    if (!on) {
      if (scr.wasOn !== false) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = '#020304';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        scr.texture.needsUpdate = true;
      }
      scr.wasOn = false;
      continue;
    }
    scr.wasOn = true;
    ctx.save();
    if (isAirbus(s.aircraft)) drawA320(id, ctx, canvas.width, canvas.height, s);
    else if (id === 'pfd1' || id === 'pfd2') drawPfd(ctx, canvas.width, canvas.height, s, id === 'pfd2');
    else if (id === 'mfd1') drawMfd(ctx, canvas.width, canvas.height, s);
    else if (id === 'mfd2') drawMfd2(ctx, canvas.width, canvas.height, s);
    else if (id === 'stby') drawStby(ctx, canvas.width, canvas.height, s);
    else drawCdu(ctx, canvas.width, canvas.height, s);
    ctx.restore();
    scr.texture.needsUpdate = true;
  }
}
