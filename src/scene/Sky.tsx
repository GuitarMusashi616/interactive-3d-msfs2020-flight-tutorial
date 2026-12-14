/**
 * Procedural outside world: sky dome with sun, a cloud layer, terrain and the two airports' runways.
 * It lives in its own scene, rendered from the pilot's eye into a cube map that becomes the cockpit
 * scene's background (so the 0.01 m near plane of the cockpit camera never fights a 100 km far plane).
 * It is re-rendered only when the aircraft moves. No image downloads: everything is generated.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { AIRPORTS, currentRoute, localEN, type Airport, type Runway } from '../sim/navdb';
import { PROFILES } from '../aircraft';
import { getSimState } from '../sim/sim';

const FT = 0.3048;
const CLOUD_BASE_M = 1700; // ~5,500 ft MSL
const SUN_DIR = new THREE.Vector3(-0.45, 0.62, 0.64).normalize(); // world frame: x = -east, y = up, z = north

const NOISE = /* glsl */ `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    float a = hash(i), b = hash(i + vec2(1, 0)), c = hash(i + vec2(0, 1)), d = hash(i + vec2(1, 1));
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
`;

const HORIZON = new THREE.Color('#c9dcec');

function skyMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uSun: { value: SUN_DIR } },
    vertexShader: /* glsl */ `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun; varying vec3 vDir;
      void main() {
        float h = vDir.y;
        vec3 zenith = vec3(0.16, 0.36, 0.72), horizon = vec3(0.79, 0.86, 0.93), below = vec3(0.62, 0.68, 0.72);
        vec3 c = h > 0.0 ? mix(horizon, zenith, pow(clamp(h, 0.0, 1.0), 0.55)) : mix(horizon, below, clamp(-h * 6.0, 0.0, 1.0));
        float s = max(dot(normalize(vDir), uSun), 0.0);
        c += vec3(1.0, 0.92, 0.75) * (pow(s, 900.0) * 6.0 + pow(s, 12.0) * 0.25);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

function groundMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uOffset: { value: new THREE.Vector2() }, uHorizon: { value: HORIZON }, uAlt: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vXZ; varying vec3 vView;
      void main() { vXZ = position.xy; vec4 mv = modelViewMatrix * vec4(position, 1.0); vView = mv.xyz; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */ `
      uniform vec2 uOffset; uniform vec3 uHorizon; uniform float uAlt; varying vec2 vXZ; varying vec3 vView;
      ${NOISE}
      void main() {
        float vDist = length(vView); // per pixel: the quads are 200+ km wide
        vec2 w = vec2(vXZ.x, -vXZ.y) + uOffset; // metres, x = -east, y = north
        float n = fbm(w / 2400.0), fields = noise(floor(w / 380.0) * 0.731), fine = fbm(w / 90.0);
        vec3 green = vec3(0.25, 0.36, 0.17), dark = vec3(0.16, 0.25, 0.12), tan = vec3(0.45, 0.42, 0.30), town = vec3(0.42, 0.42, 0.42);
        vec3 c = mix(green, dark, smoothstep(0.35, 0.65, n));
        c = mix(c, tan, step(0.78, fields) * 0.7);
        c = mix(c, town, smoothstep(0.62, 0.75, fbm(w / 6000.0 + 7.0)) * 0.6);
        float water = smoothstep(0.66, 0.70, fbm(w / 9000.0 + 3.1));
        c = mix(c, vec3(0.12, 0.24, 0.33), water);
        c *= 0.85 + 0.3 * fine;
        float k = vDist / (25000.0 + uAlt * 3.0); // same curve as the scene's FogExp2 (airports)
        float fog = 1.0 - exp(-k * k);
        gl_FragColor = vec4(mix(c, uHorizon, clamp(fog, 0.0, 1.0)), 1.0);
      }`,
  });
}

function cloudMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uOffset: { value: new THREE.Vector2() }, uHorizon: { value: HORIZON }, uSun: { value: SUN_DIR } },
    vertexShader: /* glsl */ `
      varying vec2 vXZ; varying vec3 vView;
      void main() { vXZ = position.xy; vec4 mv = modelViewMatrix * vec4(position, 1.0); vView = mv.xyz; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */ `
      uniform vec2 uOffset; uniform vec3 uHorizon; varying vec2 vXZ; varying vec3 vView;
      ${NOISE}
      void main() {
        float vDist = length(vView); // per pixel: the quads are 200+ km wide
        vec2 w = vec2(vXZ.x, -vXZ.y) + uOffset;
        float d = fbm(w / 3200.0) * 0.75 + fbm(w / 700.0) * 0.35;
        float a = smoothstep(0.52, 0.72, d);
        vec3 c = mix(vec3(0.78, 0.81, 0.86), vec3(1.0), smoothstep(0.55, 0.9, d));
        float fog = 1.0 - exp(-vDist / 30000.0);
        gl_FragColor = vec4(mix(c, uHorizon, fog), a * (1.0 - fog * 0.85) * 0.92);
      }`,
  });
}

function runwayTexture(rw: Runway, opposite: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 2048;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3a3c40';
  g.fillRect(0, 0, 128, 2048);
  for (let i = 0; i < 4000; i++) {
    g.fillStyle = `rgba(${Math.random() > 0.5 ? '255,255,255' : '0,0,0'},0.05)`;
    g.fillRect(Math.random() * 128, Math.random() * 2048, 2, 3);
  }
  g.fillStyle = '#e9e9e9';
  g.fillRect(3, 0, 3, 2048);
  g.fillRect(122, 0, 3, 2048);
  // Centreline dashes.
  for (let y = 70; y < 1980; y += 40) g.fillRect(62, y, 4, 22);
  // Threshold "piano keys" and designators at both ends.
  const ends: [number, string, boolean][] = [
    [2048, rw.id, false],
    [0, opposite, true],
  ];
  for (const [y0, label, flip] of ends) {
    g.save();
    g.translate(64, y0);
    if (flip) g.rotate(Math.PI);
    for (let i = 0; i < 8; i++) g.fillRect(-58 + i * 15 + (i >= 4 ? 8 : 0), -22, 8, 18);
    g.font = 'bold 26px sans-serif';
    g.textAlign = 'center';
    g.save();
    g.scale(1, 1.6);
    g.fillText(label, 0, -26 / 1.6 - 4);
    g.restore();
    // Aiming point marks.
    g.fillRect(-40, -120, 14, 40);
    g.fillRect(26, -120, 14, 40);
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const opp = (id: string) => {
  const n = ((Number(id.slice(0, 2)) + 17) % 36) + 1;
  const side = id[2] === 'L' ? 'R' : id[2] === 'R' ? 'L' : id[2] ?? '';
  return String(n).padStart(2, '0') + side;
};

/** One airport: the runway in use (else the first in the DB), a parallel taxiway, apron and a few hangars. */
function buildAirport(ap: Airport, rw: Runway = ap.runways[0]): THREE.Group {
  const grp = new THREE.Group();
  grp.name = ap.ident;
  const len = rw.lengthFt * FT;
  const local = new THREE.Group(); // runway frame: +Z along the runway from the threshold, +X = left
  const asphalt = new THREE.MeshBasicMaterial({ color: '#4a4c50' });
  const concrete = new THREE.MeshBasicMaterial({ color: '#8d8f8f' });
  const runway = new THREE.Mesh(new THREE.PlaneGeometry(45, len), new THREE.MeshBasicMaterial({ map: runwayTexture(rw, opp(rw.id)) }));
  runway.rotation.x = -Math.PI / 2;
  runway.position.set(0, 0.05, len / 2);
  local.add(runway);
  const twy = new THREE.Mesh(new THREE.PlaneGeometry(23, len), asphalt);
  twy.rotation.x = -Math.PI / 2;
  twy.position.set(-180, 0.04, len / 2);
  local.add(twy);
  for (let i = 0; i <= 4; i++) {
    const conn = new THREE.Mesh(new THREE.PlaneGeometry(180, 23), asphalt);
    conn.rotation.x = -Math.PI / 2;
    conn.position.set(-90, 0.045, (len * i) / 4);
    local.add(conn);
  }
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(150, len * 0.3), concrete);
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(-265, 0.04, len * 0.45);
  local.add(apron);
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(700, len + 600), new THREE.MeshBasicMaterial({ color: '#4d6a34' }));
  grass.rotation.x = -Math.PI / 2;
  grass.position.set(-120, 0.02, len / 2);
  local.add(grass);
  const hangarMat = new THREE.MeshLambertMaterial({ color: '#c9ccd1' });
  const roofMat = new THREE.MeshLambertMaterial({ color: '#7b8794' });
  for (let i = 0; i < 6; i++) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(60, 18 + (i % 3) * 6, 50), [hangarMat, hangarMat, roofMat, hangarMat, hangarMat, hangarMat]);
    h.position.set(-385, 9 + (i % 3) * 3, len * 0.3 + i * 85);
    local.add(h);
  }
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(5, 7, 60, 12), hangarMat);
  tower.position.set(-380, 30, len * 0.3 + 6 * 85 + 40);
  local.add(tower);
  // Runway frame → world frame (x = -east, z = north): yaw by the runway heading.
  local.rotation.y = -THREE.MathUtils.degToRad(rw.hdg);
  grp.add(local);
  grp.userData.threshold = { lat: rw.lat, lon: rw.lon };
  return grp;
}

export function Sky() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const env = useMemo(() => {
    const envScene = new THREE.Scene();
    const attitude = new THREE.Group(); // inverse pitch / roll
    const world = new THREE.Group(); // inverse heading; children in x = -east, y = up, z = north metres
    attitude.add(world);
    envScene.add(attitude);
    envScene.fog = new THREE.FogExp2(HORIZON.clone(), 1 / 25000);
    envScene.add(new THREE.HemisphereLight('#dfeaff', '#4b5a3a', 1.6));
    const sun = new THREE.DirectionalLight('#fff4e0', 1.8);
    world.add(sun);
    sun.position.copy(SUN_DIR).multiplyScalar(1000);
    const sky = new THREE.Mesh(new THREE.SphereGeometry(300000, 32, 16), skyMaterial());
    world.add(sky);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(240000, 240000, 1, 1), groundMaterial());
    ground.rotation.x = -Math.PI / 2;
    world.add(ground);
    const clouds = new THREE.Mesh(new THREE.PlaneGeometry(200000, 200000, 1, 1), cloudMaterial());
    clouds.rotation.x = -Math.PI / 2;
    world.add(clouds);
    const route = currentRoute();
    const airports = AIRPORTS.map((ap) =>
      buildAirport(ap, ap.ident === route.origin.ident ? route.depRwy : ap.ident === route.dest.ident ? route.arrRwy : undefined),
    );
    airports.forEach((a) => world.add(a));
    return { envScene, attitude, world, ground, clouds, airports };
  }, []);

  const target = useMemo(
    () =>
      new THREE.WebGLCubeRenderTarget(1024, {
        type: THREE.HalfFloatType,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
      }),
    [],
  );
  const cubeCam = useMemo(() => new THREE.CubeCamera(1, 400000, target), [target]);
  const last = useRef({ key: '', t: -1 });

  useEffect(() => {
    const prev = scene.background;
    scene.background = target.texture;
    return () => {
      scene.background = prev;
      target.dispose();
    };
  }, [scene, target]);

  useFrame(({ clock }) => {
    const f = getSimState().flight;
    const key = [f.lat.toFixed(5), f.lon.toFixed(5), Math.round(f.alt), f.hdg.toFixed(1), f.pitch.toFixed(1), f.roll.toFixed(1)].join('|');
    const t = clock.elapsedTime;
    if (key === last.current.key || t - last.current.t < 0.12) return;
    last.current = { key, t };

    const altM = f.alt * FT;
    const eyeM = altM + PROFILES[getSimState().aircraft].eyeHeight;
    // Texture origin at the departure airport keeps the terrain coordinates small.
    const here = localEN(currentRoute().origin, f);
    // Heading, then pitch / roll (see the derivation in the README's "Sky" notes).
    env.world.rotation.set(0, THREE.MathUtils.degToRad(f.hdg), 0);
    const qz = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(-f.roll));
    const qx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(f.pitch));
    env.attitude.quaternion.copy(qz.multiply(qx));

    const groundMat = env.ground.material as THREE.ShaderMaterial;
    const cloudMat = env.clouds.material as THREE.ShaderMaterial;
    const fieldM = (AIRPORTS.find((a) => a.ident === f.airport)?.elevFt ?? 0) * FT;
    env.ground.position.set(0, fieldM - eyeM, 0);
    groundMat.uniforms.uOffset.value.set(-here.e, here.n);
    groundMat.uniforms.uAlt.value = altM;
    (env.envScene.fog as THREE.FogExp2).density = 1 / (25000 + altM * 3);
    env.clouds.position.set(0, CLOUD_BASE_M - eyeM, 0);
    cloudMat.uniforms.uOffset.value.set(-here.e, here.n);
    for (const ap of env.airports) {
      const p = localEN(f, ap.userData.threshold);
      const elev = (AIRPORTS.find((a) => a.ident === ap.name)?.elevFt ?? 0) * FT;
      ap.position.set(-p.e, elev - eyeM + 0.1, p.n);
      ap.visible = Math.hypot(p.e, p.n) < 90000;
    }
    cubeCam.position.set(0, 0, 0);
    // The post-processing composer turns autoClear off; without a clear the first render's
    // depth (taken on the ground) would hide all later terrain.
    const autoClear = gl.autoClear;
    gl.autoClear = true;
    cubeCam.update(gl, env.envScene);
    gl.autoClear = autoClear;
  });

  return null;
}
