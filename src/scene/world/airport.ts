/** The two airports of the flight (and simple ones nearby), on the layout of sim/taxi.ts. */
import * as THREE from 'three';
import type { Airport, Runway } from '../../sim/navdb';
import { APRON, connectors, RWY_WIDTH, rounded, runwayM, STAND_X, standPoint, TWY_WIDTH, TWY_X, type P } from '../../sim/taxi';
import { designatorTexture, rng } from './textures';
import { FOG, type Landscape } from './terrain';

const VERT = /* glsl */ `
  varying vec2 vM; varying float vDist;
  void main() { vM = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vDist = length(mv.xyz); gl_Position = projectionMatrix * mv; }`;
const PAINT = /* glsl */ `
  float band(float v, float a, float b) { float f = fwidth(v) * 0.7 + 1e-4; return smoothstep(a - f, a + f, v) * (1.0 - smoothstep(b - f, b + f, v)); }
`;

/** Pavement lies flat on the ground: drawn over it in order, without fighting for depth. */
function flat(order: number, m: THREE.Material): THREE.Material {
  m.depthWrite = false;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  m.polygonOffsetUnits = -60 - order * 10;
  m.side = THREE.DoubleSide;
  return m;
}

/** A rectangle on the ground; its uv are metres (x to the left of the runway, z along it). */
function rect(x0: number, x1: number, z0: number, z1: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([x0, z0, x1, z0, x1, z1, x0, z1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

/** A painted line along a path. */
export function ribbon(pts: P[], width: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let run = 0;
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const [nx, nz] = [((b.z - a.z) / l) * (width / 2), (-(b.x - a.x) / l) * (width / 2)];
    if (i) run += Math.hypot(p.x - a.x, p.z - a.z);
    pos.push(p.x + nx, 0, p.z + nz, p.x - nx, 0, p.z - nz);
    uv.push(0, run, 1, run);
    if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

const opposite = (id: string) => {
  const n = ((Number(id.slice(0, 2)) + 17) % 36) + 1;
  const side = id[2] === 'L' ? 'R' : id[2] === 'R' ? 'L' : id[2] ?? '';
  return String(n).padStart(2, '0') + side;
};

const pick = (u: Record<string, THREE.IUniform>) => ({ uNoise: u.uNoise, uHorizon: u.uHorizon, uFog: u.uFog });

function runwayMaterial(rw: Runway, len: number, land: Landscape) {
  return flat(
    3,
    new THREE.ShaderMaterial({
      uniforms: { ...pick(land.uniforms), uId: { value: designatorTexture(rw.id, opposite(rw.id)) }, uLen: { value: len } },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise, uId; uniform float uLen; varying vec2 vM; varying float vDist;
        ${FOG}
        ${PAINT}
        // Markings of one runway end: x to the right, z from its threshold, as seen on landing.
        float end(vec2 p, float which) {
          float ax = abs(p.x);
          float m = band(p.y, 6.0, 51.0) * band(ax, 1.8, 20.4) * band(mod(ax - 1.8, 3.6), 0.0, 1.9);
          vec2 t = vec2(p.x / 13.0 + 0.5, (p.y - 60.0) / 26.0);
          if (t.x > 0.0 && t.x < 1.0 && t.y > 0.0 && t.y < 1.0) m = max(m, texture2D(uId, vec2((t.x + which) * 0.5, t.y)).r);
          m = max(m, band(p.y, 300.0, 350.0) * band(ax, 5.5, 13.0));
          float z = 0.0;
          z = max(z, band(p.y, 150.0, 172.0) * band(mod(ax - 6.0, 3.3), 0.0, 1.8) * band(ax, 6.0, 15.0));
          z = max(z, band(p.y, 450.0, 472.0) * band(mod(ax - 6.0, 3.3), 0.0, 1.8) * band(ax, 6.0, 11.6));
          z = max(z, band(p.y, 600.0, 622.0) * band(ax, 6.0, 7.8));
          return max(m, z);
        }
        void main() {
          vec2 p = vM;
          float g = texture2D(uNoise, p / 24.0).a, b = texture2D(uNoise, p / 300.0).r;
          vec3 c = vec3(0.075, 0.077, 0.082) * (0.65 + 0.7 * mix(0.5, g, exp(-vDist / 120.0))) * (0.8 + 0.4 * b);
          // Slabs and tyre marks.
          c *= 1.0 - 0.18 * max(band(mod(p.y, 15.0), 0.0, 0.12), band(mod(p.x + 22.5, 7.5), 0.0, 0.10)) * exp(-vDist / 150.0);
          float e = min(p.y, uLen - p.y);
          c *= 1.0 - 0.55 * smoothstep(120.0, 330.0, e) * (1.0 - smoothstep(500.0, 950.0, e)) * exp(-pow((abs(p.x) - 3.2) / 2.6, 2.0)) * (0.5 + b);
          float m = max(end(vec2(-p.x, p.y), 0.0), end(vec2(p.x, uLen - p.y), 1.0));
          m = max(m, band(p.y, 96.0, uLen - 96.0) * band(mod(p.y, 50.0), 0.0, 30.0) * band(p.x, -0.45, 0.45));
          m = max(m, band(abs(p.x), 20.9, 21.8));
          c = mix(c, vec3(0.80), m * (0.78 + 0.25 * g));
          gl_FragColor = vec4(haze(c, vDist), 1.0);
        }`,
    }),
  );
}

function pavement(order: number, color: string, slab: number, land: Landscape) {
  return flat(
    order,
    new THREE.ShaderMaterial({
      uniforms: { ...pick(land.uniforms), uColor: { value: new THREE.Color(color) } },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise; uniform vec3 uColor; varying vec2 vM; varying float vDist;
        ${FOG}
        ${PAINT}
        void main() {
          float g = texture2D(uNoise, vM / 24.0).a, b = texture2D(uNoise, vM / 220.0).r;
          vec3 c = uColor * (0.7 + 0.6 * mix(0.5, g, exp(-vDist / 120.0))) * (0.82 + 0.36 * b);
          float j = max(band(mod(vM.x, ${slab.toFixed(1)}), 0.0, 0.10), band(mod(vM.y, ${slab.toFixed(1)}), 0.0, 0.10));
          gl_FragColor = vec4(haze(c * (1.0 - 0.35 * j * exp(-vDist / 130.0)), vDist), 1.0);
        }`,
    }),
  );
}

function paint(order: number, color: THREE.ColorRepresentation) {
  return flat(order, new THREE.MeshBasicMaterial({ color }));
}

/** Lights stay a few pixels wide however far away they are. */
function lights(points: [number, number, number][], color: string, size = 3) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
  const m = new THREE.PointsMaterial({ color: new THREE.Color(color).multiplyScalar(1.8), size, sizeAttenuation: false, depthWrite: false, transparent: true, opacity: 0.9 });
  const p = new THREE.Points(g, m);
  p.renderOrder = 20;
  return p;
}

export interface AirportModel {
  group: THREE.Group;
  ap: Airport;
  rw: Runway;
  len: number;
  /** Seen from `height` metres above and `ahead` metres before the touchdown point. */
  papi: (ahead: number, height: number) => void;
  /** Which lights can be seen from this distance. */
  dim: (distance: number) => void;
  /** The green line to follow on the ground (null hides it). */
  guide: (route: P[] | null) => void;
}

export function buildAirport(ap: Airport, rw: Runway, land: Landscape, simple: boolean, dry: (p: P) => boolean): AirportModel {
  const len = runwayM(rw);
  const group = new THREE.Group();
  const local = new THREE.Group(); // runway frame
  local.rotation.y = -THREE.MathUtils.degToRad(rw.hdg);
  group.add(local);
  const add = (g: THREE.BufferGeometry, m: THREE.Material, order: number) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = order;
    local.add(mesh);
    return mesh;
  };
  const taxiway = pavement(1, '#5c5f63', 23, land);
  const exits = connectors(len);
  const tw = TWY_WIDTH / 2;
  // Shoulders, then the taxiways with widened junctions.
  add(rect(-RWY_WIDTH / 2 - 7, RWY_WIDTH / 2 + 7, -60, len + 60), taxiway, 1);
  add(rect(TWY_X - tw, TWY_X + tw, 14 - tw, len - 14 + tw), taxiway, 1);
  for (const z of exits) {
    add(rect(TWY_X, 0, z - tw, z + tw), taxiway, 1);
    // Filled corners, so that a wide turn stays on the pavement.
    for (const [x, sx] of [[TWY_X + tw, 1], [-RWY_WIDTH / 2, -1]] as const)
      for (const sz of [1, -1]) {
        if (z + sz * 40 < -5 || z + sz * 40 > len + 5) continue;
        const g = new THREE.BufferGeometry();
        const v = [[x, z + sz * tw], [x + sx * 26, z + sz * tw], [x, z + sz * (tw + 26)]];
        g.setAttribute('position', new THREE.Float32BufferAttribute(v.flatMap(([a, b]) => [a, 0, b]), 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(v.flat(), 2));
        add(g, taxiway, 1);
      }
  }
  const [ax0, ax1] = [APRON.x - APRON.width / 2, APRON.x + APRON.width / 2];
  const [az0, az1] = [len * APRON.from, len * APRON.to];
  add(rect(ax0, ax1, az0, az1), pavement(2, '#a2a39f', 7.5, land), 2);
  add(rect(-RWY_WIDTH / 2, RWY_WIDTH / 2, 0, len), runwayMaterial(rw, len, land), 3);

  // Yellow taxi lines, hold-short bars and the stand.
  const yellow = paint(4, '#d9a514');
  const stand = standPoint(len);
  const line = (pts: P[], w = 0.35) => add(ribbon(rounded(pts), w), yellow, 4);
  line([{ x: TWY_X, z: 14 }, { x: TWY_X, z: len - 14 }]);
  for (const z of exits) {
    const s = z < len / 2 ? 1 : -1;
    line([{ x: TWY_X, z: z + s * 60 }, { x: TWY_X, z }, { x: 0, z }, { x: 0, z: z + s * 60 }]);
    for (const d of [0, 0.7, 2.1, 2.8]) add(rect(-72 - d - 0.3, -72 - d, z - tw, z + tw), yellow, 4);
  }
  for (let i = -2; i <= 4; i++) {
    const z = stand.z + i * 75;
    if (z < az0 + 45 || z > az1 - 25) continue;
    line([{ x: TWY_X, z: z - 60 }, { x: STAND_X, z: z - 60 }, { x: STAND_X, z }]);
    add(rect(STAND_X - 5, STAND_X + 5, z - 0.3, z + 0.3), yellow, 4);
  }
  const ring = new THREE.RingGeometry(7, 7.6, 40);
  ring.rotateX(-Math.PI / 2);
  add(ring, paint(5, '#35e08a'), 5).position.set(stand.x, 0, stand.z);
  const guide = add(new THREE.BufferGeometry(), paint(6, '#17c96b'), 6);
  guide.visible = false;

  // Lights: edges, threshold, end, approach; blue along the taxiway.
  const edge: [number, number, number][] = [];
  for (let z = 0; z <= len; z += 60) edge.push([-RWY_WIDTH / 2 - 1.5, 0.4, z], [RWY_WIDTH / 2 + 1.5, 0.4, z]);
  const edges = lights(edge, '#fff4d6', 2);
  local.add(edges);
  const row = (z: number, n = 12): [number, number, number][] => Array.from({ length: n }, (_, i) => [-21 + (42 * i) / (n - 1), 0.4, z]);
  local.add(lights(row(-2), '#3dff8a'), lights(row(len + 2), '#ff4034'));
  const app: [number, number, number][] = [];
  for (let z = 30; z <= 900; z += 30) for (const x of [-2, 0, 2]) app.push([x, 1 + z * 0.004, -z]);
  for (let x = -22; x <= 22; x += 3) app.push([x, 2, -300]);
  local.add(lights(app, '#ffffff', 2));
  const blue: [number, number, number][] = [];
  for (let z = 60; z < len; z += 60) blue.push([TWY_X - tw - 1.5, 0.3, z], [TWY_X + tw + 1.5, 0.3, z]);
  const blues = lights(blue, '#4f7dff', 2);
  local.add(blues);
  const lamps = [0, 1, 2, 3].map((i) => {
    const l = lights([[40 + i * 9, 0.8, 320]], '#ffffff', 3.5);
    local.add(l);
    return l.material as THREE.PointsMaterial;
  });

  if (!simple) dress(local, len, stand, ap, dry);

  return {
    group,
    ap,
    rw,
    len,
    papi: (ahead, height) => {
      const angle = ahead > 50 ? (Math.atan2(height, ahead) * 180) / Math.PI : 9;
      // Two white, two red on a 3° path.
      lamps.forEach((m, i) => (angle > 2.5 + i * 0.33 ? m.color.setRGB(2, 2, 1.9) : m.color.setRGB(2, 0.1, 0.06)));
    },
    dim: (distance) => {
      blues.visible = distance < len + 900;
      (edges.material as THREE.PointsMaterial).opacity = THREE.MathUtils.clamp(1.2 - distance / 4500, 0.12, 0.9);
    },
    guide: (route) => {
      guide.visible = !!route;
      if (!route) return;
      guide.geometry.dispose();
      guide.geometry = ribbon(route, 0.9);
    },
  };
}

/** Terminal, hangars, tower, parked aircraft, trees and the houses around the field. */
function dress(local: THREE.Group, len: number, stand: P, ap: Airport, dry: (p: P) => boolean) {
  const r = rng(ap.ident.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const boxes: { x: number; y: number; z: number; w: number; h: number; d: number; c: string }[] = [];
  const box = (x: number, z: number, w: number, h: number, d: number, c: string, y = 0) => boxes.push({ x, y: y + h / 2, z, w, h, d, c });
  const z0 = len * APRON.from;
  const z1 = len * APRON.to;
  // Terminal behind the stands, with a glass front and piers.
  const tx = -372;
  const tl = Math.min(330, (z1 - z0) * 0.5);
  box(tx, stand.z + 60, 46, 13, tl, '#c8ccd0');
  box(tx + 23.4, stand.z + 60, 1, 8, tl - 10, '#4d6f86', 3);
  box(tx, stand.z + 60, 52, 1.4, tl + 8, '#eceff1', 13);
  for (let i = -2; i <= 4; i++) {
    const z = stand.z + i * 75 - 6;
    if (Math.abs(z - stand.z - 60) > tl / 2 - 8) continue;
    box(tx + 33, z, 20, 3.4, 3.6, '#dfe3e6', 4.2);
    box(tx + 42, z, 2, 4.4, 2, '#8a9096');
  }
  // Hangars.
  for (let i = 0; i < 4; i++) {
    const z = stand.z + 60 + tl / 2 + 70 + i * 82;
    box(-390, z, 64, 17, 66, ['#b9c2ca', '#a8b4bd', '#cfd3d4', '#9fb0a8'][i]);
    box(-357.5, z, 1, 13, 54, '#7d8a94');
    box(-390, z, 58, 3, 60, '#e6e9ea', 17);
  }
  // Tower.
  box(-425, stand.z - 130, 9, 42, 9, '#d7d9da');
  box(-425, stand.z - 130, 15, 6, 15, '#3f5d70', 42);
  box(-425, stand.z - 130, 17, 1.5, 17, '#e8eaeb', 48);
  // Vans, tugs and cars.
  for (let i = 0; i < 26; i++) box(-343 + r() * 6, z0 + 20 + r() * (z1 - z0 - 40), 2, 2, 4.5, ['#e9e9e9', '#d8b23a', '#3f6fae', '#b6483c'][Math.floor(r() * 4)]);
  for (let i = 0; i < 160; i++) box(-470 - Math.floor(r() * 6) * 9, stand.z - 60 + Math.floor(r() * 90) * 2.8, 4.4, 1.5, 1.9, ['#e9e9e9', '#2c3136', '#5d6a78', '#8c2f2a', '#375a86'][Math.floor(r() * 5)]);

  // Houses and blocks around the field, clear of the runway axis.
  const spots = (n: number, min: number, max: number, axis: number) => {
    const out: P[] = [];
    for (let i = 0; i < n * 6 && out.length < n; i++) {
      const x = (r() - 0.5) * 2 * max;
      const z = -max * 0.6 + r() * (len + max * 1.2);
      if (Math.abs(x) < axis || (z > -min && z < len + min && x > -min * 1.1 && x < min) || !dry({ x, z })) continue;
      out.push({ x, z });
    }
    return out;
  };
  for (const p of spots(420, 720, 3600, 420)) {
    const tall = r() < 0.06;
    box(p.x, p.z, 10 + r() * 18, tall ? 18 + r() * 30 : 5 + r() * 6, 9 + r() * 14, ['#c9bfb0', '#b58d78', '#d9d7d1', '#a7adb3', '#c2b59b'][Math.floor(r() * 5)]);
  }
  const houses = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), boxes.length);
  boxes.forEach((b, i) => {
    dummy.position.set(b.x, b.y, b.z);
    dummy.scale.set(b.w, b.h, b.d);
    dummy.updateMatrix();
    houses.setMatrixAt(i, dummy.matrix);
    houses.setColorAt(i, color.set(b.c));
  });
  houses.renderOrder = 10;
  local.add(houses);

  // Trees, in loose groups.
  const trees: { p: P; s: number; c: number }[] = [];
  for (const g of spots(150, 560, 2600, 330))
    for (let i = 0; i < 11; i++) trees.push({ p: { x: g.x + (r() - 0.5) * 110, z: g.z + (r() - 0.5) * 110 }, s: 5 + r() * 8, c: r() });
  const north = ap.ident.startsWith('PA');
  const crown = north ? new THREE.ConeGeometry(0.28, 1.3, 6) : new THREE.IcosahedronGeometry(0.5, 1);
  crown.translate(0, north ? 0.65 : 0.6, 0);
  const wood = new THREE.InstancedMesh(crown, new THREE.MeshLambertMaterial(), trees.length);
  trees.forEach((t, i) => {
    dummy.position.set(t.p.x, 0, t.p.z);
    dummy.scale.set(t.s, t.s * 1.15, t.s);
    dummy.updateMatrix();
    wood.setMatrixAt(i, dummy.matrix);
    wood.setColorAt(i, color.setHSL(0.27 + t.c * 0.07, 0.30, 0.20 + t.c * 0.10));
  });
  wood.renderOrder = 10;
  local.add(wood);

  // Parked airliners on the other stands.
  const white = new THREE.MeshLambertMaterial({ color: '#eef0f2' });
  const wing = new THREE.MeshLambertMaterial({ color: '#b9c0c7' });
  for (const i of [-2, 1, 2, 3, 4]) {
    const z = stand.z + i * 75;
    if (z < z0 + 45 || z > z1 - 25 || Math.abs(z - stand.z) < 70) continue;
    const plane = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(1.95, 31, 6, 14), white);
    body.rotation.x = Math.PI / 2;
    body.position.y = 3.6;
    const tail = new THREE.MeshLambertMaterial({ color: ['#2c5fa8', '#b3402f', '#2f7d5b', '#d08a1e'][(i + 8) % 4] });
    const panel = (pts: [number, number][], y: number, t: number, m: THREE.Material, up = false) => {
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, b))), { depth: t, bevelEnabled: false });
      if (up) g.rotateY(-Math.PI / 2);
      else g.rotateX(Math.PI / 2);
      const q = new THREE.Mesh(g, m);
      q.position.y = y;
      plane.add(q);
    };
    // Nose toward +z; shapes are drawn as (across, along).
    panel([[0, 4], [17, -5], [17, -6.8], [0, -3], [-17, -6.8], [-17, -5]], 3.2, 0.5, wing);
    panel([[0, -13], [6, -16.5], [6, -18], [0, -16.8], [-6, -18], [-6, -16.5]], 4.6, 0.3, wing);
    panel([[-11.5, 4.8], [-16, 11.6], [-18.2, 11.6], [-17, 4.8]], 0, 0.35, tail, true);
    for (const x of [-5.7, 5.7]) {
      const e = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 0.95, 4, 14), wing);
      e.rotation.x = Math.PI / 2;
      e.position.set(x, 1.9, 2.2);
      plane.add(e);
    }
    plane.add(body);
    plane.rotation.y = Math.PI;
    plane.position.set(STAND_X, 0, z - 14);
    plane.traverse((o) => (o.renderOrder = 10));
    local.add(plane);
  }
}
