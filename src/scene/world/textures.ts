/** Ground textures, painted at start-up (nothing is downloaded). All of them tile. */
import * as THREE from 'three';

/** Small seeded random generator: the same landscape on every visit. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const N = 512;

/** Tiling gradient noise, `oct` octaves from `freq` cells per tile, scaled to 0…1. */
function fbm(seed: number, freq: number, oct: number, ridged = false): Float32Array {
  const out = new Float32Array(N * N);
  const rand = rng(seed);
  let amp = 1;
  for (let o = 0; o < oct; o++, freq *= 2, amp *= 0.5) {
    const gx = new Float32Array(freq * freq);
    const gy = new Float32Array(freq * freq);
    for (let i = 0; i < gx.length; i++) {
      const a = rand() * Math.PI * 2;
      gx[i] = Math.cos(a);
      gy[i] = Math.sin(a);
    }
    for (let y = 0; y < N; y++) {
      const fy = (y / N) * freq;
      const y0 = Math.floor(fy);
      const v = fy - y0;
      const sv = v * v * v * (v * (v * 6 - 15) + 10);
      const r0 = y0 * freq;
      const r1 = ((y0 + 1) % freq) * freq;
      for (let x = 0; x < N; x++) {
        const fx = (x / N) * freq;
        const x0 = Math.floor(fx);
        const u = fx - x0;
        const su = u * u * u * (u * (u * 6 - 15) + 10);
        const x1 = (x0 + 1) % freq;
        const a = gx[r0 + x0] * u + gy[r0 + x0] * v;
        const b = gx[r0 + x1] * (u - 1) + gy[r0 + x1] * v;
        const c = gx[r1 + x0] * u + gy[r1 + x0] * (v - 1);
        const d = gx[r1 + x1] * (u - 1) + gy[r1 + x1] * (v - 1);
        const n = a + (b - a) * su + (c + (d - c) * su - a - (b - a) * su) * sv;
        out[y * N + x] += amp * (ridged ? 1 - Math.abs(n) * 2.4 : n);
      }
    }
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of out) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo);
  return out;
}

/** R and G: large shapes, B: mountain ridges, A: fine grain. Half floats, so slopes have no steps. */
export function noiseTexture(): THREE.DataTexture {
  const ch = [fbm(11, 4, 6), fbm(23, 4, 5), fbm(37, 4, 6, true), fbm(53, 32, 4)];
  const data = new Uint16Array(N * N * 4);
  for (let i = 0; i < N * N; i++) for (let c = 0; c < 4; c++) data[i * 4 + c] = THREE.DataUtils.toHalfFloat(ch[c][i]);
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function canvas(size: number) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return { c, g: c.getContext('2d')! };
}

function tiling(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const hsl = (h: number, s: number, l: number) => `hsl(${h} ${s}% ${l}%)`;

/** Farmland, 2 km a side: parcels with furrows, hedges, lanes, farms and small woods. */
export function fieldsTexture(): THREE.CanvasTexture {
  const S = 1024;
  const { c, g } = canvas(S);
  const r = rng(5);
  const parcel = (x: number, y: number, w: number, h: number) => {
    const big = Math.max(w, h);
    if (big > 230 || (big > 110 && r() < 0.62)) {
      const t = 0.35 + r() * 0.3;
      if (w > h) {
        parcel(x, y, w * t, h);
        parcel(x + w * t, y, w * (1 - t), h);
      } else {
        parcel(x, y, w, h * t);
        parcel(x, y + h * t, w, h * (1 - t));
      }
      return;
    }
    const k = r();
    const wood = k < 0.1;
    const [hue, sat, lig] = wood ? [105, 30, 27] : k < 0.5 ? [84 + r() * 18, 26 + r() * 10, 40 + r() * 9] : k < 0.74 ? [58 + r() * 12, 28 + r() * 10, 51 + r() * 8] : k < 0.88 ? [44, 30 + r() * 8, 56 + r() * 8] : [30, 20 + r() * 6, 42 + r() * 6];
    g.fillStyle = hsl(hue, sat, lig);
    g.fillRect(x, y, w + 1, h + 1);
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    if (wood) {
      for (let i = 0; i < (w * h) / 14; i++) {
        g.fillStyle = hsl(100 + r() * 25, 30, 18 + r() * 16);
        g.beginPath();
        g.arc(x + r() * w, y + r() * h, 1.5 + r() * 3, 0, 7);
        g.fill();
      }
    } else {
      // Furrows along the longer side.
      g.globalAlpha = 0.1 + r() * 0.1;
      g.fillStyle = r() < 0.5 ? '#fff' : '#000';
      const step = 4 + Math.floor(r() * 5);
      for (let i = 0; i < Math.min(w, h); i += step) w > h ? g.fillRect(x, y + i, w, 1) : g.fillRect(x + i, y, 1, h);
      g.globalAlpha = 1;
    }
    g.restore();
    // Hedge, with gaps.
    for (let i = 0; i < w + h; i += 4) {
      if (r() < 0.35) continue;
      g.fillStyle = hsl(100, 28, 20 + r() * 10);
      const q = 2 + r() * 2.5;
      i < w ? g.fillRect(x + i, y - 1, q + 1, q) : g.fillRect(x - 1, y + i - w, q, q + 1);
    }
  };
  parcel(0, 0, S, S);
  g.strokeStyle = '#a9a594';
  g.lineWidth = 3.5;
  g.strokeRect(0, 0, S, S); // lanes on the tile edges join up
  g.beginPath();
  g.moveTo(0, 410);
  g.bezierCurveTo(300, 360, 620, 520, S, 410);
  g.moveTo(560, 0);
  g.bezierCurveTo(500, 330, 640, 700, 560, S);
  g.stroke();
  for (let i = 0; i < 16; i++) {
    const [x, y] = [r() * S, r() * S];
    for (let k = 0; k < 4; k++) {
      g.fillStyle = ['#b9ada0', '#a5584a', '#8d8f92', '#dcd9d2'][Math.floor(r() * 4)];
      g.fillRect(x + r() * 16, y + r() * 16, 5 + r() * 6, 4 + r() * 4);
    }
  }
  return tiling(c);
}

/** Tree tops from above, 256 m a side. */
export function forestTexture(): THREE.CanvasTexture {
  const S = 512;
  const { c, g } = canvas(S);
  const r = rng(7);
  g.fillStyle = hsl(105, 30, 17);
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 5200; i++) {
    const x = r() * S;
    const y = r() * S;
    const q = 3 + r() * 7;
    const l = 20 + r() * 17 + (i / 5200) * 5;
    const h = 92 + r() * 30;
    for (const dx of [-S, 0, S])
      for (const dy of [-S, 0, S]) {
        if (x + dx < -12 || x + dx > S + 12 || y + dy < -12 || y + dy > S + 12) continue;
        g.fillStyle = hsl(h, 28, l * 0.62);
        g.beginPath();
        g.arc(x + dx + 1.5, y + dy + 1.5, q, 0, 7);
        g.fill();
        g.fillStyle = hsl(h, 32, l);
        g.beginPath();
        g.arc(x + dx, y + dy, q * 0.85, 0, 7);
        g.fill();
      }
  }
  return tiling(c);
}

/** Streets, houses, gardens and blocks, 1 km a side. */
export function townTexture(): THREE.CanvasTexture {
  const S = 1024;
  const { c, g } = canvas(S);
  const r = rng(9);
  g.fillStyle = hsl(95, 20, 41);
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 5000; i++) {
    g.fillStyle = hsl(95 + r() * 20, 26, 24 + r() * 18);
    g.beginPath();
    g.arc(r() * S, r() * S, 2 + r() * 4, 0, 7);
    g.fill();
  }
  const bx = S / 8;
  const by = S / 12;
  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 12; j++) {
      const x = i * bx;
      const y = j * by;
      const works = r() < 0.12;
      if (works) {
        g.fillStyle = hsl(40, 5, 58);
        g.fillRect(x + 5, y + 5, bx - 10, by - 10);
        g.fillStyle = hsl(210, 6, 66 + r() * 16);
        g.fillRect(x + 14, y + 14, bx * 0.6, by * 0.55);
        continue;
      }
      if (r() < 0.06) continue; // a park
      for (let k = 0; k < 9; k++)
        for (const row of [0, 1]) {
          const hx = x + 10 + k * 12.4 + r() * 3;
          const hy = row ? y + by - 22 + r() * 3 : y + 10 + r() * 3;
          const [w, h] = [7 + r() * 3, 8 + r() * 4];
          g.fillStyle = 'rgba(0,0,0,.35)';
          g.fillRect(hx + 2, hy + 2, w, h);
          g.fillStyle = [hsl(12, 26, 46), hsl(20, 12, 42), hsl(210, 7, 48), hsl(35, 14, 62), hsl(0, 0, 70)][Math.floor(r() * 5)];
          g.fillRect(hx, hy, w, h);
        }
    }
  g.fillStyle = hsl(220, 3, 50);
  for (let i = 0; i <= 8; i++) g.fillRect(i * bx - 3, 0, i % 4 ? 5 : 9, S);
  for (let j = 0; j <= 12; j++) g.fillRect(0, j * by - 3, S, j % 6 ? 5 : 9);
  return tiling(c);
}

/** The designators of both runway ends, side by side. */
export function designatorTexture(a: string, b: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 512, 512);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  [a, b].forEach((id, i) => {
    const put = (s: string, y: number) => {
      g.save();
      g.translate(128 + i * 256, y);
      g.scale(1, 1.25);
      g.font = 'bold 200px Arial, Helvetica, sans-serif';
      g.fillText(s, 0, 8, 230);
      g.restore();
    };
    // Seen on the approach: the number, with the letter nearer to you.
    put(id.slice(0, 2), id[2] ? 128 : 256);
    if (id[2]) put(id[2], 390);
  });
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 8;
  return t;
}
