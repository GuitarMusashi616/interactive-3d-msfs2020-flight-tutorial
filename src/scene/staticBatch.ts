import * as THREE from 'three';

/**
 * The cockpit models are thousands of small meshes, and drawing them one by one is what limits the
 * frame rate. Everything that never moves is drawn as a few merged meshes instead (one per material
 * and area). The original meshes stay in the scene graph on PICK_LAYER, which no camera draws: ray
 * casts, bounding boxes and the target outline keep using them, so every part keeps its name.
 */
export const PICK_LAYER = 1;
/** Merged meshes cover at most this many metres, so parts behind the camera are still culled. */
const CELL = 1.5;

type Mesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

/** Nodes moved by the given clips (looked up the way the animation mixer does). */
export function animatedNodes(root: THREE.Object3D, clips: Iterable<THREE.AnimationClip>): Set<THREE.Object3D> {
  const out = new Set<THREE.Object3D>();
  for (const clip of clips)
    for (const track of clip.tracks) {
      const { nodeName } = THREE.PropertyBinding.parseTrackName(track.name);
      const node = THREE.PropertyBinding.findNode(root, nodeName) as THREE.Object3D | undefined;
      if (node) out.add(node);
    }
  return out;
}

const canMerge = (m: Mesh) =>
  !Array.isArray(m.material) &&
  m.material.visible &&
  !(m as unknown as THREE.SkinnedMesh).isSkinnedMesh &&
  !m.geometry.morphAttributes.position &&
  !m.userData.hitbox &&
  !!m.geometry.index &&
  !!m.geometry.attributes.normal &&
  // Transparent parts are sorted by distance, so they stay separate. Decals lie on opaque surfaces.
  (!m.material.transparent || !!(m.material.userData?.hints as { decal?: boolean } | undefined)?.decal);

function merge(meshes: Mesh[], toRoot: THREE.Matrix4): Mesh {
  const material = meshes[0].material;
  const ranges = meshes.map((m) => {
    const index = m.geometry.index!;
    let lo = Infinity, hi = -1;
    for (let i = 0; i < index.count; i++) {
      const v = index.getX(i);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return { m, index, lo, n: hi - lo + 1 };
  });
  const verts = ranges.reduce((a, r) => a + r.n, 0);
  const position = new Float32Array(verts * 3);
  // Directions fit in 16 bits; 4 components keep them aligned.
  const normal = new Int16Array(verts * 4);
  const tangent = material.normalMap && meshes.every((m) => m.geometry.attributes.tangent) ? new Int16Array(verts * 4) : null;
  const uv = meshes.every((m) => m.geometry.attributes.uv) ? new Float32Array(verts * 2) : null;
  const indices = new Uint32Array(ranges.reduce((a, r) => a + r.index.count, 0));

  const v = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const normalMatrix = new THREE.Matrix3();
  let base = 0;
  let at = 0;
  for (const { m, index, lo, n } of ranges) {
    const g = m.geometry.attributes;
    matrix.multiplyMatrices(toRoot, m.matrixWorld);
    normalMatrix.getNormalMatrix(matrix);
    const mirrored = matrix.determinant() < 0;
    for (let i = 0; i < n; i++) {
      const o = base + i;
      v.fromBufferAttribute(g.position, lo + i).applyMatrix4(matrix).toArray(position, o * 3);
      v.fromBufferAttribute(g.normal, lo + i).applyNormalMatrix(normalMatrix);
      normal[o * 4] = v.x * 32767;
      normal[o * 4 + 1] = v.y * 32767;
      normal[o * 4 + 2] = v.z * 32767;
      if (tangent) {
        v.fromBufferAttribute(g.tangent, lo + i).transformDirection(matrix);
        tangent[o * 4] = v.x * 32767;
        tangent[o * 4 + 1] = v.y * 32767;
        tangent[o * 4 + 2] = v.z * 32767;
        tangent[o * 4 + 3] = (g.tangent.getW(lo + i) < 0 ? -1 : 1) * (mirrored ? -1 : 1) * 32767;
      }
      if (uv) {
        uv[o * 2] = g.uv.getX(lo + i);
        uv[o * 2 + 1] = g.uv.getY(lo + i);
      }
    }
    for (let i = 0; i < index.count; i += 3) {
      const shift = base - lo;
      indices[at++] = index.getX(i) + shift;
      indices[at++] = index.getX(i + (mirrored ? 2 : 1)) + shift;
      indices[at++] = index.getX(i + (mirrored ? 1 : 2)) + shift;
    }
    base += n;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
  if (tangent) geometry.setAttribute('tangent', new THREE.BufferAttribute(tangent, 4, true));
  if (uv) geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  const out = new THREE.Mesh(geometry, material) as Mesh;
  out.name = '__batch';
  out.raycast = () => {};
  // Decals go on before the lit legends and the glass that may cover them.
  if (material.transparent) out.renderOrder = -1;
  return out;
}

/**
 * Merge the meshes of `root` that are not inside a `moving` node. Also stops three.js recomputing the
 * matrices of the whole model several times a frame: call `touch(root)` after anything in it moved.
 * Safe to call again on the same (cached) model.
 */
export function batchStatic(root: THREE.Object3D, moving: Set<THREE.Object3D>) {
  if (root.userData.batched) return;
  root.userData.batched = true;
  root.updateWorldMatrix(true, true, true);
  const groups = new Map<string, Mesh[]>();
  const center = new THREE.Vector3();
  const visit = (o: THREE.Object3D) => {
    if (!o.visible || moving.has(o)) return;
    const m = o as Mesh;
    if (m.isMesh && canMerge(m)) {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      m.geometry.boundingBox!.getCenter(center).applyMatrix4(m.matrixWorld).divideScalar(CELL).round();
      const key = `${m.material.uuid}|${center.toArray().join()}`;
      const list = groups.get(key);
      if (list) list.push(m);
      else groups.set(key, [m]);
    }
    for (const c of o.children) visit(c);
  };
  visit(root);

  const toRoot = root.matrixWorld.clone().invert();
  for (const meshes of groups.values()) {
    if (meshes.length < 2) continue;
    root.add(merge(meshes, toRoot));
    for (const m of meshes) m.layers.set(PICK_LAYER);
  }

  let dirty = true;
  root.userData.touch = () => (dirty = true);
  // `force` is ignored: the scene passes it on every frame, though nothing above the model ever moves.
  root.updateMatrixWorld = function () {
    if (!dirty) return;
    dirty = false;
    THREE.Object3D.prototype.updateMatrixWorld.call(this, true);
  };
}

/** Something inside a batched model moved, or was added to it. */
export const touch = (root: THREE.Object3D | null) => (root?.userData.touch as (() => void) | undefined)?.();

const normalized = new WeakSet<THREE.AnimationClip>();

/**
 * Some models key their clips from frame 1 (t = 1/24 s: the A380 switches) or from a negative time (the
 * A380 sidesticks: -4.17..4.17 s, neutral at 0), which three.js cannot play. Moves a clip to start at 0, so
 * a fraction of it spans its first to last key and detents land on their keys. Call before creating an
 * action for it (actions keep the key times they were made with). Safe to call twice.
 */
export function normalizeClip(clip: THREE.AnimationClip): THREE.AnimationClip {
  if (normalized.has(clip)) return clip;
  normalized.add(clip);
  const t0 = Math.min(...clip.tracks.map((t) => t.times[0] ?? 0));
  if (Number.isFinite(t0) && Math.abs(t0) > 1e-6) {
    // New arrays: the tracks of one glTF sampler input share theirs.
    for (const t of clip.tracks) t.times = t.times.map((x) => x - t0);
    clip.resetDuration();
  }
  return clip;
}

/** Shows a (normalized) clip at a fraction (0..1) of its travel. */
export function setClipFraction(a: THREE.AnimationAction, f: number) {
  a.time = Math.min(Math.max(f, 0), 0.9999) * a.getClip().duration;
}
