import { useEffect, useMemo, useRef } from 'react';
import { warmUp } from './warmUp';
import { animatedNodes, batchStatic, drawnAgain, shown as isShown, normalizeClip, setClipFraction, touch } from './staticBatch';
import { useTrainer } from '../store';
import { useModel } from './models';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { getSimState, power, type SimState } from '../sim/sim';
import { PROFILES } from '../aircraft';
import type { AircraftId } from '../config';
import { definitionOf } from '../aircraft/definitions';
import type { ExteriorConfig, LightKind } from './exteriorConfig';
import { registry } from './registry';
import { LiveryParts, useLivery } from './liveries';

/**
 * The aircraft exterior (fuselage, wings, engines, gear, control surfaces) from the flight model,
 * converted by `npm run setup-assets`. The simulator shows it around the interior as well
 * (model.cfg `withInterior_showExterior`), and both models share one coordinate frame, so it is
 * simply added to the scene. It is never clickable. Gear, flaps, speedbrakes and the engine fans
 * follow the simulator, and the exterior lights are drawn as glow sprites.
 */

const isWindshield = (name: string) => /^windshield$/i.test(name);

export function prepareExterior(root: THREE.Object3D, cfg: ExteriorConfig) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const firstMat = mesh.isMesh ? (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) : undefined;
    if (cfg.hidden(o.name, o.parent === root, firstMat?.name ?? '')) o.visible = false;
    if (!mesh.isMesh) return;
    mesh.raycast = () => {}; // clicks go to the cockpit only
    if (mesh.userData.exteriorReady) return;
    mesh.userData.exteriorReady = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats as THREE.MeshStandardMaterial[]) {
      const hints = (mat.userData?.hints ?? {}) as { invisible?: boolean; glass?: boolean; decal?: boolean };
      if (hints.invisible || mat.name === 'COLLISION' || mat.name === 'LOD6') mesh.visible = false;
      if (isWindshield(mat.name)) {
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

// ---------------------------------------------------------------- exterior lights

const LIGHT_LOOK: Record<LightKind, { color: string; size: number }> = {
  nav_red: { color: '#ff3b30', size: 0.5 },
  nav_green: { color: '#34ff6a', size: 0.5 },
  nav_white: { color: '#ffffff', size: 0.45 },
  beacon: { color: '#ff2a1a', size: 0.9 },
  strobe: { color: '#f4f8ff', size: 1.6 },
  landing: { color: '#fff4d6', size: 1.1 },
  taxi: { color: '#fff4d6', size: 0.8 },
  wing: { color: '#fff4d6', size: 0.75 },
  logo: { color: '#fff4d6', size: 0.65 },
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
  if (!power.lamps(s)) return false;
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
    case 'wing':
    case 'logo':
      return s.lights[kind];
  }
}

/**
 * The centres of the separate lenses of a light mesh: its vertices grouped by distance (a lens is a few cm
 * across, the lenses of one mesh metres apart, e.g. both wing tips).
 */
function lensCentres(geo: THREE.BufferGeometry, gap = 0.6): THREE.Vector3[] {
  const p = geo.getAttribute('position');
  if (!p?.count) return [new THREE.Vector3()];
  const groups: { first: THREE.Vector3; box: THREE.Box3 }[] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const g = groups.find((x) => x.first.distanceTo(v) < gap);
    if (g) g.box.expandByPoint(v);
    else groups.push({ first: v.clone(), box: new THREE.Box3(v.clone(), v.clone()) });
    if (groups.length > 8) break; // not lenses: one glow in the middle, as before
  }
  if (groups.length > 8) {
    if (!geo.boundingBox) geo.computeBoundingBox();
    return [geo.boundingBox!.getCenter(new THREE.Vector3())];
  }
  return groups.map((g) => g.box.getCenter(new THREE.Vector3()));
}

/** Soft shadow under the aircraft, only seen from outside on the ground. */
function makeGround(center: THREE.Vector3, groundY: number, span: number) {
  const g = new THREE.Group();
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
  shadow.scale.set(span, span, 1);
  shadow.position.set(center.x, groundY + 0.02, center.z);
  shadow.renderOrder = -1;
  g.add(shadow);
  g.traverse((o) => ((o as THREE.Mesh).raycast = () => {}));
  return g;
}

export function Exterior({ aircraft }: { aircraft: AircraftId }) {
  const cfg = definitionOf(aircraft).exterior;
  const profile = PROFILES[aircraft];
  const gltf = useModel(aircraft, 'exterior');
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const root = useThree((s) => s.scene);
  const scene = useMemo(() => {
    prepareExterior(gltf.scene, cfg);
    return gltf.scene;
  }, [gltf.scene, cfg]);
  useLivery(aircraft, scene);

  const mixer = useMemo(() => new THREE.AnimationMixer(scene), [scene]);
  const actions = useMemo(() => {
    const out = new Map<string, THREE.AnimationAction>();
    for (const clip of gltf.animations) {
      if (cfg.ignore?.test(clip.name)) continue;
      const a = mixer.clipAction(normalizeClip(clip));
      a.play();
      a.paused = true;
      out.set(clip.name, a);
    }
    return out;
  }, [gltf.animations, mixer, cfg]);
  useMemo(() => batchStatic(scene, animatedNodes(scene, [...actions.values()].map((a) => a.getClip()))), [scene, actions]);
  useEffect(() => {
    let stop = () => {};
    const t = setTimeout(() => (stop = warmUp(gl, root, camera)), 1000);
    return () => {
      clearTimeout(t);
      stop();
    };
  }, [gl, root, camera, scene]);
  const shown = useRef(new Map<string, number>());
  const spin = useRef(new Map<string, number>());

  // Aircraft bounds (gear down, as loaded) → ground height, centre and the exterior-view framing.
  const bounds = useMemo(() => {
    // Measured parked (gear down, on the ground) whatever the current lesson.
    const now = getSimState();
    const parked = cfg.anims({ ...now, gear: 'DOWN', flight: { ...now.flight, onGround: true } });
    for (const [name, a] of actions) {
      const goal = parked[name];
      const f = goal === undefined ? 0 : goal;
      setClipFraction(a, f);
    }
    mixer.update(0);
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && isShown(m)) box.expandByObject(m);
    });
    return box;
  }, [actions, mixer, scene, cfg]);
  useEffect(() => {
    registry.exteriorBox = bounds.clone();
    registry.exteriorRoot = scene;
    useTrainer.setState({ exteriorReady: true });
  }, [bounds, scene]);

  const ground = useMemo(() => makeGround(bounds.getCenter(new THREE.Vector3()), bounds.min.y, profile.span), [bounds, profile.span]);

  // Created in an effect (not a memo) so a StrictMode re-mount never leaves stale sprites attached.
  const sprites = useRef<{ kind: LightKind; sprite: THREE.Sprite }[]>([]);
  useEffect(() => {
    const tex = glowTexture();
    const out: { kind: LightKind; sprite: THREE.Sprite }[] = [];
    scene.traverse((o) => {
      const kind = cfg.lights[o.name];
      if (!kind) return;
      const look = LIGHT_LOOK[kind];
      // Mesh lights (A320, TBM) have their node at the model origin: put the glow on the lens itself, one per
      // lens (the TBM's wing strobes are one mesh with a lens at each tip: its middle is inside the cabin).
      const mesh = o as THREE.Mesh;
      const spots = mesh.isMesh ? lensCentres(mesh.geometry) : [new THREE.Vector3()];
      for (const at of spots) {
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: tex, color: look.color, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
        );
        sprite.scale.setScalar(look.size);
        sprite.visible = false;
        sprite.raycast = () => {};
        sprite.position.copy(at);
        o.add(sprite);
        drawnAgain(sprite);
        out.push({ kind, sprite });
      }
    });
    sprites.current = out;
    touch(scene);
    return () => {
      out.forEach((l) => {
        l.sprite.removeFromParent();
        l.sprite.material.dispose();
      });
      tex.dispose();
      sprites.current = [];
    };
  }, [scene, cfg]);

  const clipNodes = useMemo(
    () => new Map([...actions].map(([name, a]) => [name, [...animatedNodes(scene, [a.getClip()])]])),
    [scene, actions],
  );
  const movedNodes = useRef<THREE.Object3D[]>([]).current;
  const camPos = useRef(new THREE.Vector3()).current;
  useFrame(({ clock }, dt) => {
    const s = getSimState();
    const goal = cfg.anims(s);
    movedNodes.length = 0;
    for (const [name, g] of Object.entries(goal)) {
      const a = actions.get(name);
      if (!a) continue;
      const cur = shown.current.get(name);
      // Gear legs travel in ~6 s like the real thing; surfaces move quickly.
      const rate = cfg.isGear(name) ? dt / cfg.gearClipSeconds : dt * 1.5;
      const next = cur === undefined ? g : Math.abs(g - cur) <= rate ? g : cur + Math.sign(g - cur) * rate;
      if (next !== cur) {
        shown.current.set(name, next);
        setClipFraction(a, next);
        movedNodes.push(...clipNodes.get(name)!);
      }
    }
    for (const [name, rps] of Object.entries(cfg.spin(s))) {
      const a = actions.get(name);
      if (!a || rps <= 0) continue;
      const phase = ((spin.current.get(name) ?? 0) + rps * dt) % 1;
      spin.current.set(name, phase);
      a.time = phase * a.getClip().duration;
      movedNodes.push(...clipNodes.get(name)!);
    }
    if (movedNodes.length) {
      mixer.update(0);
      touch(scene, movedNodes);
    }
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
      <LiveryParts aircraft={aircraft} parent={scene} />
    </>
  );
}

