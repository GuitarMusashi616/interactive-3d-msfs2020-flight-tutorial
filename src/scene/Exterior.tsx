import { useEffect, useMemo, useRef } from 'react';
import { useGLTF } from '@react-three/drei';
import { isMobile } from '../mobile';
import { warmUp } from './warmUp';
import { animatedNodes, batchStatic, drawnAgain, shown as isShown, normalizeClip, setClipFraction, touch } from './staticBatch';
import { useTrainer } from '../store';
import { compactTextures } from './compactTextures';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { getSimState, power, type SimState } from '../sim/sim';
import { leverOf } from '../sim/state';
import { PROFILES } from '../aircraft';
import type { AircraftId } from '../config';
import { registry } from './registry';

/**
 * The aircraft exterior (fuselage, wings, engines, gear, control surfaces) from the flight model,
 * converted by `npm run setup-assets`. The simulator shows it around the interior as well
 * (model.cfg `withInterior_showExterior`), and both models share one coordinate frame, so it is
 * simply added to the scene. It is never clickable. Gear, flaps, speedbrakes and the engine fans
 * follow the simulator, and the exterior lights are drawn as glow sprites.
 */
type LightKind = 'nav_red' | 'nav_green' | 'nav_white' | 'beacon' | 'strobe' | 'landing' | 'taxi';

interface ExteriorConfig {
  /** Nodes / materials that are effects, frost overlays, ground-service props or blur variants. */
  hidden: (name: string, parentIsRoot: boolean, materialName: string) => boolean;
  /** Clip fractions from the simulator (animations: 0–100 % of travel; surfaces are neutral at 50 %). */
  anims: (s: SimState) => Record<string, number>;
  /** Spinning parts: clip → revolutions per second. */
  spin: (s: SimState) => Record<string, number>;
  /** Clips that are landing gear (slow travel). */
  isGear: (clip: string) => boolean;
  /** Seconds for a gear clip to run from 0 to 1. */
  gearClipSeconds: number;
  lights: Record<string, LightKind>;
  /** Clips left alone (not played), so their parts keep the pose they were modelled in. */
  ignore?: RegExp;
}

/** Wheel revolutions per second for a tyre of the given radius. */
const wheelRps = (s: SimState, r: number) => ((s.flight.onGround ? s.flight.gs : 0) * 0.5144) / (2 * Math.PI * r);

const CJ4_EXT: ExteriorConfig = {
  // The wands of the (removed) ground marshaller are root-level *_ARM nodes; the gear has its own *_ARM02.
  hidden: (name, atRoot) => /FROST|^FX_|DRONE_COLLISION|^GROUND_|_Turbine_(Slow|Blurred)_/.test(name) || (atRoot && /^[LR]_ARM\d/.test(name)),
  anims: (s) => {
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
      HANDLING_Elevator: 0.5 + s.input.pitch / 80,
      HANDLING_Aileron_L: 0.5 - s.input.roll / 80,
      HANDLING_Aileron_R: 0.5 + s.input.roll / 80,
      HANDLING_Rudder: 0.5 + s.input.yaw / 130,
      HANDLING_AileronTrim: 0.5,
      HANDLING_ElevatorTrim: 0.5,
      HANDLING_RudderTrim: 0.5,
      GEAR_Steering: 0.5 + s.input.yaw / 130,
    };
  },
  spin: (s) => {
    const wheel = wheelRps(s, 0.275);
    return {
      ENGINE_Turbine_1: s.eng[0].n1 * 0.06,
      ENGINE_Turbine_2: s.eng[1].n1 * 0.06,
      GEAR_Left_Tire: wheel,
      GEAR_Right_Tire: wheel,
      GEAR_Center_Tire: wheel * 1.4,
    };
  },
  isGear: (n) => n.startsWith('GEAR_') && !n.endsWith('_Tire') && n !== 'GEAR_Steering',
  gearClipSeconds: 6,
  lights: {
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
  },
};

/** A320 flap / slat surface angles per lever position 0, 1, 2, 3, FULL (1 = slats only on the ground… shown as 1+F). */
const AB_FLAP = [0, 10, 15, 20, 40];
const AB_SLAT = [0, 18, 22, 22, 27];

const A320_EXT: ExteriorConfig = {
  // Also hidden: the skinned outboard slats (+ their decals) and main-gear hydraulic lines, whose
  // skeletons pose them metres away from the wing / gear in three.js.
  hidden: (name, _root, mat) =>
    /Frost|FROST|^GSE_|^GPU_BODY|GPU_CONNECTED|_(Fast|Slow)$|Slat_Outboard_SKINNED|Decal_Slat_Outboard|^MLG_Lines_/.test(name) || mat === 'FROST' || mat === 'Fast' || mat === 'Slow' || mat === 'GSE_CHOCKS_CONES' || mat === 'GPU_GSE',
  anims: (s) => {
    // Gear clips: 0 retracted, 0.5 extended, 1 strut fully compressed (weight on wheels ≈ 0.85).
    const gear = s.gear === 'DOWN' ? (s.flight.onGround ? 0.85 : 0.5) : 0;
    const f = Math.max(0, Math.min(4, Math.round(s.flaps)));
    const spoiler = s.ab.spoilersUp ? 1 : s.speedbrake ? 0.5 : 0;
    const out: Record<string, number> = {
      Gear_0: gear,
      Gear_1: gear,
      Gear_2: gear,
      Gear_0_Doors: s.gear === 'DOWN' ? 1 : 0,
      Gear_1_Doors: s.gear === 'DOWN' ? 1 : 0,
      Gear_2_Doors: s.gear === 'DOWN' ? 1 : 0,
      // Wing flex: 0.5 = unloaded; drooping a little on the ground, lifting a little in flight.
      WingFlex_Left: s.flight.onGround ? 0.46 : 0.56,
      WingFlex_Right: s.flight.onGround ? 0.46 : 0.56,
      Gear_0_Steer: 0.5 + s.input.yaw / 150,
      Flaps: AB_FLAP[f] / 40,
      Slats: AB_SLAT[f] / 27,
      Aileron_Left: 0.5 - s.input.roll / 80,
      Aileron_Right: 0.5 + s.input.roll / 80,
      Elevator_Left: 0.5 + s.input.pitch / 80,
      Elevator_Right: 0.5 + s.input.pitch / 80,
      Rudder: 0.5 + s.input.yaw / 130,
      THS: 0.5,
      ENG1_REV: s.throttle[0] < 1 && s.flight.onGround ? 1 : 0,
      ENG2_REV: s.throttle[1] < 1 && s.flight.onGround ? 1 : 0,
      Landing_Light_Left: s.ab.land > 0 ? 1 : 0,
      Landing_Light_Right: s.ab.land > 0 ? 1 : 0,
    };
    for (let i = 1; i <= 5; i++) {
      // Speed brakes use spoilers 2–4; all five extend as ground spoilers.
      const v = s.ab.spoilersUp ? 1 : i >= 2 && i <= 4 ? spoiler : 0;
      out[`Spoiler_${i}L`] = v;
      out[`Spoiler_${i}R`] = v;
    }
    return out;
  },
  spin: (s) => {
    const wheel = wheelRps(s, 0.57);
    return {
      ENG1_N1: s.eng[0].n1 * 0.05,
      ENG2_N1: s.eng[1].n1 * 0.05,
      ENG1_N2: s.eng[0].n2 * 0.08,
      ENG2_N2: s.eng[1].n2 * 0.08,
      Gear_0_Wheels: wheelRps(s, 0.38),
      Gear_1_Wheels: wheel,
      Gear_2_Wheels: wheel,
    };
  },
  isGear: (n) => /^Gear_\d(_Doors)?$/.test(n),
  gearClipSeconds: 12, // half the clip (≈ 6 s) is the extension, the rest the strut compression
  lights: {
    LIGHT_NAV_LEFT_1: 'nav_red',
    LIGHT_NAV_RIGHT_1: 'nav_green',
    LIGHTS_TAIL_POSITION_LEFT: 'nav_white',
    LIGHTS_BEACON_TOP: 'beacon',
    LIGHTS_BEACON_BOTTOM: 'beacon',
    LIGHT_STROBE_LEFT_OUT: 'strobe',
    LIGHT_STROBE_RIGHT_OUT: 'strobe',
    LIGHT_TAIL_STROBE: 'strobe',
    LIGHT_LANDING_Left: 'landing',
    LIGHT_LANDING_Right: 'landing',
    LIGHT_TAXI_FRONT: 'taxi',
    LIGHT_LANDING_FRONT: 'taxi',
  },
};

/** A380 flap / slat travel (fraction of the clip) per lever position 0, 1, 2, 3, FULL. */
const A380_FLAP = [0, 0.24, 0.52, 0.79, 1];
const A380_SLAT = [0, 0.87, 0.87, 1, 1];

const A380_EXT: ExteriorConfig = {
  hidden: (name, _root, mat) => /FROST|Frost|^GSE_|_BLUR|_blur|^rat_blur/.test(name) || mat === 'FROST',
  anims: (s) => {
    // Main gear clips: 0 retracted, 0.5 down and locked, then the strut compression (weight on wheels).
    const down = s.gear === 'DOWN';
    const main = down ? (s.flight.onGround ? 0.78 : 0.5) : 0;
    const f = Math.max(0, Math.min(4, Math.round(s.flaps)));
    const speedbrake = s.ab.spoilersUp ? 1 : s.speedbrake ? 0.5 : 0;
    const rev = (i: number) => (leverOf(s, i) < 1 && s.flight.onGround ? 1 : 0);
    const out: Record<string, number> = {
      c_gear: down ? 1 : 0,
      c_gear_comp: down && s.flight.onGround ? 0.5 : 0,
      c_gear_door1: down ? 1 : 0,
      l_w_gear: main,
      r_w_gear: main,
      l_b_gear: main,
      r_b_gear: main,
      c_wheel: 0.5 + s.input.yaw / 150,
      l_flap_percent_key: A380_FLAP[f],
      r_flap_percent_key: A380_FLAP[f],
      l_slat_percent_key: A380_SLAT[f],
      r_slat_percent_key: A380_SLAT[f],
      upper_rudder_percent_key: 0.5 + s.input.yaw / 130,
      lower_rudder_percent_key: 0.5 + s.input.yaw / 130,
      thrust_rev_1: rev(1),
      thrust_rev_2: rev(2),
    };
    for (let i = 1; i <= 3; i++) {
      out[`l_aileron${i}_percent_key`] = 0.5 + s.input.roll / 80;
      out[`r_aileron${i}_percent_key`] = 0.5 - s.input.roll / 80;
    }
    for (let i = 1; i <= 8; i++) {
      // Speed brakes use the middle spoilers; all eight extend as ground spoilers.
      const v = s.ab.spoilersUp ? 1 : i >= 3 && i <= 6 ? speedbrake : 0;
      out[`l_spoiler${i}_key`] = v;
      out[`r_spoiler${i}_key`] = v;
    }
    return out;
  },
  spin: (s) => {
    const wheel = wheelRps(s, 0.68);
    const out: Record<string, number> = {
      c_tire_anim_LH: wheelRps(s, 0.6),
      c_tire_anim_RH: wheelRps(s, 0.6),
    };
    for (const k of ['l_tire_key', 'b_tire_key', 'll_tire_key', 'lr_tire_key', 'rl_tire_key', 'rr_tire_key']) out[k] = wheel;
    s.eng.forEach((e, i) => (out[`N1_${i + 1}_anim`] = e.n1 * 0.035));
    return out;
  },
  isGear: (n) => /^(c_gear|c_gear_door1|[lr]_[wb]_gear)$/.test(n),
  gearClipSeconds: 12,
  lights: {
    LIGHT_ASOBO_NavigationRed: 'nav_red',
    LIGHT_ASOBO_NavigationGreen: 'nav_green',
    LIGHT_ASOBO_NavigationTail: 'nav_white',
    LIGHT_ASOBO_BeaconTop: 'beacon',
    LIGHT_ASOBO_BeaconBelly: 'beacon',
    LIGHT_ASOBO_StrobeWingLeftOuter: 'strobe',
    LIGHT_ASOBO_StrobeWingRightOuter: 'strobe',
    LIGHT_ASOBO_StrobeTail: 'strobe',
    LIGHT_ASOBO_LAND_1_LH: 'landing',
    LIGHT_ASOBO_LAND_1_RH: 'landing',
    LIGHT_ASOBO_LAND_2_LH: 'landing',
    LIGHT_ASOBO_LAND_2_RH: 'landing',
    LIGHT_ASOBO_TAKEOFF_1: 'taxi',
    LIGHT_ASOBO_TURNOFF_LH: 'taxi',
    LIGHT_ASOBO_TURNOFF_RH: 'taxi',
  },
  // Wing / tail flex, wobble and the elevators move bones of skins that are baked static here.
  ignore: /flex|WOBBLE|elevator|trimtab|outflow|RAT|rat_|bws|SSP_ANGLE|ANIM_DOOR|door_cargo|gear_tilt|blg_inner_door|body_gear_door|wing_gear_door/,
};

const EXTERIORS: Record<AircraftId, ExteriorConfig> = { cj4: CJ4_EXT, a320: A320_EXT, a380: A380_EXT };

const isWindshield = (name: string) => /^windshield$/i.test(name);

function prepareExterior(root: THREE.Object3D, cfg: ExteriorConfig) {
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
      return s.lights.taxi;
  }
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
  const cfg = EXTERIORS[aircraft];
  const profile = PROFILES[aircraft];
  const gltf = useGLTF(`${import.meta.env.BASE_URL}assets-local/${profile.assets}/exterior.gltf?v=${encodeURIComponent(registry.version)}`, undefined, undefined, isMobile() ? compactTextures(aircraft) : undefined);
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const root = useThree((s) => s.scene);
  const scene = useMemo(() => {
    prepareExterior(gltf.scene, cfg);
    return gltf.scene;
  }, [gltf.scene, cfg]);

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
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, color: look.color, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      );
      sprite.scale.setScalar(look.size);
      sprite.visible = false;
      sprite.raycast = () => {};
      // Mesh lights (A320) have their node at the model origin: put the glow on the lens itself.
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        mesh.geometry.boundingBox!.getCenter(sprite.position);
      }
      o.add(sprite);
      drawnAgain(sprite);
      out.push({ kind, sprite });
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
    </>
  );
}

