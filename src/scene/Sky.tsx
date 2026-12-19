/**
 * The world outside: sky, clouds, landscape and airports. It lives in its own scene, seen by a copy of
 * the cockpit camera with far longer planes, and is drawn into a texture of screen size that becomes
 * the cockpit scene's background. (One camera could not cover a switch at 10 cm and a hill at 60 km.)
 * Drawn again only when the aircraft or the camera moves. Everything is generated, nothing downloaded.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { AIRPORTS, localEN, type Airport, type Runway } from '../sim/navdb';
import { currentRoute } from '../sim/route';
import { PROFILES } from '../aircraft';
import { getSimState } from '../sim/sim';
import { runwayM, taxiInfo, toRunway, type P } from '../sim/taxi';
import { useGraphics } from '../graphics';
import { registry } from './registry';
import { buildAirport, type AirportModel } from './world/airport';
import { AIRPORT_SLOTS, buildClouds, buildLandscape, buildSky, CLOUD_BASE_M, HORIZON, SUN, WORLD_TILE } from './world/terrain';

const FT = 0.3048;
const rad = THREE.MathUtils.degToRad;

/** Where the water is: direction, and distance from the threshold in metres. */
const COAST: Record<string, [bearing: number, metres: number]> = {
  KJFK: [160, 3000],
  KBOS: [90, 3000],
  KLAX: [250, 2000],
  KSFO: [60, 1500],
  KSEA: [270, 6000],
  KMIA: [90, 12000],
  CYYZ: [130, 15000],
  EHAM: [290, 18000],
  PANC: [260, 3000],
  PAJN: [240, 2500],
  PAKT: [230, 1500],
  PAOM: [190, 2500],
  PABR: [340, 2500],
  PHNL: [180, 1500],
  PHOG: [0, 1300],
  PHKO: [260, 1500],
  PHTO: [20, 1600],
  PHLI: [90, 1400],
  RJTT: [110, 1500],
  RJBB: [300, 1500],
  RJGG: [270, 1200],
  RJFF: [320, 4000],
  ROAH: [270, 1200],
  RJNO: [180, 1500],
  RKSI: [230, 2500],
  RKPC: [0, 1300],
  RKPK: [200, 6000],
  VTSP: [270, 1000],
  VVDN: [90, 4000],
};

/** How much farmland, dry land and northern forest there is at a place (they blend over a few degrees). */
function biome(lat: number, lon: number, out: THREE.Vector3) {
  const north = THREE.MathUtils.smoothstep(lat, 50, 57) * (lon < -100 || lon > 160 ? 1 : 0.6);
  const west = THREE.MathUtils.smoothstep(-lon, 99, 106) * (1 - THREE.MathUtils.smoothstep(-lon, 127, 135));
  const dry = (1 - north) * west * (1 - THREE.MathUtils.smoothstep(lat, 42, 47));
  return out.set(1 - north - dry, dry, north);
}

/** The sea stays clear of the runway, the taxiway and the buildings. */
function coast(ap: Airport, rw: Runway): { uniform: THREE.Vector4; dry: (p: P) => boolean } {
  const len = runwayM(rw);
  const c = COAST[ap.ident];
  if (!c) return { uniform: new THREE.Vector4(len, 0, 0, 0), dry: () => true };
  const a = rad(c[0] - rw.hdg); // in the runway frame
  const [along, left] = [Math.cos(a), -Math.sin(a)];
  const reach = Math.max(...[0, len].flatMap((z) => [60, -520].map((x) => z * along + x * left)));
  const shore = Math.max(c[1], reach + 450);
  return {
    uniform: new THREE.Vector4(len, -Math.sin(rad(c[0])), Math.cos(rad(c[0])), shore),
    dry: (p) => p.z * along + p.x * left < shore - 200,
  };
}

interface Pose {
  e: number;
  n: number;
  alt: number;
  hdg: number;
  pitch: number;
  roll: number;
  lat: number;
  lon: number;
}
const lerpAngle = (a: number, b: number, t: number) => a + ((((b - a) % 360) + 540) % 360 - 180) * t;

export function Sky() {
  const gl = useThree((s) => s.gl);
  // Graphics settings: multisampling of the world picture, cloud slices (rebuild), airport draw distance.
  const msaa = useGraphics((s) => s.settings.msaa);
  const cloudSlices = useGraphics((s) => s.settings.cloudSlices);
  const drawDistance = useGraphics((s) => s.settings.drawDistanceKm) * 1000;
  const scene = useThree((s) => s.scene);
  const env = useMemo(() => {
    const world = new THREE.Scene();
    const attitude = new THREE.Group(); // inverse pitch / roll, about the pilot's eye
    const level = new THREE.Group(); // inverse heading; children in x = -east, y = up, z = north metres
    attitude.add(level);
    world.add(attitude);
    const fog = new THREE.FogExp2(0, 1 / 25000);
    fog.color.setRGB(HORIZON.x, HORIZON.y, HORIZON.z);
    world.fog = fog;
    level.add(new THREE.HemisphereLight('#dfeaff', '#6b7358', 1.9));
    const sun = new THREE.DirectionalLight('#fff2dc', 2.4);
    sun.position.copy(SUN).multiplyScalar(1000);
    level.add(sun, sun.target);
    const land = buildLandscape();
    const clouds = buildClouds(land, cloudSlices);
    level.add(buildSky(land.uniforms.uNoise.value), land.group, clouds.group);
    const route = currentRoute();
    const inUse = (ap: Airport) => (ap.ident === route.dest.ident ? route.arrRwy : ap.ident === route.origin.ident ? route.depRwy : undefined);
    // Each airport is built the first time it comes near (most of them never do).
    const airports = AIRPORTS.map((ap) => {
      const rw = inUse(ap) ?? ap.runways[0];
      const shore = coast(ap, rw);
      return {
        ap,
        rw,
        simple: !inUse(ap),
        dry: shore.dry,
        coast: shore.uniform,
        model: null as AirportModel | null,
        x: 0,
        z: 0,
        d: 0,
        guideKey: null as P[] | null,
      };
    });
    return { world, fog, attitude, level, land, clouds, airports, camera: new THREE.PerspectiveCamera() };
  }, [cloudSlices]);

  const target = useMemo(() => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: Math.min(4, msaa) }), [msaa]);
  useEffect(() => {
    const prev = scene.background;
    scene.background = target.texture;
    return () => {
      scene.background = prev;
      target.dispose();
      env.world.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        for (const x of [m.material ?? []].flat()) x.dispose();
        if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
      });
      for (const u of Object.values(env.land.uniforms)) if (u.value instanceof THREE.Texture) u.value.dispose();
    };
  }, [scene, target, env]);

  // The simulation steps ten times a second: draw in between, one step behind.
  const motion = useRef({ from: null as Pose | null, to: null as Pose | null, at: 0, flight: null as unknown });
  const key = useRef(new Float64Array(41)).current;
  const lastAirport = useRef('');
  /** What the last picture was drawn with (a graphics setting change draws it again). */
  const drawn = useRef<{ env: object | null; target: object | null; dist: number }>({ env: null, target: null, dist: 0 });
  const size = useRef(new THREE.Vector2()).current;
  const drawnAt = useRef(0);

  useFrame(({ camera, clock }) => {
    const s = getSimState();
    const f = s.flight;
    const m = motion.current;
    const now = clock.elapsedTime;
    if (m.flight !== f) {
      m.flight = f;
      const pose: Pose = { e: WORLD_TILE / 2, n: WORLD_TILE / 2, alt: f.alt, hdg: f.hdg, pitch: f.pitch, roll: f.roll, lat: f.lat, lon: f.lon };
      if (m.to) {
        // Distances add up step by step: the ground never slides, however far from the start.
        const step = localEN(m.to, f);
        const jump = Math.hypot(step.e, step.n) > 4000 || Math.abs(f.alt - m.to.alt) > 2500;
        if (!jump) {
          pose.e = m.to.e + step.e;
          pose.n = m.to.n + step.n;
        }
        const t = Math.min(1, (now - m.at) / 0.1);
        m.from = jump ? pose : blend(m.from ?? m.to, m.to, t);
      } else m.from = pose;
      m.to = pose;
      m.at = now;
    }
    const p = blend(m.from!, m.to!, Math.min(1, (now - m.at) / 0.1));

    const cam = env.camera;
    const main = camera as THREE.PerspectiveCamera;
    const route = taxiInfo(s)?.route ?? null;
    gl.getDrawingBufferSize(size);
    const scale = Math.min(1, 1.25 / gl.getPixelRatio());
    const [w, h] = [Math.max(1, Math.round(size.x * scale)), Math.max(1, Math.round(size.y * scale))];
    main.updateMatrixWorld();
    // Drawn again only when something it shows moved (to the precision below).
    const k = key;
    let i = 0;
    const put = (v: number, scale: number) => {
      const r = Math.round(v * scale);
      if (k[i] !== r) changed = true;
      k[i++] = r;
    };
    let changed = lastAirport.current !== f.airport || drawn.current.env !== env || drawn.current.target !== target || drawn.current.dist !== drawDistance;
    lastAirport.current = f.airport;
    drawn.current = { env, target, dist: drawDistance };
    put(p.e, 1e2), put(p.n, 1e2), put(p.alt, 10), put(p.hdg, 1e3), put(p.pitch, 1e3), put(p.roll, 1e3);
    put(w, 1), put(h, 1), put(route?.length ?? -1, 1);
    for (const v of main.matrixWorld.elements) put(v, 1e5);
    for (const v of main.projectionMatrix.elements) put(v, 1e4);
    // Also drawn again every half second while nothing moves: a background picture that was lost (a GPU or
    // canvas reset left half the view black until the camera moved) comes back by itself.
    if (!changed && now - drawnAt.current < 0.5) return;
    drawnAt.current = now;
    if (target.width !== w || target.height !== h) target.setSize(w, h);

    // Attitude: first the heading, then pitch and roll.
    env.attitude.position.copy(registry.eye);
    env.level.rotation.y = rad(p.hdg);
    env.attitude.quaternion.setFromAxisAngle(Z, rad(-p.roll)).multiply(q.setFromAxisAngle(X, rad(p.pitch)));

    // Nearest airports first: they flatten the land, make the coast and are drawn.
    for (const a of env.airports) {
      const at = localEN(p, a.rw);
      a.x = -at.e;
      a.z = at.n;
      a.d = Math.hypot(at.e, at.n);
    }
    const near = env.airports.sort((a, b) => a.d - b.d);
    const r = currentRoute();
    const [dO, dD] = [r.origin, r.dest].map((x) => env.airports.find((a) => a.ap === x)?.d ?? 1e9);
    // Between the two airports the ground rises or falls gradually from one field elevation to the other.
    const ground = THREE.MathUtils.lerp(r.origin.elevFt, r.dest.elevFt, THREE.MathUtils.smoothstep(dO / (dO + dD + 1), 0.15, 0.85)) * FT;
    const wheels = registry.exteriorBox ? registry.eye.y - registry.exteriorBox.min.y : PROFILES[s.aircraft].eyeHeight;
    const eye = Math.max(0, f.onGround ? 0 : p.alt * FT - ground) + wheels;
    const u = env.land.uniforms;
    near.forEach((a, i) => {
      const show = a.d < drawDistance && i < AIRPORT_SLOTS;
      if (i < AIRPORT_SLOTS) {
        u.uAp.value[i].set(a.x, a.z, -Math.sin(rad(a.rw.hdg)), Math.cos(rad(a.rw.hdg)));
        u.uApX.value[i].copy(a.coast);
      }
      if (show && !a.model) {
        a.model = buildAirport(a.ap, a.rw, env.land, a.simple, a.dry);
        env.level.add(a.model.group);
      }
      const m = a.model;
      if (!m) return;
      m.group.visible = show;
      m.group.position.set(a.x, -eye, a.z);
      if (!show) return;
      const z = toRunway(a.rw, p).z;
      m.papi(320 - z, eye - 1);
      m.dim(a.d);
      const wanted = route && a.ap.ident === f.airport && runwayM(a.rw) === m.len ? route : null;
      if (a.guideKey !== wanted) {
        a.guideKey = wanted;
        m.guide(wanted);
      }
    });
    env.land.group.position.y = -eye;
    u.uEye.value = eye;
    const off = u.uOff.value as THREE.Vector2;
    off.set(wrap(-p.e, WORLD_TILE), wrap(p.n, WORLD_TILE));
    u.uFine.value.set(wrap(-p.e, 64), wrap(p.n, 64));
    biome(p.lat, p.lon, u.uBiome.value);
    const fog = 1 / (26000 + p.alt * FT * 3.2);
    u.uFog.value = fog;
    env.fog.density = fog;
    const base = CLOUD_BASE_M + ground;
    u.uCloud.value.set(CLOUD_BASE_M, 0, 0, 0);
    env.clouds.update(base - ground - eye);
    env.land.update();

    cam.fov = main.fov;
    cam.aspect = main.aspect;
    cam.zoom = main.zoom;
    cam.view = main.view;
    // The nearer plane moves out with the height: distant ridges need the depth precision.
    cam.near = THREE.MathUtils.clamp(eye * 0.25, 0.5, 150);
    cam.far = 250000;
    cam.updateProjectionMatrix();
    main.matrixWorld.decompose(cam.position, cam.quaternion, cam.scale);
    cam.updateMatrixWorld();

    // The post-processing composer turns autoClear off; without a clear the last picture's depth stays.
    const autoClear = gl.autoClear;
    const before = gl.getRenderTarget();
    gl.autoClear = true;
    gl.setRenderTarget(target);
    gl.render(env.world, cam);
    gl.setRenderTarget(before);
    gl.autoClear = autoClear;
  });

  return null;
}

const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
const q = new THREE.Quaternion();
const wrap = (v: number, m: number) => ((v % m) + m) % m;

function blend(a: Pose, b: Pose, t: number): Pose {
  const l = (k: keyof Pose) => a[k] + (b[k] - a[k]) * t;
  return { e: l('e'), n: l('n'), alt: l('alt'), lat: l('lat'), lon: l('lon'), pitch: l('pitch'), roll: lerpAngle(a.roll, b.roll, t), hdg: lerpAngle(a.hdg, b.hdg, t) };
}
