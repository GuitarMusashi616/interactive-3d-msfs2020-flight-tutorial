import { useEffect, useMemo, useRef } from 'react';
import { useGLTF } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { getSimState, type SimState } from '../sim/sim';
import { registry } from './registry';

/**
 * The CJ4 exterior (fuselage, wings, engines, gear, control surfaces) from the MSFS model
 * `CJ4_LOD00.gltf`, converted by `npm run setup-assets`. MSFS shows it around the interior as well
 * (model.cfg `withInterior_showExterior`), and both models share one coordinate frame, so it is
 * simply added to the scene. It is never clickable. Gear, flaps, speedbrakes and the engine fans
 * follow the simulator, and the exterior lights are drawn as glow sprites.
 */
const EXTERIOR_URL = '/assets-local/cj4/exterior.gltf';

/** Nodes that are MSFS effects, frost overlays, ground-service props or motion-blur variants. */
const HIDDEN_RE = /FROST|^FX_|DRONE_COLLISION|^GROUND_|_Turbine_(Slow|Blurred)_/;

/** Root-level parts of the (removed) ground marshaller: the two wands. The gear has its own *_ARM02. */
const MARSHALLER_RE = /^[LR]_ARM\d/;

function prepareExterior(root: THREE.Object3D) {
  root.traverse((o) => {
    if (HIDDEN_RE.test(o.name) || (o.parent === root && MARSHALLER_RE.test(o.name))) o.visible = false;
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.raycast = () => {}; // clicks go to the cockpit only
    if (mesh.userData.exteriorReady) return;
    mesh.userData.exteriorReady = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats as THREE.MeshStandardMaterial[]) {
      const hints = (mat.userData?.msfs ?? {}) as { invisible?: boolean; glass?: boolean; decal?: boolean };
      if (hints.invisible || mat.name === 'COLLISION' || mat.name === 'LOD6') mesh.visible = false;
      if (mat.name === 'WINDSHIELD') {
        // Tinted from outside; culled from inside so the cockpit's own glass is the only layer.
        mat.transparent = true;
        mat.depthWrite = false;
        mat.side = THREE.FrontSide;
        mat.color.set('#1b2633');
        mat.opacity = 0.55;
        mat.roughness = 0.05;
        mat.metalness = 0.6;
      }
      if (hints.decal) {
        // Livery / text / rivet layers sit on the skin: draw them on top without z-fighting.
        mat.depthWrite = false;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -2;
        mat.polygonOffsetUnits = -2;
      }
    }
  });
}

/** Clip fractions from the simulator (MSFS anims: 0–100 % of travel; surfaces are neutral at 50 %). */
function animFractions(s: SimState): Record<string, number> {
  const gear = s.gear === 'DOWN' ? 1 : 0;
  const spoiler = s.speedbrake ? 1 : 0;
  return {
    GEAR_Left: gear,
    GEAR_Right: gear,
    GEAR_Center: gear,
    HANDLING_Flaps_L: s.flaps / 35,
    HANDLING_Flaps_R: s.flaps / 35,
    HANDLING_Spoilers_l: spoiler,
    HANDLING_Spoilers_r: spoiler,
    HANDLING_Spoilers_Ground: spoiler,
    HANDLING_Elevator: 0.5,
    HANDLING_Aileron_L: 0.5,
    HANDLING_Aileron_R: 0.5,
    HANDLING_Rudder: 0.5,
    HANDLING_AileronTrim: 0.5,
    HANDLING_ElevatorTrim: 0.5,
    HANDLING_RudderTrim: 0.5,
    GEAR_Steering: 0.5,
  };
}

/** Spinning parts: clip → revolutions per second from the simulator. */
function spinRates(s: SimState): Record<string, number> {
  const wheel = (s.flight.onGround ? s.flight.gs : 0) * 0.5144 / (Math.PI * 0.55); // ~0.55 m tyres
  return {
    ENGINE_Turbine_1: s.eng[0].n1 * 0.06,
    ENGINE_Turbine_2: s.eng[1].n1 * 0.06,
    GEAR_Left_Tire: wheel,
    GEAR_Right_Tire: wheel,
    GEAR_Center_Tire: wheel * 1.4,
  };
}

// ---------------------------------------------------------------- exterior lights

type LightKind = 'nav_red' | 'nav_green' | 'nav_white' | 'beacon' | 'strobe' | 'landing' | 'taxi';
const LIGHTS: Record<string, LightKind> = {
  LIGHT_ASOBO_NavigationLeft_POS: 'nav_red',
  LIGHT_ASOBO_NavigationRight_POS: 'nav_green',
  LIGHT_ASOBO_NavigationTail_POS: 'nav_white',
  LIGHT_ASOBO_BeaconTop_POS: 'beacon',
  LIGHT_ASOBO_StrobeLeft_POS: 'strobe',
  LIGHT_ASOBO_StrobeRight_POS: 'strobe',
  LIGHT_ASOBO_LandingLeft_POS: 'landing',
  LIGHT_ASOBO_LandingRight_POS: 'landing',
  LIGHT_ASOBO_TaxiLeft_POS: 'taxi',
  LIGHT_ASOBO_TaxiRight_POS: 'taxi',
};
const LIGHT_LOOK: Record<LightKind, { color: string; size: number }> = {
  nav_red: { color: '#ff3b30', size: 0.5 },
  nav_green: { color: '#34ff6a', size: 0.5 },
  nav_white: { color: '#ffffff', size: 0.45 },
  beacon: { color: '#ff2a1a', size: 0.9 },
  strobe: { color: '#f4f8ff', size: 1.6 },
  landing: { color: '#fff4d6', size: 1.1 },
  taxi: { color: '#fff4d6', size: 0.8 },
};

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function lightOn(kind: LightKind, s: SimState, t: number): boolean {
  if (s.elec.battery === 'OFF') return false;
  switch (kind) {
    case 'nav_red':
    case 'nav_green':
    case 'nav_white':
      return s.lights.nav;
    case 'beacon':
      return s.lights.beacon && t % 1.2 < 0.15;
    case 'strobe': {
      const p = t % 1.3; // double flash
      return s.lights.strobe && (p < 0.05 || (p > 0.12 && p < 0.17));
    }
    case 'landing':
      return s.lights.landing;
    case 'taxi':
      return s.lights.taxi;
  }
}

/** Soft blob shadow + a patch of apron under the aircraft, only seen from outside on the ground. */
function makeGround(center: THREE.Vector3, groundY: number) {
  const g = new THREE.Group();
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, 'rgba(120,122,124,1)');
  grad.addColorStop(0.6, 'rgba(120,122,124,0.95)');
  grad.addColorStop(1, 'rgba(120,122,124,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const apronTex = new THREE.CanvasTexture(c);
  apronTex.colorSpace = THREE.SRGBColorSpace;
  const apron = new THREE.Mesh(
    new THREE.CircleGeometry(45, 48),
    new THREE.MeshBasicMaterial({ map: apronTex, transparent: true, depthWrite: false, toneMapped: false }),
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(center.x, groundY, center.z);
  apron.renderOrder = -2;
  g.add(apron);

  const s = document.createElement('canvas');
  s.width = s.height = 128;
  const sctx = s.getContext('2d')!;
  const sg = sctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  sg.addColorStop(0, 'rgba(0,0,0,0.55)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  sctx.fillStyle = sg;
  sctx.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(s), transparent: true, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(15.5, 15.5, 1); // wingspan ≈ 15.5 m
  shadow.position.set(center.x, groundY + 0.02, center.z);
  shadow.renderOrder = -1;
  g.add(shadow);
  g.traverse((o) => ((o as THREE.Mesh).raycast = () => {}));
  return g;
}

export function Exterior() {
  const gltf = useGLTF(`${EXTERIOR_URL}?v=${encodeURIComponent(registry.version)}`);
  const camera = useThree((s) => s.camera);
  const scene = useMemo(() => {
    prepareExterior(gltf.scene);
    return gltf.scene;
  }, [gltf.scene]);

  const mixer = useMemo(() => new THREE.AnimationMixer(scene), [scene]);
  const actions = useMemo(() => {
    const out = new Map<string, THREE.AnimationAction>();
    for (const clip of gltf.animations) {
      const a = mixer.clipAction(clip);
      a.play();
      a.paused = true;
      out.set(clip.name, a);
    }
    return out;
  }, [gltf.animations, mixer]);
  const shown = useRef(new Map<string, number>());
  const spin = useRef(new Map<string, number>());

  // Aircraft bounds (gear down, as loaded) → ground height, centre and the exterior-view framing.
  const bounds = useMemo(() => {
    for (const [name, a] of actions) {
      const f = name.startsWith('GEAR_') && !name.endsWith('_Tire') && name !== 'GEAR_Steering' ? 1 : 0.5;
      a.time = f * a.getClip().duration;
    }
    mixer.update(0);
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && isShown(m)) box.expandByObject(m);
    });
    return box;
  }, [actions, mixer, scene]);
  useEffect(() => {
    registry.exteriorBox = bounds.clone();
    registry.exteriorRoot = scene;
  }, [bounds, scene]);

  const ground = useMemo(() => makeGround(bounds.getCenter(new THREE.Vector3()), bounds.min.y), [bounds]);

  // Created in an effect (not a memo) so a StrictMode re-mount never leaves stale sprites attached.
  const sprites = useRef<{ kind: LightKind; sprite: THREE.Sprite }[]>([]);
  useEffect(() => {
    const tex = glowTexture();
    const out: { kind: LightKind; sprite: THREE.Sprite }[] = [];
    scene.traverse((o) => {
      const kind = LIGHTS[o.name];
      if (!kind) return;
      const look = LIGHT_LOOK[kind];
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, color: look.color, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      );
      sprite.scale.setScalar(look.size);
      sprite.visible = false;
      sprite.raycast = () => {};
      o.add(sprite);
      out.push({ kind, sprite });
    });
    sprites.current = out;
    return () => {
      out.forEach((l) => {
        l.sprite.removeFromParent();
        l.sprite.material.dispose();
      });
      tex.dispose();
      sprites.current = [];
    };
  }, [scene]);

  const camPos = useRef(new THREE.Vector3()).current;
  useFrame(({ clock }, dt) => {
    const s = getSimState();
    const goal = animFractions(s);
    let changed = false;
    for (const [name, g] of Object.entries(goal)) {
      const a = actions.get(name);
      if (!a) continue;
      const cur = shown.current.get(name);
      // Gear legs travel in ~6 s like the real thing; surfaces move quickly.
      const rate = name.startsWith('GEAR_') ? dt / 6 : dt * 1.5;
      const next = cur === undefined ? g : Math.abs(g - cur) <= rate ? g : cur + Math.sign(g - cur) * rate;
      if (next !== cur) {
        shown.current.set(name, next);
        a.time = Math.min(next, 0.9999) * a.getClip().duration;
        changed = true;
      }
    }
    for (const [name, rps] of Object.entries(spinRates(s))) {
      const a = actions.get(name);
      if (!a || rps <= 0) continue;
      const phase = ((spin.current.get(name) ?? 0) + rps * dt) % 1;
      spin.current.set(name, phase);
      a.time = phase * a.getClip().duration;
      changed = true;
    }
    if (changed) mixer.update(0);
    const t = clock.elapsedTime;
    for (const l of sprites.current) l.sprite.visible = lightOn(l.kind, s, t);
    // The apron patch is only for views from outside: from the cockpit it would cover the runway.
    camera.getWorldPosition(camPos);
    ground.visible = s.flight.onGround && !bounds.containsPoint(camPos);
  });

  return (
    <>
      <primitive object={scene} />
      <primitive object={ground} />
    </>
  );
}

function isShown(o: THREE.Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}
