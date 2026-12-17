/** Parked aircraft: an airliner and a business jet, lofted from a few cross-sections, with painted liveries. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** A cross-section of the fuselage: metres behind the nose, half width, height of its centre. */
type Station = [back: number, radius: number, y: number];
/** A cross-section of a wing: leading edge (x out, y up, metres behind the nose), chord, thickness, lean (0 flat, 1 upright). */
type Section = [x: number, y: number, back: number, chord: number, thick: number, lean: number];

interface Shape {
  length: number;
  centre: number;
  stations: Station[];
  wing: Section[];
  tail: Section[];
  fin: Section[];
  engine: { x: number; y: number; back: number; r: number; len: number; pylon: 'wing' | 'side' };
  gear: { nose: number; main: number; track: number; wheel: number };
  windows: { from: number; to: number; step: number; h: number; w: number; y: number };
  cockpit: number;
  doors: number[];
}

const AIRLINER: Shape = {
  length: 37.5,
  centre: 3.75,
  stations: [[0, 0.03, -0.6], [0.25, 0.5, -0.57], [0.8, 0.98, -0.46], [1.7, 1.4, -0.3], [2.8, 1.7, -0.15], [4.2, 1.91, -0.04], [5.8, 1.98, 0], [12, 1.98, 0], [23.5, 1.98, 0], [27, 1.86, 0.1], [30, 1.56, 0.36], [33, 1.1, 0.76], [35.5, 0.66, 1.12], [37, 0.34, 1.33], [37.5, 0.1, 1.38]],
  wing: [[1.2, -1.15, 11.6, 7.4, 0.95, 0], [6.4, -0.7, 14.5, 4.3, 0.5, 0], [12, -0.1, 17.4, 2.8, 0.3, 0], [16.6, 0.4, 19.8, 1.6, 0.17, 0], [17.1, 0.6, 20.15, 1.4, 0.13, 0.5], [17.45, 1.3, 20.7, 1.1, 0.1, 0.9], [17.65, 2.6, 21.7, 0.55, 0.06, 1]],
  tail: [[0.4, 1.0, 31.2, 4.0, 0.4, 0], [6.2, 1.55, 34.6, 1.5, 0.15, 0]],
  fin: [[0, 1.6, 28.2, 7.6, 0.1, 1], [0, 2.3, 30.0, 5.9, 0.5, 1], [0, 7.6, 34.3, 2.1, 0.18, 1]],
  engine: { x: 5.75, y: -1.95, back: 11.3, r: 1.22, len: 4.6, pylon: 'wing' },
  gear: { nose: 5.1, main: 17.7, track: 3.8, wheel: 0.58 },
  windows: { from: 6.6, to: 29.2, step: 0.53, h: 0.34, w: 0.23, y: 0.45 },
  cockpit: 1.75,
  doors: [5.3, 30.2],
};

const JET: Shape = {
  length: 16.3,
  centre: 1.75,
  stations: [[0, 0.03, -0.3], [0.2, 0.2, -0.28], [0.9, 0.42, -0.22], [1.9, 0.6, -0.13], [3.1, 0.78, 0], [4.2, 0.85, 0], [9.5, 0.85, 0], [11.5, 0.75, 0.08], [13.5, 0.5, 0.25], [15.2, 0.25, 0.42], [16.3, 0.05, 0.5]],
  wing: [[0.5, -0.62, 6.7, 2.7, 0.36, 0], [2.6, -0.48, 7.3, 1.95, 0.24, 0], [7.5, -0.1, 8.7, 0.95, 0.1, 0]],
  tail: [[0, 3.1, 14.6, 1.45, 0.14, 0], [2.9, 3.15, 15.5, 0.75, 0.07, 0]],
  fin: [[0, 0.4, 11.6, 4.0, 0.06, 1], [0, 0.9, 12.6, 2.9, 0.3, 1], [0, 3.15, 14.5, 1.7, 0.16, 1]],
  engine: { x: 1.5, y: 0.45, back: 9.8, r: 0.46, len: 2.5, pylon: 'side' },
  gear: { nose: 2.4, main: 8.6, track: 1.9, wheel: 0.28 },
  windows: { from: 4.9, to: 9.1, step: 0.85, h: 0.34, w: 0.42, y: 0.25 },
  cockpit: 2.0,
  doors: [4.2],
};

const RING = 28;

function fuselage(p: Shape): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(p.stations.map(([s, r, y]) => new THREE.Vector3(s, r, y)), false, 'centripetal');
  const n = 60;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const c = curve.getPoint(i / n);
    for (let k = 0; k <= RING; k++) {
      const a = (k / RING) * Math.PI * 2; // from the belly, over the left side
      pos.push(Math.sin(a) * c.y, p.centre + c.z - Math.cos(a) * c.y * 1.03, -c.x);
      uv.push(c.x / p.length, k / RING);
      if (i && k) {
        const q = i * (RING + 1) + k;
        idx.push(q, q - 1, q - RING - 2, q, q - RING - 2, q - RING - 1);
      }
    }
  }
  return build(pos, uv, idx);
}

function build(pos: number[], uv: number[], idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Airfoil outline: along the chord, and above / below it as a share of the thickness. */
const FOIL: [number, number][] = [[1, 0], [0.7, 0.28], [0.4, 0.5], [0.15, 0.42], [0.03, 0.2], [0, 0], [0.03, -0.16], [0.15, -0.34], [0.4, -0.4], [0.7, -0.2], [1, 0]];

function surface(p: Shape, sections: Section[], side: 1 | -1): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const m = FOIL.length;
  sections.forEach(([x, y, back, chord, thick, lean], i) => {
    const [nx, ny] = [-lean, 1 - lean];
    const l = Math.hypot(nx, ny);
    FOIL.forEach(([c, t], k) => {
      pos.push(side * (x + (nx / l) * t * thick), p.centre + y + (ny / l) * t * thick, -(back + c * chord));
      if (i && k) {
        const q = i * m + k;
        const quad = [q, q - m - 1, q - 1, q, q - m, q - m - 1];
        idx.push(...(side === 1 ? quad : quad.reverse()));
      }
    });
  });
  // Close the tip.
  const last = (sections.length - 1) * m;
  for (let k = 2; k < m - 1; k++) idx.push(...(side === 1 ? [last, last + k - 1, last + k] : [last, last + k, last + k - 1]));
  return build(pos, pos.flatMap((_, i) => (i % 3 ? [] : [0, 0])), idx);
}

function tint(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
  return g.index ? g.toNonIndexed() : g;
}

/** Everything but the fuselage. `accent` is the colour of the fin. */
function parts(p: Shape, accent: string): THREE.BufferGeometry {
  const out: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: string) => out.push(tint(g, color));
  const tube = (r0: number, r1: number, len: number, x: number, y: number, back: number, color: string, open = false) => {
    const g = new THREE.CylinderGeometry(r0, r1, len, 20, 1, open); // r0 at the front
    g.rotateX(Math.PI / 2);
    g.translate(x, p.centre + y, -(back + len / 2));
    add(g, color);
  };
  const e = p.engine;
  for (const side of [1, -1] as const) {
    const body = p.wing.filter((s) => s[5] === 0);
    add(surface(p, body, side), '#aeb6be');
    if (body.length < p.wing.length) add(surface(p, p.wing.slice(body.length - 1), side), accent);
    add(surface(p, p.tail, side), '#c5ccd2');
    // Engine: polished lip, cowling, dark intake with a spinner, hot section.
    const x = side * e.x;
    const cowl = new THREE.LatheGeometry(
      ([[0.8, 0.02], [0.86, 0], [0.95, 0.04], [1, 0.16], [1.02, 0.35], [0.97, 0.6], [0.8, 0.8], [0.76, 0.8]] as const).map(([r, z]) => new THREE.Vector2(r * e.r, z * e.len)),
      24,
    );
    cowl.rotateX(-Math.PI / 2);
    cowl.translate(x, p.centre + e.y, -e.back);
    add(cowl, '#e7eaed');
    const lip = new THREE.TorusGeometry(e.r * 0.88, e.r * 0.07, 8, 24);
    lip.translate(x, p.centre + e.y, -e.back - 0.03);
    add(lip, '#f6f8fa');
    tube(e.r * 0.82, e.r * 0.74, e.len * 0.2, x, e.y, e.back + 0.02, '#4a5057', true);
    const fan = new THREE.CircleGeometry(e.r * 0.82, 24);
    fan.translate(x, p.centre + e.y, -(e.back + e.len * 0.12));
    add(fan, '#23272c');
    const spin = new THREE.ConeGeometry(e.r * 0.26, e.r * 0.5, 14);
    spin.rotateX(Math.PI / 2);
    spin.translate(x, p.centre + e.y, -(e.back + e.len * 0.1));
    add(spin, '#8b9298');
    tube(e.r * 0.72, e.r * 0.42, e.len * 0.22, x, e.y, e.back + e.len * 0.78, '#59606a');
    tube(e.r * 0.26, e.r * 0.05, e.len * 0.16, x, e.y, e.back + e.len * 0.98, '#3d434a');
    if (e.pylon === 'wing') add(new THREE.BoxGeometry(0.34, 0.75, e.len * 0.85).translate(x, p.centre + e.y + e.r + 0.12, -(e.back + e.len * 0.68)), '#dfe3e7');
    else add(new THREE.BoxGeometry(0.8, 0.16, e.len * 0.6).translate(side * (e.x - 0.65), p.centre + e.y, -(e.back + e.len * 0.5)), '#dfe3e7');
    // Main gear.
    const w = p.gear.wheel;
    const gx = side * p.gear.track;
    add(new THREE.CylinderGeometry(w * 0.2, w * 0.2, p.centre - 1 * w - 0.6, 10).translate(gx, (p.centre - 0.6 + w) / 2, -p.gear.main), '#c9ced3');
    for (const o of [-0.75, 0.75]) {
      const tyre = new THREE.CylinderGeometry(w, w, w * 0.75, 18);
      tyre.rotateZ(Math.PI / 2);
      tyre.translate(gx + o * w, w, -p.gear.main);
      add(tyre, '#1b1d20');
    }
  }
  add(surface(p, p.fin, 1), accent);
  const w = p.gear.wheel * 0.7;
  add(new THREE.CylinderGeometry(w * 0.2, w * 0.2, p.centre - 0.8, 10).translate(0, p.centre / 2 - 0.2 + w / 2, -p.gear.nose), '#c9ced3');
  for (const o of [-0.5, 0.5]) {
    const tyre = new THREE.CylinderGeometry(w, w, w * 0.6, 16);
    tyre.rotateZ(Math.PI / 2);
    tyre.translate(o * w * 1.2, w, -p.gear.nose);
    add(tyre, '#1b1d20');
  }
  if (p === AIRLINER) add(new THREE.SphereGeometry(1, 18, 12).scale(1.75, 0.95, 5.4).translate(0, p.centre - 1.35, -15.2), '#d6dade'); // wing-body fairing
  return mergeGeometries(out)!;
}

interface Livery {
  accent: string;
  body: string;
  belly: string;
  name: string;
}

/** The fuselage unrolled: nose on the left; the belly along the top and bottom edges, the roof in the middle. */
function paintBody(p: Shape, l: Livery): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  const [W, H] = p === AIRLINER ? [2048, 512] : [1024, 256];
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const radius = Math.max(...p.stations.map((s) => s[1]));
  const X = W / p.length; // px per metre along
  const Y = H / (2 * Math.PI * radius); // px per metre around
  g.fillStyle = l.body;
  g.fillRect(0, 0, W, H);
  // Each side in metres: x behind the nose, y up from the middle of the side.
  for (const left of [true, false]) {
    g.save();
    if (left) g.transform(X, 0, 0, -Y, 0, H * 0.75);
    else g.transform(X, 0, 0, Y, 0, H * 0.25);
    g.fillStyle = l.belly;
    g.fillRect(0, -radius * 2, p.length, radius * 1.25);
    g.fillStyle = l.accent;
    g.fillRect(0, -radius * 0.75, p.length, radius * 0.1);
    // The colour of the fin runs down the rear fuselage.
    g.beginPath();
    g.moveTo(p.length * 0.73, radius * 1.7);
    g.lineTo(p.length * 0.87, -radius * 0.75);
    g.lineTo(p.length, -radius * 0.75);
    g.lineTo(p.length, radius * 1.7);
    g.fill();
    const q = p.windows;
    for (const d of p.doors) {
      g.strokeStyle = '#8d959d';
      g.lineWidth = 0.05;
      g.strokeRect(d, q.y - 1.15 * (radius / 1.98), 0.85 * Math.sqrt(radius / 1.98), 1.9 * (radius / 1.98));
    }
    for (let s = q.from; s < q.to; s += q.step) {
      g.fillStyle = '#c3cad1';
      g.fillRect(s - 0.04, q.y - 0.04, q.w + 0.08, q.h + 0.08);
      g.fillStyle = '#1d2630';
      g.fillRect(s, q.y, q.w, q.h);
    }
    // Cockpit windows, from the side window to the middle of the windscreen.
    const k = radius / 1.98;
    const pane = (pts: [number, number][]) => {
      g.beginPath();
      pts.forEach(([a, b]) => g.lineTo(p.cockpit + a * k, b * radius));
      g.closePath();
      g.fillStyle = '#10161d';
      g.fill();
    };
    pane([[0.0, 1.52], [0.05, 0.92], [0.95, 0.98], [1.15, 1.5]]);
    pane([[0.12, 0.84], [0.55, 0.42], [1.35, 0.5], [1.05, 0.9]]);
    pane([[0.75, 0.38], [1.45, 0.44], [2.1, 0.5], [1.95, 0.86], [1.18, 0.88], [1.45, 0.5]]);
    g.restore();
    // The name, readable from that side.
    if (l.name) {
      g.save();
      g.translate(p.length * 0.31 * X, H * (left ? 0.75 : 0.25));
      if (!left) g.rotate(Math.PI);
      g.scale(X / Y, 1);
      g.fillStyle = l.accent;
      g.font = `700 ${1.15 * Y}px Arial, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(l.name, 0, -1.45 * Y);
      g.restore();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const LIVERIES: Livery[] = [
  { accent: '#1f4f96', body: '#f3f5f7', belly: '#b9c1c9', name: 'NORTHWAY' },
  { accent: '#b5372a', body: '#f6f4f1', belly: '#c9c4bd', name: 'REDWOOD AIR' },
  { accent: '#1f7a62', body: '#f2f6f5', belly: '#aebcb8', name: 'EVERGREEN' },
  { accent: '#d98312', body: '#f5f5f3', belly: '#c4c4c0', name: 'SOLANA' },
];
const JETS: Livery[] = [
  { accent: '#24303f', body: '#f4f5f6', belly: '#9aa4ae', name: '' },
  { accent: '#7c2436', body: '#f5f2ea', belly: '#b7a98e', name: '' },
];

/** Soft shadow on the ground, in the shape of the aircraft seen from above. */
function shadow(p: Shape): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const size = p.length * 1.2;
  const k = 256 / size;
  // Drawn outside the canvas: only its blurred shadow falls on it.
  g.shadowColor = 'rgba(0,0,0,0.75)';
  g.shadowBlur = 11;
  g.shadowOffsetX = 1000;
  g.translate(128 - 1000, 128 - (p.length / 2) * k);
  g.scale(k, k);
  g.beginPath();
  for (const [s, r] of p.stations) g.lineTo(r, s);
  for (const [s, r] of [...p.stations].reverse()) g.lineTo(-r, s);
  g.fill();
  for (const wing of [p.wing, p.tail])
    for (const side of [1, -1]) {
      g.beginPath();
      for (const [x, , b] of wing) g.lineTo(side * x, b);
      for (const [x, , b, chord] of [...wing].reverse()) g.lineTo(side * x, b + chord);
      g.fill();
    }
  const m = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -130 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2).rotateY(Math.PI), m);
  mesh.position.z = -p.length / 2;
  return mesh;
}

const made = new Map<string, THREE.Group>();

/** A parked aircraft with its nose at the origin, pointing to +z, wheels on the ground. Shared: add it to one place. */
export function parkedPlane(kind: 'airliner' | 'jet', livery: number): THREE.Group {
  const list = kind === 'airliner' ? LIVERIES : JETS;
  const i = livery % list.length;
  const key = `${kind}${i}`;
  let proto = made.get(key);
  if (!proto) {
    const p = kind === 'airliner' ? AIRLINER : JET;
    proto = new THREE.Group();
    const map = paintBody(p, list[i]);
    proto.add(
      shadow(p),
      new THREE.Mesh(fuselage(p), new THREE.MeshPhongMaterial({ map, specular: '#555b62', shininess: 45 })),
      new THREE.Mesh(parts(p, list[i].accent), new THREE.MeshPhongMaterial({ vertexColors: true, specular: '#444a50', shininess: 40, side: THREE.DoubleSide })),
    );
    made.set(key, proto);
  }
  return proto.clone();
}
