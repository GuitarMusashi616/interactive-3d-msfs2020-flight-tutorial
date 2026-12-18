import * as THREE from 'three';
import type { AircraftId } from '../config';

/**
 * Phones kill a tab that uses too much graphics memory, and the full A320 cockpit textures need
 * almost 2 GB once decoded. On touch devices the images are scaled down as they are decoded, a few
 * at a time: colour and lit legends stay sharper than normal / roughness maps, which nobody can
 * tell apart on a small screen.
 */
const LIMITS: Record<AircraftId, { color: number; data: number }> = {
  cj4: { color: 1024, data: 512 },
  a320: { color: 512, data: 256 },
  a380: { color: 512, data: 256 },
};
const PARALLEL = 4;
const OPTIONS: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };

async function decode(url: string, limit: number): Promise<ImageBitmap | HTMLCanvasElement> {
  const res = await fetch(url);
  if (!res.ok) throw Error(`${res.status} ${url}`);
  const full = await createImageBitmap(await res.blob(), OPTIONS);
  const scale = limit / Math.max(full.width, full.height);
  if (scale >= 1) return full;
  const w = Math.max(1, Math.round(full.width * scale));
  const h = Math.max(1, Math.round(full.height * scale));
  try {
    const small = await createImageBitmap(full, { ...OPTIONS, resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
    if (small.width === w) {
      full.close();
      return small;
    }
    small.close(); // the browser ignored the resize options
  } catch {
    /* no resize support */
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.drawImage(full, 0, 0, w, h);
  full.close();
  return c;
}

/** `extendLoader` argument of drei's useGLTF. */
export function compactTextures(aircraft: AircraftId) {
  const manager = THREE.DefaultLoadingManager;
  const queue: (() => Promise<void>)[] = [];
  let running = 0;
  const pump = () => {
    while (running < PARALLEL && queue.length) {
      running++;
      void queue.shift()!().finally(() => {
        running--;
        pump();
      });
    }
  };
  const textureLoader = {
    isImageBitmapLoader: true,
    load(url: string, onLoad: (img: unknown) => void, _progress: unknown, onError: (e: unknown) => void) {
      const limit = /_(norm|comp)\b/i.test(url) ? LIMITS[aircraft].data : LIMITS[aircraft].color;
      manager.itemStart(url);
      queue.push(async () => {
        try {
          onLoad(await decode(manager.resolveURL(url), limit));
        } catch (e) {
          manager.itemError(url);
          onError(e);
        } finally {
          manager.itemEnd(url);
        }
      });
      pump();
    },
  };
  return (loader: { register: (cb: never) => unknown }) => {
    loader.register(((parser: { textureLoader: unknown }) => {
      parser.textureLoader = textureLoader;
      return { name: 'compact-textures' };
    }) as never);
  };
}
