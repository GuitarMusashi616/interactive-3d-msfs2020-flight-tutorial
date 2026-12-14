/**
 * Canvas-texture displays mapped onto the real screen meshes of the cockpit model.
 * The screen quads' UVs run (0,0) = top-left, so a canvas maps directly with flipY = false.
 */
import * as THREE from 'three';
import { power, type SimState } from '../sim/sim';
import { drawCdu, drawMfd, drawMfd2, drawPfd, drawStby } from './draw';

export type ScreenId = 'pfd1' | 'pfd2' | 'mfd1' | 'mfd2' | 'cdu1' | 'cdu2' | 'stby';

/** glTF material name → display. */
export const SCREEN_IDS: Record<string, ScreenId> = {
  PFD_Screen_L: 'pfd1',
  PFD_Screen_R: 'pfd2',
  MFD_Screen_L: 'mfd1',
  MFD_Screen_R: 'mfd2',
  FMS_Screen_L: 'cdu1',
  FMS_Screen_R: 'cdu2',
  AttitudeBackup_Screen: 'stby',
};

const SIZES: Record<ScreenId, [number, number]> = {
  pfd1: [540, 734],
  pfd2: [540, 734],
  mfd1: [540, 734],
  mfd2: [540, 734],
  cdu1: [620, 500],
  cdu2: [620, 500],
  stby: [400, 400],
};

interface Screen {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  material: THREE.MeshBasicMaterial;
  wasOn: boolean | null;
}

const screens = new Map<ScreenId, Screen>();

function make(id: ScreenId): Screen {
  const [w, h] = SIZES[id];
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
  material.name = `display:${id}`;
  return { canvas, ctx, texture, material, wasOn: null };
}

export function screenMaterial(id: ScreenId): THREE.MeshBasicMaterial {
  if (!screens.has(id)) screens.set(id, make(id));
  return screens.get(id)!.material;
}

export function screenCanvas(id: ScreenId): HTMLCanvasElement | undefined {
  return screens.get(id)?.canvas;
}

function powered(id: ScreenId, s: SimState): boolean {
  if (id === 'pfd1' || id === 'mfd1' || id === 'stby') return power.left(s);
  return power.avionics(s);
}

/** Redraw every display from the simulation state. */
export function drawDisplays(s: SimState) {
  for (const [id, scr] of screens) {
    const on = powered(id, s);
    const { ctx, canvas } = scr;
    if (!on) {
      if (scr.wasOn !== false) {
        ctx.fillStyle = '#020304';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        scr.texture.needsUpdate = true;
      }
      scr.wasOn = false;
      continue;
    }
    scr.wasOn = true;
    ctx.save();
    if (id === 'pfd1' || id === 'pfd2') drawPfd(ctx, canvas.width, canvas.height, s, id === 'pfd2');
    else if (id === 'mfd1') drawMfd(ctx, canvas.width, canvas.height, s);
    else if (id === 'mfd2') drawMfd2(ctx, canvas.width, canvas.height, s);
    else if (id === 'stby') drawStby(ctx, canvas.width, canvas.height, s);
    else drawCdu(ctx, canvas.width, canvas.height, s);
    ctx.restore();
    scr.texture.needsUpdate = true;
  }
}
