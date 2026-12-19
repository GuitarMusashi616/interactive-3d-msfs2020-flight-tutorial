import * as THREE from 'three';

/**
 * three.js compiles a material's shader and uploads its textures the first time something using it comes
 * into view, which made the first visit to each part of the cockpit hitch (100–230 ms frames when skipping
 * through lessons). This does that work for the whole scene up front: shaders in the background where the
 * browser compiles them in parallel, then the textures, a few per frame.
 */
export function warmUp(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): () => void {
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
  const uploadSome = () => {
    if (cancelled) return;
    const end = performance.now() + 4;
    while (queue.length && performance.now() < end) gl.initTexture(queue.pop()!);
    if (queue.length) requestAnimationFrame(uploadSome);
  };
  gl.compileAsync(scene, camera)
    .catch(() => {})
    .then(() => requestAnimationFrame(uploadSome));
  return () => void (cancelled = true);
}
