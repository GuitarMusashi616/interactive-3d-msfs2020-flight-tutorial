/**
 * The landscape: two nested grids around the aircraft whose heights and colours are worked out on the
 * graphics card from tiling textures. Flat around the airports, so the simulation's ground is right there.
 *
 * Coordinates: metres from the aircraft, x = -east, y = up, z = north. `uOff` adds the travelled distance,
 * which pins the pattern to the ground.
 */
import * as THREE from 'three';
import { fieldsTexture, forestTexture, noiseTexture, townTexture } from './textures';

export const AIRPORT_SLOTS = 4;
/** The pattern repeats after this distance; every texture scale divides it. */
export const WORLD_TILE = 262144;
export const HORIZON = new THREE.Vector3(0.62, 0.75, 0.88);
export const SUN = new THREE.Vector3(-0.5, 0.58, 0.64).normalize();
export const CLOUD_BASE_M = 1750; // ~5,700 ft

export const FOG = /* glsl */ `
  uniform vec3 uHorizon; uniform float uFog;
  vec3 haze(vec3 c, float d) { float k = d * uFog; return mix(c, uHorizon, 1.0 - exp(-k * k)); }
`;

const COMMON = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec2 uOff;
  uniform vec4 uAp[${AIRPORT_SLOTS}];   // threshold (from the aircraft), runway direction
  uniform vec4 uApX[${AIRPORT_SLOTS}];  // runway length, sea direction, sea distance (0 = inland)
  uniform vec3 uBiome;                  // farmland, dry, north
  float apDist(int i, vec2 p) { vec2 d = p - uAp[i].xy; float t = clamp(dot(d, uAp[i].zw), 0.0, uApX[i].x); return length(d - uAp[i].zw * t); }
  float nearestAp(vec2 p) { float d = 1e9; for (int i = 0; i < ${AIRPORT_SLOTS}; i++) d = min(d, apDist(i, p)); return d; }
  /** > 0 on the sea, in metres from the shore. */
  float seaAt(vec2 p, vec2 w) {
    float s = -1e5;
    for (int i = 0; i < ${AIRPORT_SLOTS}; i++) {
      if (uApX[i].w <= 0.0) continue;
      vec2 d = p - uAp[i].xy;
      float r = length(d);
      float n = textureLod(uNoise, w / 32768.0, 0.0).r - 0.5;
      float e = dot(d, uApX[i].yz) - uApX[i].w + n * 16000.0 * smoothstep(6500.0, 20000.0, r);
      s = max(s, min(e, 85000.0 - r + n * 60000.0));
    }
    return s;
  }
  float heightAt(vec2 p, vec2 w, float sea) {
    float n = textureLod(uNoise, w / 65536.0, 0.0).r;
    float lake = textureLod(uNoise, w / 65536.0 + 0.31, 0.0).g;
    float mask = smoothstep(0.42, 0.68, textureLod(uNoise, w / 262144.0, 0.0).g);
    float ridge = textureLod(uNoise, w / 65536.0 + 0.17, 0.0).b;
    float hill = dot(uBiome, vec3(190.0, 420.0, 420.0)), mountain = dot(uBiome, vec3(0.0, 1500.0, 2500.0));
    float h = hill * smoothstep(0.5, 0.95, n) + mountain * mask * ridge * ridge * ridge * smoothstep(0.5, 0.62, n);
    h *= 1.0 - smoothstep(0.69, 0.74, lake);
    return h * smoothstep(9000.0, 52000.0, nearestAp(p)) * smoothstep(0.0, 2500.0, -sea);
  }
`;

function material(uniforms: Record<string, THREE.IUniform>, snap: THREE.Vector2) {
  return new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uSnap: { value: snap } },
    vertexShader: /* glsl */ `
      uniform vec2 uSnap; varying vec2 vP; varying float vDist; varying float vH;
      ${COMMON}
      void main() {
        vP = position.xz + uSnap;
        vec2 w = vP + uOff;
        vH = heightAt(vP, w, seaAt(vP, w));
        vec4 mv = modelViewMatrix * vec4(vP.x, vH, vP.y, 1.0);
        vDist = length(mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vP; varying float vDist; varying float vH;
      uniform sampler2D uFields, uForest, uTown;
      uniform vec3 uSun; uniform vec2 uFine; uniform vec4 uCloud; uniform float uEye;
      ${COMMON}
      ${FOG}
      void main() {
        vec2 w = vP + uOff;
        float dist = length(vec3(vP, uEye));
        float ap = nearestAp(vP);
        float sea = seaAt(vP, w);
        vec4 big = texture2D(uNoise, w / 65536.0), mid = texture2D(uNoise, w / 8192.0), small = texture2D(uNoise, w / 1024.0);
        float grain = texture2D(uNoise, (vP + uFine) / 64.0).a;

        // Relief.
        float e = 130.0 + dist * 0.002;
        vec2 wx = w + vec2(e, 0.0), wz = w + vec2(0.0, e);
        float h = heightAt(vP, w, sea);
        vec3 n = normalize(vec3(h - heightAt(vP + vec2(e, 0.0), wx, sea), e, h - heightAt(vP + vec2(0.0, e), wz, sea)));
        n = normalize(n + vec3(mid.a - 0.5, 0.0, small.a - 0.5) * 0.12);
        float slope = 1.0 - n.y;

        // Farmland: the same tile at two angles, so it does not repeat visibly.
        vec2 rw = vec2(w.x * 0.8 - w.y * 0.6, w.x * 0.6 + w.y * 0.8);
        float pick = smoothstep(0.49, 0.51, texture2D(uNoise, w / 16384.0 + 0.4).r + (small.r - 0.5) * 0.08);
        vec3 fields = mix(texture2D(uFields, w / 2048.0).rgb, texture2D(uFields, rw / 2500.0).rgb, pick);
        vec3 forest = texture2D(uForest, w / 256.0).rgb * (0.65 + 0.7 * mid.g);
        vec3 town = texture2D(uTown, rw / 1024.0).rgb;
        vec3 meadow = mix(vec3(0.17, 0.23, 0.09), vec3(0.25, 0.28, 0.12), mid.r);
        vec3 scrub = mix(vec3(0.36, 0.29, 0.17), vec3(0.22, 0.21, 0.11), smoothstep(0.35, 0.7, mid.r)) * (0.8 + 0.4 * small.a);
        vec3 tundra = mix(vec3(0.17, 0.20, 0.09), vec3(0.27, 0.23, 0.12), smoothstep(0.35, 0.65, mid.r)) * (0.8 + 0.4 * small.a);

        float wild = big.g + (mid.r - 0.5) * 0.35 + h * 0.0012;
        float fm = smoothstep(0.50, 0.53, wild + (small.r - 0.5) * 0.12);
        vec3 c = uBiome.x * mix(fields * (0.8 + 0.4 * mid.g), forest, smoothstep(0.56, 0.59, wild + (small.r - 0.5) * 0.12))
               + uBiome.y * mix(mix(scrub, fields * vec3(1.1, 0.95, 0.75), smoothstep(0.6, 0.63, big.r) * 0.0 + smoothstep(0.42, 0.4, big.r)), forest * vec3(1.1, 1.0, 0.8), fm * 0.75)
               + uBiome.z * mix(tundra, forest * vec3(0.75, 0.95, 0.9), smoothstep(0.42, 0.46, wild + (small.r - 0.5) * 0.15) * (1.0 - smoothstep(350.0, 650.0, h + small.r * 200.0)));
        // Towns grow around the airports.
        float city = mid.g * 0.5 + big.b * 0.35 + 0.22 * smoothstep(26000.0, 5000.0, ap) * (1.0 - uBiome.z * 0.7) + (small.r - 0.5) * 0.1;
        c = mix(c, town * (0.85 + 0.3 * mid.a), smoothstep(0.60, 0.62, city) * smoothstep(650.0, 900.0, ap) * (1.0 - smoothstep(60.0, 130.0, h)));
        // The airfield: mown grass in stripes.
        float lawn = 1.0 - smoothstep(520.0, 760.0, ap + (small.r - 0.5) * 250.0);
        c = mix(c, mix(meadow, vec3(0.27, 0.25, 0.14), uBiome.y * 0.7) * (0.92 + 0.12 * step(0.5, fract(w.x / 64.0))), lawn);
        // Rock and snow.
        c = mix(c, vec3(0.24, 0.22, 0.20) * (0.7 + 0.6 * small.a), smoothstep(0.10, 0.24, slope + (small.r - 0.5) * 0.08) * smoothstep(250.0, 500.0, h));
        c = mix(c, vec3(0.86, 0.90, 0.95), smoothstep(0.0, 160.0, h - dot(uBiome, vec3(5000.0, 1500.0, 900.0)) + (small.r - 0.5) * 500.0) * smoothstep(0.42, 0.2, slope));
        // Grain near the wheels.
        c *= mix(1.0, 0.62 + 0.76 * grain, exp(-dist / 350.0));

        // Light, and the shadows of the clouds above.
        vec2 cw = w + uSun.xz / uSun.y * (uCloud.x - h) + uCloud.yz;
        float cloud = texture2D(uNoise, cw / 16384.0).r * 0.7 + texture2D(uNoise, cw / 4096.0).g * 0.3;
        float shade = 1.0 - 0.42 * smoothstep(0.55, 0.66, cloud);
        c *= 0.42 + 0.95 * shade * max(dot(n, uSun), 0.0);

        // Water: the sea, lakes and a few rivers.
        float lake = smoothstep(0.740, 0.744, texture2D(uNoise, w / 65536.0 + 0.31).g + (mid.r - 0.5) * 0.02);
        float river = 1.0 - smoothstep(0.0028, 0.0045, abs(big.r - 0.5 + (mid.r - 0.5) * 0.012));
        float water = max(smoothstep(-15.0, 15.0, sea + (small.r - 0.5) * 160.0), max(lake, river) * smoothstep(4300.0, 5200.0, ap));
        float beach = smoothstep(-110.0, -20.0, sea + (small.r - 0.5) * 160.0) * (1.0 - water);
        c = mix(c, vec3(0.50, 0.45, 0.33), beach * 0.8);
        if (water > 0.0) {
          vec3 view = normalize(vec3(vP.x, -uEye, vP.y));
          vec2 rip = vec2(texture2D(uNoise, (vP + uFine) / 64.0 + 0.2).r, texture2D(uNoise, w / 512.0).r) - 0.5;
          vec3 wn = normalize(vec3(rip.x * 0.10, 1.0, rip.y * 0.10));
          float fres = 0.04 + 0.75 * pow(1.0 - max(-dot(view, wn), 0.0), 4.0);
          vec3 wc = mix(mix(vec3(0.03, 0.10, 0.15), vec3(0.06, 0.18, 0.20), smoothstep(900.0, 0.0, sea) * step(-400.0, sea)), vec3(0.42, 0.57, 0.75), fres);
          wc += vec3(1.0, 0.93, 0.8) * pow(max(dot(reflect(view, wn), uSun), 0.0), 180.0) * 1.1 * shade;
          c = mix(c, wc * (0.75 + 0.25 * shade), water);
        }
        gl_FragColor = vec4(haze(c, dist), 1.0);
      }`,
  });
}

/** A square grid in the xz plane, optionally with a square hole. */
function grid(cell: number, half: number, hole = 0): THREE.BufferGeometry {
  const n = half * 2 + 1;
  const pos = new Float32Array(n * n * 3);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      pos[(j * n + i) * 3] = (i - half) * cell;
      pos[(j * n + i) * 3 + 2] = (j - half) * cell;
    }
  const idx: number[] = [];
  for (let j = 0; j < n - 1; j++)
    for (let i = 0; i < n - 1; i++) {
      if (hole && i >= half - hole && i < half + hole && j >= half - hole && j < half + hole) continue;
      const a = j * n + i;
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

export interface Landscape {
  group: THREE.Group;
  uniforms: Record<string, THREE.IUniform>;
  update: () => void;
}

export function buildLandscape(): Landscape {
  const uniforms: Record<string, THREE.IUniform> = {
    uNoise: { value: noiseTexture() },
    uFields: { value: fieldsTexture() },
    uForest: { value: forestTexture() },
    uTown: { value: townTexture() },
    uOff: { value: new THREE.Vector2() },
    uFine: { value: new THREE.Vector2() },
    uAp: { value: Array.from({ length: AIRPORT_SLOTS }, () => new THREE.Vector4(1e8, 1e8, 0, 1)) },
    uApX: { value: Array.from({ length: AIRPORT_SLOTS }, () => new THREE.Vector4()) },
    uBiome: { value: new THREE.Vector3(1, 0, 0) },
    uSun: { value: SUN },
    uHorizon: { value: HORIZON },
    uFog: { value: 1 / 25000 },
    uEye: { value: 0 },
    /** Cloud height above the ground, and their drift. */
    uCloud: { value: new THREE.Vector4() },
  };
  const group = new THREE.Group();
  const levels = [
    { cell: 512, half: 64, hole: 0 },
    { cell: 2048, half: 80, hole: 14 },
  ].map(({ cell, half, hole }) => {
    const snap = new THREE.Vector2();
    const mesh = new THREE.Mesh(grid(cell, half, hole), material(uniforms, snap));
    mesh.frustumCulled = false;
    group.add(mesh);
    return { cell, snap };
  });
  return {
    group,
    uniforms,
    // The grids move in whole cells, so hills don't ripple as they pass by.
    update: () => {
      const off = uniforms.uOff.value as THREE.Vector2;
      for (const l of levels) l.snap.set(-(off.x % l.cell), -(off.y % l.cell));
    },
  };
}

/** Sky with the sun and thin high cloud. */
export function buildSky(noise: THREE.Texture): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(100000, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: { uSun: { value: SUN }, uHorizon: { value: HORIZON }, uNoise: { value: noise } },
      vertexShader: /* glsl */ `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun, uHorizon; uniform sampler2D uNoise; varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = max(d.y, 0.0);
          vec3 c = mix(uHorizon, vec3(0.30, 0.52, 0.86), smoothstep(0.0, 0.28, h));
          c = mix(c, vec3(0.10, 0.27, 0.64), smoothstep(0.15, 1.0, h));
          float s = max(dot(d, uSun), 0.0);
          vec2 p = d.xz / (h + 0.12);
          float cirrus = texture2D(uNoise, p * vec2(0.10, 0.035)).r * texture2D(uNoise, p * vec2(0.5, 0.12) + 0.3).g;
          c = mix(c, vec3(0.95, 0.97, 1.0), smoothstep(0.24, 0.55, cirrus) * 0.55 * smoothstep(0.02, 0.2, h));
          c += vec3(1.0, 0.90, 0.72) * (pow(s, 1800.0) * 8.0 + pow(s, 90.0) * 0.28 + pow(s, 9.0) * 0.10);
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  m.renderOrder = -10;
  m.frustumCulled = false;
  return m;
}

/** Fair-weather clouds: a stack of thin slices, wide at the bottom and narrower higher up. */
/** The cloud layer, drawn as `slices` stacked planes (0: no clouds; graphics setting). */
export function buildClouds(land: Landscape, slices = 10) {
  const SLICES = slices < 2 ? 0 : Math.round(slices);
  const HEIGHT = 620; // metres
  const uUp = { value: 0 };
  const group = new THREE.Group();
  const { uNoise, uOff, uHorizon, uFog, uSun, uCloud } = land.uniforms;
  for (let i = 0; i < SLICES; i++) {
    const t = i / (SLICES - 1);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(240000, 240000),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: { uNoise, uOff, uHorizon, uFog, uSun, uCloud, uUp, uT: { value: t } },
        defines: { SLICES: SLICES.toFixed(1), HEIGHT: HEIGHT.toFixed(1) },
        vertexShader: /* glsl */ `
          varying vec2 vP; varying vec3 vV;
          void main() { vP = vec2(position.x, -position.y); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = mv.xyz; gl_Position = projectionMatrix * mv; }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D uNoise; uniform vec2 uOff; uniform vec4 uCloud; uniform float uT, uUp; varying vec2 vP; varying vec3 vV;
          ${FOG}
          void main() {
            float dist = length(vV);
            // Blur the gaps between the slices: shift each pixel along the line of sight by a part of a slice.
            float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
            float up = uUp + uT * HEIGHT, gap = HEIGHT / SLICES * dither;
            vec2 w = vP * (1.0 + clamp(gap / (abs(up) + 40.0) * sign(up), -0.4, 0.4)) + uOff + uCloud.yz;
            float t = clamp(uT + gap / HEIGHT, 0.0, 1.0);
            float d = texture2D(uNoise, w / 16384.0).r * 0.7 + texture2D(uNoise, w / 4096.0).g * 0.3;
            d += (texture2D(uNoise, w / 1024.0).r - 0.5) * 0.10 + (texture2D(uNoise, w / 512.0).a - 0.5) * 0.05;
            float edge = 0.555 + pow(t, 1.1) * 0.16 + (1.0 - t) * (1.0 - t) * 0.015;
            float a = smoothstep(edge, edge + 0.06, d) * 0.5 * (10.0 / SLICES); // the same density with any slice count
            if (a < 0.01) discard;
            vec3 c = mix(vec3(0.60, 0.66, 0.75), vec3(1.0, 0.99, 0.97), clamp(t * 1.1 + (edge + 0.10 - d) * 2.0, 0.0, 1.0));
            // Thin out the slice right in front of the windshield, and the far edge of the layer.
            a *= smoothstep(30.0, 350.0, dist) * exp(-pow(dist * uFog * 0.72, 2.0));
            gl_FragColor = vec4(haze(c, dist * 0.75), a);
          }`,
      }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = t * HEIGHT;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return {
    group,
    /** Far slices first, seen from below or from above. */
    update: (height: number) => {
      group.position.y = height;
      uUp.value = height;
      group.children.forEach((m, i) => (m.renderOrder = 50 + (height + 300 > 0 ? SLICES - i : i)));
    },
  };
}
