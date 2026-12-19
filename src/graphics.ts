/**
 * Graphics settings: one store with four presets (Low / Medium / High / Ultra) and individual overrides.
 * Each part of the renderer reads only its own settings (`useGraphics(s => s.settings.msaa)`); all of
 * them apply at once except the texture set, which reloads the 3D view. With no tier chosen, the tier is
 * picked from the GPU (see `detectTier`); `?graphics=<tier>` in the URL forces one for this visit.
 * Persisted per browser.
 */
import { create } from 'zustand';
import { isMobile } from './mobile';

export type Tier = 'low' | 'medium' | 'high' | 'ultra';
export const TIERS: Tier[] = ['low', 'medium', 'high', 'ultra'];
export type TextureSet = '1k' | '2k' | '4k';
export const TEXTURE_SETS: TextureSet[] = ['1k', '2k', '4k'];

export interface GraphicsSettings {
  /** Fraction of the device pixel ratio the 3D view renders at (before the cap below). */
  renderScale: number;
  /** Highest pixel ratio the 3D view renders at. */
  maxDpr: number;
  /** Multisampling of the post-processing buffer and of the outside world (0 = off). */
  msaa: 0 | 2 | 4 | 8;
  /** Aircraft texture set (changing it reloads the 3D view). */
  textureSet: TextureSet;
  /** Resolution of the cockpit display canvases, relative to their normal size. */
  displayScale: number;
  /** Cube-map size of the reflection environment. */
  envMapSize: 64 | 128 | 256 | 512;
  /** Airports are drawn up to this far (km). */
  drawDistanceKm: number;
  /** Cloud layer: number of slices (0 = no clouds). */
  cloudSlices: number;
  /** Plan phase 7: sun shadows over the cockpit, bloom on lamps and screens, ambient occlusion (N8AO). */
  shadows: boolean;
  bloom: boolean;
  ao: boolean;
}

export const PRESETS: Record<Tier, GraphicsSettings> = {
  low: { renderScale: 0.75, maxDpr: 1, msaa: 0, textureSet: '1k', displayScale: 0.75, envMapSize: 64, drawDistanceKm: 30, cloudSlices: 5, shadows: false, bloom: false, ao: false },
  // Medium is the phone layout's former fixed settings; High the desktop's (with 2k textures).
  medium: { renderScale: 1, maxDpr: 1.75, msaa: 2, textureSet: '1k', displayScale: 1, envMapSize: 128, drawDistanceKm: 70, cloudSlices: 10, shadows: false, bloom: false, ao: false },
  high: { renderScale: 1, maxDpr: 2, msaa: 4, textureSet: '2k', displayScale: 1, envMapSize: 128, drawDistanceKm: 70, cloudSlices: 10, shadows: false, bloom: false, ao: false },
  ultra: { renderScale: 1, maxDpr: 3, msaa: 8, textureSet: '4k', displayScale: 1.5, envMapSize: 256, drawDistanceKm: 120, cloudSlices: 14, shadows: true, bloom: true, ao: true },
};

/** What the GPU can do, as far as the tier choice goes. */
export interface GpuInfo {
  renderer: string;
  maxTextureSize: number;
  /** A compressed texture format Basis can transcode to (otherwise textures are 4 bytes a pixel). */
  compressed: boolean;
  mobile: boolean;
  /** navigator.deviceMemory (GB), where the browser tells. */
  memoryGB?: number;
}

export function gpuInfo(): GpuInfo {
  const mobile = isMobile();
  const memoryGB = (navigator as { deviceMemory?: number }).deviceMemory;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return { renderer: 'none', maxTextureSize: 0, compressed: false, mobile, memoryGB };
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    const compressed = ['EXT_texture_compression_bptc', 'WEBGL_compressed_texture_s3tc', 'WEBGL_compressed_texture_astc', 'WEBGL_compressed_texture_etc']
      .some((e) => gl.getExtension(e));
    const info = { renderer, maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, compressed, mobile, memoryGB };
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return info;
  } catch {
    return { renderer: 'none', maxTextureSize: 0, compressed: false, mobile, memoryGB };
  }
}

/**
 * The default tier. Never Ultra (that is a choice). Software renderers, GPUs without a compressed texture
 * format and phones with little memory get Low; phones and integrated graphics Medium; other GPUs High.
 */
export function detectTier(g: GpuInfo): Tier {
  if (/swiftshader|llvmpipe|software|basic render/i.test(g.renderer) || !g.compressed || g.maxTextureSize < 4096) return 'low';
  if (g.mobile) return g.memoryGB !== undefined && g.memoryGB < 4 ? 'low' : 'medium';
  if (/intel|mali|adreno|powervr|apple gpu/i.test(g.renderer) && !/arc/i.test(g.renderer)) return 'medium';
  return 'high';
}

const KEY = 'cockpit-trainer-graphics-v1';
interface Saved {
  tier: Tier | null;
  overrides: Partial<GraphicsSettings>;
}

function load(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null;
    const tier = raw?.tier && TIERS.includes(raw.tier) ? raw.tier : null;
    const overrides: Partial<GraphicsSettings> = {};
    for (const [k, v] of Object.entries(raw?.overrides ?? {}))
      if (k in PRESETS.high && typeof v === typeof PRESETS.high[k as keyof GraphicsSettings]) (overrides as Record<string, unknown>)[k] = v;
    return { tier, overrides };
  } catch {
    return { tier: null, overrides: {} };
  }
}

interface GraphicsState extends Saved {
  /** The tier detected from the GPU (used while `tier` is null). */
  autoTier: Tier;
  gpu: GpuInfo;
  /** The settings in effect: the tier's preset with the overrides on top. */
  settings: GraphicsSettings;
  setTier: (tier: Tier | null) => void;
  /** Override one setting (`undefined` goes back to the preset's value). */
  set: <K extends keyof GraphicsSettings>(key: K, value: GraphicsSettings[K] | undefined) => void;
  resetOverrides: () => void;
}

const forced = (() => {
  try {
    const t = new URLSearchParams(window.location.search).get('graphics') as Tier | null;
    return t && TIERS.includes(t) ? t : null;
  } catch {
    return null;
  }
})();

/** `?textures=1k|2k|4k` forces the texture set for this visit (for comparisons). */
const forcedTextures = (() => {
  try {
    const t = new URLSearchParams(window.location.search).get('textures') as TextureSet | null;
    return t && TEXTURE_SETS.includes(t) ? { textureSet: t } : {};
  } catch {
    return {};
  }
})();

const effective = (tier: Tier | null, autoTier: Tier, overrides: Partial<GraphicsSettings>): GraphicsSettings =>
  ({ ...(forced ? PRESETS[forced] : { ...PRESETS[tier ?? autoTier], ...overrides }), ...forcedTextures });

export const useGraphics = create<GraphicsState>((set, get) => {
  const saved = load();
  const gpu = gpuInfo();
  const autoTier = detectTier(gpu);
  const save = () => {
    try {
      const { tier, overrides } = get();
      localStorage.setItem(KEY, JSON.stringify({ tier, overrides }));
    } catch {
      /* storage may be unavailable */
    }
  };
  const update = (tier: Tier | null, overrides: Partial<GraphicsSettings>) => {
    set({ tier, overrides, settings: effective(tier, get().autoTier, overrides) });
    save();
  };
  return {
    ...saved,
    autoTier,
    gpu,
    settings: effective(saved.tier, autoTier, saved.overrides),
    setTier: (tier) => update(tier, {}),
    set: (key, value) => {
      const overrides = { ...get().overrides };
      if (value === undefined || value === PRESETS[get().tier ?? get().autoTier][key]) delete overrides[key];
      else overrides[key] = value;
      update(get().tier, overrides);
    },
    resetOverrides: () => update(get().tier, {}),
  };
});

/** The tier in effect (the forced, chosen or detected one). */
export const tierOf = (s: GraphicsState): Tier => forced ?? s.tier ?? s.autoTier;

/**
 * After a lost WebGL context: turn down what takes the most graphics memory (multisampling, pixel ratio,
 * ambient occlusion, display canvas size, then the texture set), one notch per loss.
 */
export function lightenGraphics() {
  const g = useGraphics.getState();
  const s = g.settings;
  if (s.msaa > 4 || s.maxDpr > 2 || s.ao || s.displayScale > 1) {
    if (s.msaa > 4) g.set('msaa', 4);
    if (s.maxDpr > 2) g.set('maxDpr', 2);
    if (s.ao) g.set('ao', false);
    if (s.displayScale > 1) g.set('displayScale', 1);
  } else if (s.msaa > 0) g.set('msaa', 0);
  else if (s.textureSet !== '1k') g.set('textureSet', s.textureSet === '4k' ? '2k' : '1k');
}
