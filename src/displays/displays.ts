/**
 * Canvas-texture displays mapped onto the real screen meshes of the cockpit model.
 * The screen UVs run (0,0) = top-left, so a canvas maps directly with flipY = false. (The A320's
 * screens share texture atlases: their UVs are remapped to a full 0..1 quad when the model loads.)
 */
import * as THREE from 'three';
import type { AircraftId } from '../config';
import { useSim, type SimState } from '../sim/sim';
import { definitionOf } from '../aircraft/definitions';
import type { ScreenId } from './types';
import { useGraphics } from '../graphics';
import { screenBrightness } from '../systems/cabin';

export type { ScreenId } from './types';

const DEFAULT_SIZES: Partial<Record<ScreenId, [number, number]>> = {
  mcpIas: [192, 64], mcpHdg: [192, 64], mcpAlt: [192, 64], mcpVs: [192, 64],
  pfd1: [540, 734],
  pfd2: [540, 734],
  mfd1: [540, 734],
  mfd2: [540, 734],
  cdu1: [620, 500],
  cdu2: [620, 500],
  stby: [400, 400],
  stby2: [400, 400],
};

interface Screen {
  aircraft: AircraftId;
  id: ScreenId;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** Size the drawing code works in; the canvas is this times `scale` (graphics setting). */
  size: [number, number];
  scale: number;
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
  /** It was out of view at the last `drawDisplays`: when it comes back it is redrawn and uploaded at once. */
  away: boolean;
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

/** A canvas (and its texture) of `size` × `scale` pixels for a screen. */
function surface(size: [number, number], scale: number) {
  const [w, h] = size.map((v) => Math.max(1, Math.round(v * scale)));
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
  return { canvas, ctx, texture };
}

function make(aircraft: AircraftId, id: ScreenId, size?: [number, number]): Screen {
  const base = size ?? DEFAULT_SIZES[id] ?? [512, 512];
  const scale = useGraphics.getState().settings.displayScale;
  const { canvas, ctx, texture } = surface(base, scale);
  const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
  material.name = `display:${id}`;
  const calls: unknown[] = [];
  const scr: Screen = { aircraft, id, canvas, ctx, size: base, scale, g: noting(ctx, calls), calls, drawn: null, texture, material, wasOn: null, seen: -Infinity, away: true, due: 0, stamp: null };
  // Called only when a mesh with this material passed frustum culling and is being drawn.
  material.onBeforeRender = () => void (scr.seen = frame);
  return scr;
}

/** The display resolution setting changed: new canvases and textures at the new size, drawn at once. */
function rescale(scale: number) {
  for (const scr of screens.values()) {
    if (scr.scale === scale) continue;
    const old = scr.texture;
    const { canvas, ctx, texture } = surface(scr.size, scale);
    Object.assign(scr, { canvas, ctx, texture, scale, g: noting(ctx, scr.calls), drawn: null, wasOn: null, stamp: null, due: 0 });
    scr.material.map = texture;
    scr.material.needsUpdate = true;
    old.dispose();
  }
}
useGraphics.subscribe((s, prev) => {
  if (s.settings.displayScale !== prev.settings.displayScale) rescale(s.settings.displayScale);
});

/** The display material for a screen (created on first use, at `size` pixels if given). */
export function screenMaterial(id: ScreenId, aircraft: AircraftId = 'cj4', size?: [number, number]): THREE.MeshBasicMaterial {
  id = definitionOf(aircraft).displays.sameAs[id] ?? id;
  const key = `${aircraft}:${id}`;
  if (!screens.has(key)) screens.set(key, make(aircraft, id, size));
  return screens.get(key)!.material;
}

export function screenCanvas(id: ScreenId, aircraft: AircraftId = 'cj4'): HTMLCanvasElement | undefined {
  return screens.get(`${aircraft}:${id}`)?.canvas;
}

/** Redraws a second per screen (the sim steps at 10 Hz; slow-changing screens need fewer). */
const SCREEN_HZ: Partial<Record<ScreenId, number>> = {
  mcpIas: 8, mcpHdg: 8, mcpAlt: 8, mcpVs: 8,
  pfd1: 12, pfd2: 12, nd1: 10, nd2: 10, mfd1: 8, mfd2: 8, stby: 10, stby2: 6,
  ewd: 5, sd: 4, cdu1: 8, cdu2: 8, fcu: 6, baro1: 4, baro2: 4, bat1: 2, bat2: 2,
  eng: 6, trp: 3, fuel: 2, irs: 2, radios: 5, loadsheet: 1,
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
  for (const c of screens.values()) {
    const away = frame - c.seen > UNSEEN_FRAMES;
    // Back in view (the camera returned to the seat): whatever happened meanwhile, draw it now and
    // upload it, rather than trust the picture left in the texture.
    if (c.away && !away) Object.assign(c, { stamp: null, due: 0, drawn: null, wasOn: null });
    c.away = away;
  }
  // Brightness knobs: the screen's material is tinted down (never quite black while powered).
  for (const c of screens.values()) {
    if (c.aircraft !== s.aircraft) continue;
    const v = 0.06 + 0.94 * screenBrightness(s, c.id);
    if (c.material.color.r !== v) c.material.color.setScalar(v);
  }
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
  const set = definitionOf(s.aircraft).displays;
  if (!set.powered(id, s)) {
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
  if (scr.scale !== 1) g.scale(scr.scale, scr.scale);
  set.draw(id, g, scr.size[0], scr.size[1], s);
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
