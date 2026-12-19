/**
 * Canvas-texture displays mapped onto the real screen meshes of the cockpit model.
 * The screen UVs run (0,0) = top-left, so a canvas maps directly with flipY = false. (The A320's
 * screens share texture atlases: their UVs are remapped to a full 0..1 quad when the model loads.)
 */
import * as THREE from 'three';
import { isAirbus, type AircraftId } from '../config';
import { power, useSim, type SimState } from '../sim/sim';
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
  /** `ctx` for the drawing code: also notes every call in `calls`. */
  g: CanvasRenderingContext2D;
  calls: unknown[];
  /** The calls that drew the picture now in the texture (null: something else is in it). */
  drawn: unknown[] | null;
  texture: THREE.CanvasTexture;
  material: THREE.MeshBasicMaterial;
  wasOn: boolean | null;
  /** The frame (see `frame`) in which the screen was last drawn by the 3D view. */
  seen: number;
  /** Time (see `now`) of its next redraw. */
  due: number;
  /** The simulation state it was last redrawn from. */
  stamp: object | null;
}

const screens = new Map<string, Screen>();

/**
 * The context, passing every call and setting on to it and noting them in `calls`. The same calls
 * draw the same picture (the drawing code uses no images, gradients or paths kept between redraws),
 * so an unchanged list means the texture need not be uploaded again.
 */
function noting(ctx: CanvasRenderingContext2D, calls: unknown[]): CanvasRenderingContext2D {
  const wrapped = new Map<PropertyKey, (...a: unknown[]) => unknown>();
  return new Proxy(ctx, {
    get(target, key) {
      const v = Reflect.get(target, key, target) as unknown;
      if (typeof v !== 'function') return v;
      let w = wrapped.get(key);
      if (!w) {
        const fn = v as (...a: unknown[]) => unknown;
        w = (...a) => {
          calls.push(key, a.length, ...a);
          return fn.apply(target, a);
        };
        wrapped.set(key, w);
      }
      return w;
    },
    set(target, key, value) {
      calls.push(key, -1, value);
      return Reflect.set(target, key, value, target);
    },
  });
}

/** Counts `drawDisplays` calls (one per frame). */
let frame = 0;
/** Screens not in view for this many frames are not redrawn (the camera looks elsewhere). */
const UNSEEN_FRAMES = 20;

function make(aircraft: AircraftId, id: ScreenId, size?: [number, number]): Screen {
  const [w, h] = size ?? DEFAULT_SIZES[id] ?? [512, 512];
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  // A canvas in main memory: copying it into the texture is then a plain upload. A GPU canvas
  // (the default) has to be handed over to WebGL at every update, which stalls the GPU: with the
  // A380's eight large screens the frame rate fell to ~10 fps once the displays were on.
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.anisotropy = 8;
  // The pictures are opaque: taken as stored (premultiplied), the upload skips a per-pixel conversion.
  texture.premultiplyAlpha = true;
  const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
  material.name = `display:${id}`;
  const calls: unknown[] = [];
  const scr: Screen = { aircraft, id, canvas, ctx, g: noting(ctx, calls), calls, drawn: null, texture, material, wasOn: null, seen: -Infinity, due: 0, stamp: null };
  // Called only when a mesh with this material passed frustum culling and is being drawn.
  material.onBeforeRender = () => void (scr.seen = frame);
  return scr;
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

/** Redraws a second per screen (the sim steps at 10 Hz; slow-changing screens need fewer). */
const SCREEN_HZ: Partial<Record<ScreenId, number>> = {
  pfd1: 12, pfd2: 12, nd1: 10, nd2: 10, mfd1: 8, mfd2: 8, stby: 10,
  ewd: 5, sd: 4, cdu1: 8, cdu2: 8, fcu: 6, baro1: 4, baro2: 4, bat1: 2, bat2: 2,
};
/** At most this many redraws in one frame, however late the screens are: a slow frame brings no more work. */
const MAX_PER_FRAME = 2;

let now = 0;
let lastUserRev = -1;

/**
 * Redraw the displays of the current aircraft from the simulation state, each at its own rate (SCREEN_HZ),
 * the most overdue first and at most MAX_PER_FRAME a frame. A screen is not redrawn while it is out of
 * view or while the simulation has not changed since its last redraw; after a pilot action (a click, a
 * CDU key) every screen is due at once, so the result shows without waiting for the screen's turn.
 */
export function drawDisplays(s: SimState, dt: number) {
  frame++;
  now += dt;
  // The store's state object changes with every tick and action: the same object, the same pictures.
  const stamp: object = useSim.getState();
  const acted = s.userRev !== lastUserRev;
  lastUserRev = s.userRev;
  if (acted) for (const c of screens.values()) c.due = 0;
  for (let n = 0; n < MAX_PER_FRAME; n++) {
    let scr: Screen | null = null;
    for (const c of screens.values()) {
      if (c.aircraft !== s.aircraft || c.stamp === stamp || c.due > now || frame - c.seen > UNSEEN_FRAMES) continue;
      if (!scr || c.due < scr.due) scr = c;
    }
    if (!scr) break;
    scr.stamp = stamp;
    scr.due = now + 1 / (SCREEN_HZ[scr.id] ?? 6);
    redraw(scr, s);
  }
}

function redraw(scr: Screen, s: SimState) {
  const { id, ctx, canvas } = scr;
  if (!powered(id, s)) {
    if (scr.wasOn !== false) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#020304';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      scr.texture.needsUpdate = true;
      scr.drawn = null;
    }
    scr.wasOn = false;
    return;
  }
  scr.wasOn = true;
  const { g, calls } = scr;
  calls.length = 0;
  g.save();
  if (isAirbus(s.aircraft)) drawA320(id, g, canvas.width, canvas.height, s);
  else if (id === 'pfd1' || id === 'pfd2') drawPfd(g, canvas.width, canvas.height, s, id === 'pfd2');
  else if (id === 'mfd1') drawMfd(g, canvas.width, canvas.height, s);
  else if (id === 'mfd2') drawMfd2(g, canvas.width, canvas.height, s);
  else if (id === 'stby') drawStby(g, canvas.width, canvas.height, s);
  else drawCdu(g, canvas.width, canvas.height, s);
  g.restore();
  // The same picture as the one already in the texture: no upload (the uploads are the costly part).
  if (scr.drawn && sameCalls(scr.drawn, calls)) return;
  scr.drawn = calls.slice();
  scr.texture.needsUpdate = true;
}

function sameCalls(a: unknown[], b: unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x === y) continue;
    // setLineDash takes a new array each time.
    if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length || x.some((v, j) => v !== y[j])) return false;
  }
  return true;
}
