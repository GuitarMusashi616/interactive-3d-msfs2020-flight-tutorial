import * as THREE from 'three';
import { DATA } from '../data/schema';
import { PROFILES } from '../aircraft';
import { getSimState } from '../sim/sim';

/**
 * Index of the loaded cockpit model: glTF node name → Object3D, and control id → objects.
 * Filled once by <Cockpit> after the model loads; read by the camera rig, highlight and label.
 */
export const registry = {
  root: null as THREE.Object3D | null,
  nodeNames: new Set<string>(),
  /**
   * three.js drops the characters it reserves for animation paths from node names ("Door_low.003" is
   * "Door_low003" in the scene): the glTF name of each such node.
   */
  sanitized: new Map<string, string>(),
  byName: new Map<string, THREE.Object3D>(),
  byControl: new Map<string, THREE.Object3D[]>(),
  eye: new THREE.Vector3(0.341, 1.391, 3.64),
  pitchDeg: -2.8,
  /** meta.json generatedAt: appended to asset URLs so a re-run of setup-assets is served fresh. */
  version: '',
  /** Current animation fraction per driven clip (for debugging / checks, e.g. flaps at 0.5 = 15°). */
  anims: new Map<string, number>(),
  /** Bounds of the exterior model (gear down), once it has loaded: frames the outside view. */
  exteriorBox: null as THREE.Box3 | null,
  exteriorRoot: null as THREE.Object3D | null,
  /** This close-up is taken without the pilot's / copilot's yoke: it would hide the target. */
  yokeInWay: [false, false] as [boolean, boolean],
  /** The camera is outside the aircraft this frame (for the sound mix). */
  outside: false,
  /** The camera is in the passenger cabin, aft of the cockpit door (the PA is heard as a passenger). */
  inCabin: false,
  /** The cabin model, while it is shown. */
  cabinRoot: null as THREE.Object3D | null,
};

/** Controls whose union is the pilot's CDU / MCDU unit (screen corner keys + bottom row). */
export function cduFrame(): string[] {
  return PROFILES[getSimState().aircraft].cduFrame;
}

/** The CDU is a screen on the main panel, seen from the pilot's eye (profile `cduOnPanel`). */
export function cduOnPanel(): boolean {
  return !!PROFILES[getSimState().aircraft].cduOnPanel;
}

const _camPos = new THREE.Vector3();
/** The camera is outside the aircraft (✈ Outside view): no cockpit callouts / target outlines. */
export function cameraOutside(camera: THREE.Camera): boolean {
  return !!registry.exteriorBox && !registry.exteriorBox.containsPoint(camera.getWorldPosition(_camPos));
}

export function indexModel(root: THREE.Object3D, gltfNodeNames: string[]): string[] {
  registry.root = root;
  registry.nodeNames = new Set(gltfNodeNames);
  registry.sanitized.clear();
  for (const n of gltfNodeNames) {
    const clean = THREE.PropertyBinding.sanitizeNodeName(n);
    if (clean !== n && !registry.nodeNames.has(clean)) registry.sanitized.set(clean, n);
  }
  registry.byName.clear();
  registry.byControl.clear();
  const guideFirst = PROFILES[getSimState().aircraft].guideFirstCduNode;
  root.traverse((o) => {
    const name = gltfName(o);
    if (name && !registry.byName.has(name)) registry.byName.set(name, o);
  });
  const missing: string[] = [];
  for (const [id, c] of Object.entries(DATA.controls)) {
    const objs = c.nodes.map((n) => registry.byName.get(n)).filter((o): o is THREE.Object3D => !!o);
    c.nodes.filter((n) => !registry.byName.has(n)).forEach((n) => missing.push(`${id}: ${n}`));
    // Picking still uses every node in DATA. Only the guide should ignore the duplicate keypad.
    registry.byControl.set(id, guideFirst && id.startsWith('cdu.') ? objs.slice(0, 1) : objs);
  }
  return missing;
}

/** The glTF node name of a scene object (undefined: not a node of the model, e.g. a mesh primitive). */
export function gltfName(o: THREE.Object3D): string | undefined {
  if (!o.name) return undefined;
  if (registry.nodeNames.has(o.name)) return o.name;
  return registry.sanitized.get(o.name);
}

/** Nearest ancestor (or self) that is a real glTF node, plus the chain of named nodes up to the root. */
export function resolveNode(obj: THREE.Object3D): { nodeName: string; path: string[] } {
  const path: string[] = [];
  let o: THREE.Object3D | null = obj;
  let nodeName = '';
  while (o && o !== registry.root) {
    const name = gltfName(o);
    if (name) {
      if (!nodeName) nodeName = name;
      path.push(name);
    }
    o = o.parent;
  }
  return { nodeName: nodeName || obj.name || '(unnamed)', path };
}

/**
 * A mesh that is drawn (or batched): click-only parts the static batcher hid from the renderer
 * (`userData.pickOnly`, e.g. the A310's root-level switches) count as visible, hidden ones do not.
 */
const outlinable = (m: THREE.Object3D) => (m as THREE.Mesh).isMesh && (m.visible || !!m.userData.pickOnly) && !m.userData.hitbox;

/** World-space bounding box of a control's visible meshes. */
export function controlBox(controlId: string): THREE.Box3 | null {
  const objs = registry.byControl.get(controlId);
  if (!objs?.length) return null;
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  for (const obj of objs) {
    obj.updateWorldMatrix(true, true);
    obj.traverse((m) => {
      if (outlinable(m)) {
        const mesh = m as THREE.Mesh;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        tmp.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
        box.union(tmp);
      }
    });
  }
  return box.isEmpty() ? null : box;
}

export function meshesOf(controlIds: string[]): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  for (const id of controlIds)
    for (const obj of registry.byControl.get(id) ?? [])
      obj.traverse((m) => {
        if (outlinable(m)) out.push(m as THREE.Mesh);
      });
  return out;
}

export function pilotForward(): THREE.Vector3 {
  const p = THREE.MathUtils.degToRad(registry.pitchDeg);
  return new THREE.Vector3(0, Math.sin(p), Math.cos(p)); // +Z is forward in the model coordinate frame
}
