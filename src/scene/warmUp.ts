import * as THREE from 'three';

/**
 * three.js compiles a material's shader and uploads its textures the first time something using it comes
 * into view, which made the first visit to each part of the cockpit hitch (100–230 ms frames when skipping
 * through lessons). This does that work for the whole scene up front: shaders in the background where the
 * browser compiles them in parallel, then the textures, a few per frame.
 *
 * `scene` may also be one model that is not drawn yet (the passenger cabin behind the closed door), lit by the
 * `target` scene it will be drawn in. Its geometry is then also sent to the GPU ahead of time, a slice per
 * frame (three.js does that at the first draw too: a third of a second for the A380's cabin).
 */
export function warmUp(gl: THREE.WebGLRenderer, scene: THREE.Object3D, camera: THREE.Camera, target?: THREE.Scene): () => void {
  let cancelled = false;
  const textures = new Set<THREE.Texture>();
  scene.traverse((o) => {
    const mats = (o as THREE.Mesh).material;
    if (!mats) return;
    for (const m of Array.isArray(mats) ? mats : [mats])
      for (const v of Object.values(m))
        if ((v as THREE.Texture | null)?.isTexture && !(v as THREE.CanvasTexture).isCanvasTexture) textures.add(v as THREE.Texture);
  });
  const queue = [...textures];
  let afterTextures = () => {};
  const uploadSome = () => {
    if (cancelled) return;
    const end = performance.now() + 4;
    while (queue.length && performance.now() < end) gl.initTexture(queue.pop()!);
    if (queue.length) requestAnimationFrame(uploadSome);
    else afterTextures();
  };
  if (target) afterTextures = () => requestAnimationFrame(() => primeGeometry(gl, scene, camera, target, () => cancelled));
  gl.compileAsync(scene, camera, target ?? null)
    .catch(() => {})
    .then(() => requestAnimationFrame(uploadSome));
  return () => void (cancelled = true);
}

/** Vertices sent to the GPU a frame while priming. */
const PRIME_VERTICES = 250_000;

/**
 * Draws the hidden `part` into a 1×1 target, a slice of its meshes each frame, so their buffers are on the
 * GPU before it is first shown. The rest of the scene is drawn with it (its lights decide the shaders).
 */
function primeGeometry(gl: THREE.WebGLRenderer, part: THREE.Object3D, camera: THREE.Camera, target: THREE.Scene, cancelled: () => boolean) {
  const meshes: THREE.Mesh[] = [];
  // traverseVisible stops at a hidden root, and the part is hidden until it is shown.
  const wasShown = part.visible;
  part.visible = true;
  part.traverseVisible((o) => {
    if ((o as THREE.Mesh).isMesh && o.layers.test(camera.layers)) meshes.push(o as THREE.Mesh);
  });
  part.visible = wasShown;
  const rt = new THREE.WebGLRenderTarget(1, 1);
  let next = 0;
  const step = () => {
    if (cancelled() || next >= meshes.length) return void rt.dispose();
    const slice = new Set<THREE.Mesh>();
    for (let n = 0; next < meshes.length && n < PRIME_VERTICES; next++) {
      slice.add(meshes[next]);
      n += meshes[next].geometry.attributes.position?.count ?? 0;
    }
    const saved = meshes.map((m) => [m.visible, m.frustumCulled] as const);
    for (const m of meshes) {
      m.visible = slice.has(m);
      m.frustumCulled = false;
    }
    const shown = part.visible;
    const prev = gl.getRenderTarget();
    part.visible = true;
    gl.setRenderTarget(rt);
    gl.render(target, camera);
    gl.setRenderTarget(prev);
    part.visible = shown;
    meshes.forEach((m, i) => ([m.visible, m.frustumCulled] = saved[i]));
    requestAnimationFrame(step);
  };
  step();
}
