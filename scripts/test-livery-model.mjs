import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { GLTFLoader } from 'three-stdlib';

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error' });
try {
  const { exteriorDecals } = await server.ssrLoadModule('/src/scene/liveryModel.ts');
  const loader = new GLTFLoader();
  loader.register(exteriorDecals);
  // A shared loader must only strip the bundled interior of the known overlay.
  async function roots(uri, material) {
    const model = {
      asset: { version: '2.0' },
      buffers: [{ uri, byteLength: 4 }],
      scenes: [{ nodes: [0, 1] }],
      nodes: [{ mesh: 0, name: 'Interior' }, { mesh: 1, name: 'Paint' }],
      meshes: [0, 1].map(i => ({ primitives: [{ material: i, attributes: {} }] })),
      materials: [{ name: 'WALLS' }, { name: material }],
    };
    const { scene } = await loader.parseAsync(JSON.stringify(model), '');
    return scene.children.map(child => child.name);
  }
  assert.deepEqual(await roots('hues-a380.bin', 'HUES_A380_DECAL'), ['Paint']);
  assert.deepEqual(await roots('another.bin', 'HUES_A380_DECAL'), ['Interior', 'Paint']);
  assert.deepEqual(await roots('hues-a380.bin', 'Different'), ['Interior', 'Paint']);
} finally {
  await server.close();
}
