interface Model {
  buffers?: { uri?: string }[];
  scenes?: { nodes?: number[] }[];
  nodes?: { mesh?: number }[];
  meshes?: { primitives: { material?: number }[] }[];
  materials?: { name?: string }[];
}

// The HUES pack bundles its exterior decals with a second, two-million-vertex
// passenger interior. Filter the roots before GLTFLoader requests meshopt
// decoding and KTX2 textures. Hiding meshes after loading is too late.
export function exteriorDecals({ json }: { json: Model }) {
  return {
    name: 'TrainerExteriorDecals',
    beforeRoot() {
      if (json.buffers?.some(b => b.uri === 'hues-a380.bin')) {
        for (const scene of json.scenes ?? []) {
          const decals = scene.nodes?.filter(index => {
            const mesh = json.nodes?.[index]?.mesh;
            return mesh !== undefined && json.meshes?.[mesh]?.primitives.some(p =>
              p.material !== undefined && json.materials?.[p.material]?.name === 'HUES_A380_DECAL');
          });
          // Leave an unfamiliar revision alone if its material names changed.
          if (decals?.length) scene.nodes = decals;
        }
      }
      return null;
    },
  };
}

/** Only substitute base images. Decal models already reference their own texture pool. */
export function paintedPath(path: string, livery?: { textures: Record<string, string> }): string {
  const match = /^(tex-\w+)\/(.+)\.ktx2$/i.exec(path);
  if (!match || !livery) return path;
  const pooled = livery.textures[match[2].toLowerCase()];
  return pooled ? `liveries/${match[1]}/${pooled}.ktx2` : path;
}
