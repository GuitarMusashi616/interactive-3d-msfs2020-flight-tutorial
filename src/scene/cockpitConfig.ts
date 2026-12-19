/**
 * What the cockpit code needs to know about an aircraft's cockpit model (each aircraft's own is in
 * src/aircraft/<id>/cockpit.ts): which meshes are screens, button lamps, levers and
 * how each animation clip follows the simulator (as a 0..1 fraction of the clip).
 */
import * as THREE from 'three';
import type { SimState } from '../sim/sim';

/** Big controls that stand in front of others: what they cover can be clicked through them. */
const COVERING = new Set(['yoke', 'yoke_hider_l', 'yoke_hider_r', 'sidestick']);
export const isCoveringControl = (id: string) => COVERING.has(id);

export interface CockpitConfig {
  /** Nodes that are never shown (stray parts, duplicated screens…). */
  hidden: (name: string, parentName: string) => boolean;
  /** Nodes shown / hidden or otherwise changed while running (besides the animated ones). */
  dynamicNodes?: string[];
  /**
   * The nodes hidden with the pilot's / copilot's yoke (default HANDLING_Yoke_Hider_1 / _2, which hold
   * the whole yoke in the Asobo / Working Title models).
   */
  yokes?: [string, string];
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
  updateParts?: (root: THREE.Object3D, s: SimState) => void;
  /**
   * Made-up animation clips for parts the model moves only from its own code (no clip in the glTF), e.g.
   * the A310's toggles and selectors. They are driven through `anims` like the model's own clips.
   */
  extraClips?: (root: THREE.Object3D) => THREE.AnimationClip[];
  /**
   * Clips that move slowly (a door swinging): their travel in fractions a second, eased at both ends.
   * Other clips glide quickly to their goal.
   */
  slow?: Record<string, number>;
}

/** A part that turns about one axis: its angles (degrees, from the modelled pose) at even steps of the clip. */
export interface Turn {
  /** The clip name used in `anims` (the node's name if left out). */
  clip?: string;
  node: string;
  /** Axis in the node's parent frame (the cockpit model's frame for root-level nodes). */
  axis: [number, number, number];
  angles: number[];
}

const turnClips = new WeakMap<THREE.Object3D, THREE.AnimationClip[]>();

/** Clips for `turns`, made once per model (the modelled pose is the reference). */
export function rotationClips(root: THREE.Object3D, turns: Turn[]): THREE.AnimationClip[] {
  const cached = turnClips.get(root);
  if (cached) return cached;
  const out: THREE.AnimationClip[] = [];
  for (const t of turns) {
    const node = root.getObjectByName(t.node);
    if (!node) continue;
    const rest = ((node.userData.restQuaternion as THREE.Quaternion | undefined) ??= node.quaternion.clone());
    const axis = new THREE.Vector3(...t.axis).normalize();
    const times = t.angles.map((_, i) => (t.angles.length > 1 ? i / (t.angles.length - 1) : 0));
    const values = t.angles.flatMap((deg) =>
      new THREE.Quaternion().setFromAxisAngle(axis, THREE.MathUtils.degToRad(deg)).multiply(rest).toArray(),
    );
    out.push(new THREE.AnimationClip(t.clip ?? t.node, 1, [new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, times, values)]));
  }
  turnClips.set(root, out);
  return out;
}

/** The node hidden with yoke `n` (1 = pilot, 2 = copilot). */
export const yokeNode = (cfg: CockpitConfig, n: 1 | 2) => cfg.yokes?.[n - 1] ?? `HANDLING_Yoke_Hider_${n}`;

/** Value for a lever between two detents. */
export const between = (at: readonly number[], v: number) => {
  const i = Math.min(Math.floor(v), at.length - 2);
  return at[i] + (at[i + 1] - at[i]) * (v - i);
};
export const knob = (v: number, step: number, detents = 36) => ((((v / step) % detents) + detents) % detents) / detents;

/**
 * The iniBuilds screens are cut-outs of shared texture atlases ($Main_Displays is a 3×3 grid of
 * displays). Each screen mesh gets its own copy of the geometry with the UVs stretched over the
 * whole 0..1 range, so one canvas per display maps onto it. The atlases are square, so the UV
 * region's aspect is the screen's aspect.
 */
export function remapUvs(mesh: THREE.Mesh, physicalAspect = false): [number, number] {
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

export function usedVertices(geo: THREE.BufferGeometry): number[] {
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
export function uvFrame(geo: THREE.BufferGeometry): { o: THREE.Vector3; eu: THREE.Vector3; ev: THREE.Vector3 } | null {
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
