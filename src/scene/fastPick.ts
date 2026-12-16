import * as THREE from 'three';
import { acceleratedRaycast, MeshBVH, type MeshBVHOptions } from 'three-mesh-bvh';

/**
 * Every mouse move casts a ray through the cockpit's 1–2 million triangles. A bounding volume tree
 * per mesh makes that cheap. The trees are built in the idle time after loading; until a mesh has
 * one, it is ray cast the slow way. Returns a function that stops building.
 */
export function buildPickTrees(root: THREE.Object3D): () => void {
  const todo: THREE.BufferGeometry[] = [];
  const seen = new Set<THREE.BufferGeometry>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.name.startsWith('__')) return;
    m.raycast = acceleratedRaycast;
    if (seen.has(m.geometry) || m.geometry.boundsTree || !m.geometry.index) return;
    seen.add(m.geometry);
    todo.push(m.geometry);
  });
  // The meshes that cost the most first.
  todo.sort((a, b) => a.index!.count - b.index!.count);

  let timer: ReturnType<typeof setTimeout>;
  const work = () => {
    const end = performance.now() + 6;
    while (todo.length && performance.now() < end) {
      const g = todo.pop()!;
      // `indirect` leaves the index buffer as it is: it is already on the graphics card.
      g.boundsTree = new MeshBVH(g, { indirect: true } as MeshBVHOptions);
    }
    if (todo.length) timer = setTimeout(work, 16);
  };
  timer = setTimeout(work, 300);
  return () => clearTimeout(timer);
}
