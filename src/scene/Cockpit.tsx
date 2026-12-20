import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { useTrainer, yokeNeeded } from '../store';
import { getSimState, power, useSim } from '../sim/sim';
import { PROFILES } from '../aircraft';
import { yokeNode, type CockpitConfig } from './cockpitConfig';
import { definitionOf } from '../aircraft/definitions';
import { gltfName, indexModel, registry } from './registry';
import { useModel } from './models';
import { useLivery } from './liveries';
import { animatedNodes, batchStatic, PICK_LAYER, normalizeClip, setClipFraction, touch } from './staticBatch';
import { buildPickTrees } from './fastPick';
import { warmUp } from './warmUp';
import { pickControl, wheelNotches } from './pick';
import { isAdjustable } from '../ui/controlPad';
import { buzz, isMobile, useTouch } from '../mobile';
import { currentStep, isMapControl } from '../store';
import { NODE_TO_CONTROL } from '../data/schema';
import type { AircraftId } from '../config';

interface MaterialHints {
  invisible?: boolean;
  glass?: boolean;
  decal?: boolean;
}

const isWindshield = (mat: THREE.Material) =>
  mat.name === 'WINDSHIELD' || (mat.userData as { ASOBO_material_code?: string }).ASOBO_material_code === 'Windshield';

/** The node or one of its parents is a control's. */
function ofControl(o: THREE.Object3D | null): boolean {
  for (; o; o = o.parent) if (NODE_TO_CONTROL.has(o.name) || NODE_TO_CONTROL.has(gltfName(o) ?? '')) return true;
  return false;
}

function prepareMaterials(root: THREE.Object3D, cfg: CockpitConfig) {
  const unlit = new Map<THREE.Material, THREE.Material>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (cfg.hidden(o.name, o.parent?.name ?? '')) {
      o.visible = false;
      return;
    }
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      const hints = (mat.userData?.hints ?? {}) as MaterialHints;
      // Collision shells that belong to no control (the TBM's PANEL_COLLISION over its autopilot keys) are
      // neither drawn nor clicked. Those of a control (a yoke, the CJ4's VS wheel) are its click area.
      if (/^collision/i.test(mat.name) && !cfg.hitboxNodes.has(mesh.name) && !ofControl(mesh)) {
        mesh.visible = false;
        continue;
      }
      if (hints.invisible) {
        // Invisible click areas (e.g. the yoke-hider base) stay clickable.
        if (cfg.hitboxNodes.has(mesh.name)) mesh.userData.hitbox = true;
        else mesh.visible = false;
      }
      if (hints.glass) {
        mat.transparent = true;
        mat.depthWrite = false;
        (mat as THREE.MeshStandardMaterial).opacity = Math.min((mat as THREE.MeshStandardMaterial).opacity, 0.18);
      }
      if (isWindshield(mat)) {
        mat.transparent = true;
        mat.depthWrite = false;
        (mat as THREE.MeshStandardMaterial).opacity = 0.1;
      }
      if (hints.decal) mat.depthWrite = false;
    }
    if (mesh.userData.hitbox) {
      mesh.material = new THREE.MeshBasicMaterial({ visible: false });
      mesh.userData.originalMaterial = mesh.material;
      return;
    }
    const first = mats[0];
    if (first && !cfg.lamps[mesh.name] && cfg.unlitLegend?.(mesh.name, first) && !Array.isArray(mesh.material)) {
      let dark = unlit.get(first);
      if (!dark) {
        dark = first.clone();
        (dark as THREE.MeshStandardMaterial).emissiveIntensity = 0;
        unlit.set(first, dark);
      }
      mesh.material = dark;
    }
    const screen = first ? cfg.screen(mesh, first) : undefined;
    if (screen === null) mesh.visible = false;
    else if (screen) mesh.material = screen;
    mesh.userData.originalMaterial = mesh.material;
  });
}

const LAMP_ON = 2.2;
/** ANN LT DIM: the lamps at this fraction of full brightness. */
const LAMP_DIM = 0.4;

/**
 * Panel backlighting: the materials that glow by themselves (an emissive map, not a button lamp or a
 * screen) follow the integral lighting knob and electrical power. Their model value is the knob's
 * default position (0.8).
 */
function backlitMaterials(root: THREE.Object3D) {
  const out = new Map<THREE.MeshStandardMaterial, number>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.lampMaterial) return;
    for (const m of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[]) {
      if (!m.emissiveMap || !(m.emissiveIntensity > 0) || out.has(m)) continue;
      out.set(m, m.userData.baseEmissive ?? (m.userData.baseEmissive = m.emissiveIntensity));
    }
  });
  return out;
}

/** Dome and flood lights: two warm point lights in the cockpit, driven by their selector / knobs. */
function interiorLights(eye: THREE.Vector3) {
  const dome = new THREE.PointLight('#ffe2b8', 0, 0, 2);
  dome.position.set(0, eye.y + 0.55, eye.z - 0.25);
  const flood = new THREE.PointLight('#ffd9a8', 0, 0, 2);
  flood.position.set(0, eye.y - 0.2, eye.z + 0.55);
  for (const l of [dome, flood]) {
    l.layers.enableAll();
    l.raycast = () => {};
  }
  return { dome, flood };
}

/**
 * Button lamps: the `*_SEQ1` / `*_SEQ2` decal meshes carry the lit legend in an emissive map. In
 * In the simulator their emissive is driven by the cockpit XML; here every lamp mesh gets its own copy of the
 * (shared) material with a white emissive tint whose intensity follows the simulator.
 */
function prepareLamps(root: THREE.Object3D, lamps: CockpitConfig['lamps']) {
  const out: { node: string; mat: THREE.MeshStandardMaterial }[] = [];
  root.traverse((o) => {
    if (!lamps[o.name]) return;
    // A lamp mesh lights itself only (a button body must not light its legend decal child); a lamp
    // group lights every mesh in it.
    const meshes: THREE.Object3D[] = [];
    if ((o as THREE.Mesh).isMesh) meshes.push(o);
    else o.traverse((m) => void meshes.push(m));
    meshes.forEach((m) => {
      const mesh = m as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      // Idempotent: React (StrictMode) may run this twice on the same cached glTF scene.
      let mat = mesh.userData.lampMaterial as THREE.MeshStandardMaterial | undefined;
      if (!mat) {
        mat = (mesh.material as THREE.MeshStandardMaterial).clone();
        mat.emissive.set(0xffffff);
        mat.emissiveIntensity = 0;
        mesh.userData.lampMaterial = mat;
      }
      mesh.material = mat;
      mesh.userData.originalMaterial = mat;
      out.push({ node: o.name, mat });
    });
  });
  return out;
}

/** The control under the pointer (see pick.ts). */
function pick(e: ThreeEvent<PointerEvent | MouseEvent | WheelEvent>, touch = false) {
  const r = (e.nativeEvent.target as HTMLElement).getBoundingClientRect();
  const info = pickControl(e.intersections, e.nativeEvent.clientX - r.left, e.nativeEvent.clientY - r.top, e.camera, r.width, r.height, touch);
  if (info && !useTrainer.getState().inspector && /^cdu\.(screen|[lr][1-6])$/.test(info.controlId ?? '')) {
    const s = getSimState();
    const hit = definitionOf(s.aircraft).displays.cduHit;
    if (hit) {
      const uv = e.intersections.find(i => i.object.name === 'SCREEN_DU_MFDL')?.uv;
      if (uv) {
        const key = hit(s, uv.x, uv.y);
        return { ...info, controlId: key ? 'cdu.' + key.toLowerCase() : 'cdu.screen' };
      }
    }
  }
  return info;
}


export function Cockpit({ aircraft }: { aircraft: AircraftId }) {
  const cfg = definitionOf(aircraft).cockpit;
  const mobile = isMobile();
  const gltf = useModel(aircraft, 'cockpit');
  const setModelStatus = useTrainer((s) => s.setModelStatus);
  const click = useTrainer((s) => s.click);
  const wheel = useTrainer((s) => s.wheel);
  const setHovered = useTrainer((s) => s.setHovered);
  const setHoverControl = useTrainer((s) => s.setHoverControl);
  const wheelStreak = useRef({ id: '', t: 0, n: 0 });

  const extraNodes = useRef<string[]>([]);
  const scene = useMemo(() => {
    extraNodes.current = cfg.addParts?.(gltf.scene) ?? [];
    prepareMaterials(gltf.scene, cfg);
    return gltf.scene;
  }, [gltf.scene, cfg]);
  const lamps = useMemo(() => prepareLamps(scene, cfg.lamps), [scene, cfg]);
  useLivery(aircraft, scene);
  // After the lamps: their materials are their own copies, left out.
  const backlit = useMemo(() => (lamps.length >= 0 ? backlitMaterials(scene) : new Map()), [scene, lamps]);
  const lightsIn = useMemo(() => interiorLights(registry.eye), [scene]);
  useEffect(() => {
    scene.add(lightsIn.dome, lightsIn.flood);
    return () => void scene.remove(lightsIn.dome, lightsIn.flood);
  }, [scene, lightsIn]);
  const backlight = useRef(-1);

  // One paused action per driven clip; its time is set from the sim every frame.
  const mixer = useMemo(() => new THREE.AnimationMixer(scene), [scene]);
  const actions = useMemo(() => {
    const out = new Map<string, THREE.AnimationAction>();
    const wanted = Object.keys(cfg.anims(getSimState()));
    for (const clip of [...gltf.animations, ...(cfg.extraClips?.(scene) ?? [])]) {
      if (!wanted.includes(clip.name)) continue;
      const a = mixer.clipAction(normalizeClip(clip));
      a.play();
      a.paused = true;
      out.set(clip.name, a);
    }
    return out;
  }, [gltf.animations, mixer, cfg, scene]);
  const shown = useRef(new Map<string, number>());
  // The nodes each clip moves: only their matrices are recomputed when it changes.
  const clipNodes = useMemo(
    () => new Map([...actions].map(([name, a]) => [name, [...animatedNodes(scene, [a.getClip()])]])),
    [scene, actions],
  );
  const movedNodes = useRef<THREE.Object3D[]>([]).current;

  // Draw everything that cannot move as a few merged meshes; clicks still hit the original parts.
  useMemo(() => {
    const moving = animatedNodes(scene, [...actions.values()].map((a) => a.getClip()));
    for (const n of cfg.dynamicNodes ?? []) {
      const o = scene.getObjectByName(n);
      if (o) moving.add(o);
    }
    batchStatic(scene, moving);
  }, [scene, actions, cfg]);
  const raycaster = useThree((s) => s.raycaster);
  const gl = useThree((s) => s.gl);
  const root = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  // Once the first frames are out (the environment map exists: it is part of each shader's set-up).
  useEffect(() => {
    let stop = () => {};
    const t = setTimeout(() => (stop = warmUp(gl, root, camera)), 1500);
    return () => {
      clearTimeout(t);
      stop();
    };
  }, [gl, root, camera, scene]);
  useEffect(() => {
    raycaster.layers.enable(PICK_LAYER);
    // Parts cut off by the camera's near plane (leaning past the yoke) are not seen: don't click them.
    raycaster.near = 0.02;
  }, [raycaster]);
  // Touch has no hover, so the odd slow ray cast is not worth the memory there.
  useEffect(() => (mobile ? undefined : buildPickTrees(scene)), [scene, mobile]);

  useEffect(() => {
    const names = ((gltf.parser.json as { nodes: { name?: string }[] }).nodes ?? []).map((n) => n.name ?? '').concat(extraNodes.current);
    const missing = indexModel(scene, names);
    if (missing.length) console.warn('[controls] nodes not found in model:', missing);
    registry.anims = shown.current;
    setModelStatus('ready', missing);
  }, [scene, gltf.parser, setModelStatus]);

  // The clips and lamps follow the sim state alone: while it is the same object and nothing is still
  // gliding or fading, there is nothing to do.
  const idle = useMemo(() => ({ stamp: null as object | null, settled: false }), [actions, lamps]);
  useFrame((_, dt) => {
    const s = getSimState();
    const stamp = useSim.getState();
    if (stamp !== idle.stamp || !idle.settled) {
      idle.stamp = stamp;
      cfg.updateParts?.(scene, s);
      const goal = cfg.anims(s);
      movedNodes.length = 0;
      for (const [name, a] of actions) {
        const cur = shown.current.get(name);
        const g = goal[name];
        const rate = cfg.slow?.[name];
        // Levers glide to their new position instead of jumping; slow parts (a door) move at their own
        // steady pace, eased at both ends.
        const next =
          cur === undefined || cfg.instant?.has(name) || Math.abs(g - cur) < 0.002 ? g
          : rate ? cur + Math.sign(g - cur) * Math.min(Math.abs(g - cur), rate * Math.min(dt, 0.05))
          : cur + (g - cur) * Math.min(1, dt * 10);
        if (next !== cur) {
          shown.current.set(name, next);
          setClipFraction(a, rate ? THREE.MathUtils.smoothstep(next, 0, 1) : next);
          movedNodes.push(...clipNodes.get(name)!);
        }
      }
      if (movedNodes.length) {
        mixer.update(0);
        touch(scene, movedNodes);
      }
      let fading = false;
      const powered = power.lamps(s);
      const cab = s.sys.cabin;
      // Panel backlighting, dome and flood lights.
      const glow = powered ? (cab ? cab.integ / 0.8 : 1) : cab ? 0 : 1;
      if (glow !== backlight.current) {
        backlight.current = glow;
        for (const [m, base] of backlit) m.emissiveIntensity = base * glow;
      }
      lightsIn.dome.intensity = powered && cab ? [0, 0.8, 2.4][cab.dome] : 0;
      lightsIn.flood.intensity = powered && cab ? cab.flood * 2.2 : 0;
      // ANN LT: TEST lights every lamp, DIM dims them.
      const test = cab?.ann === 2;
      const lampOn = cab?.ann === 0 ? LAMP_ON * LAMP_DIM : LAMP_ON;
      for (const l of lamps) {
        const goal = powered && (test || cfg.lamps[l.node](s)) ? lampOn : 0;
        const cur = l.mat.emissiveIntensity;
        if (cur === goal) continue;
        l.mat.emissiveIntensity = Math.abs(goal - cur) < 0.02 ? goal : cur + (goal - cur) * Math.min(1, dt * 18);
        fading ||= l.mat.emissiveIntensity !== goal;
      }
      idle.settled = !movedNodes.length && !fading;
    }
    if (!PROFILES[aircraft].hideableYokes) return;
    const y1 = registry.byName.get(yokeNode(cfg, 1));
    const y2 = registry.byName.get(yokeNode(cfg, 2));
    if (y1) y1.visible = !(s.yokeHidden[0] || registry.yokeInWay[0]) || yokeNeeded(useTrainer.getState());
    if (y2) y2.visible = !(s.yokeHidden[1] || registry.yokeInWay[1]);
  });

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.nativeEvent.button !== 0) return;
    if (e.delta > 20) return; // a drag; the left button moves nothing, so a small slip is still a click
    const info = pick(e);
    if (info) click({ ...info, single: e.nativeEvent.altKey });
  };

  /**
   * Touch: a tap presses buttons and switches like a click, but a knob or lever is only selected,
   * which opens its control pad (a finger has no right button or wheel).
   */
  const onTap = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 12) return;
    const info = pick(e, true);
    if (!info) return;
    buzz();
    if (info.controlId === 'cdu.screen') {
      useTrainer.setState({ cduPopout: true });
      return;
    }
    const step = currentStep(useTrainer.getState());
    const touch = useTouch.getState();
    // The map knobs (and every control, with all controls live) can be turned at any time.
    if (isAdjustable(info.controlId) && (!step || step.targets.includes(info.controlId) || isMapControl(info.controlId) || useTrainer.getState().openControls)) {
      touch.select(info.controlId);
      return;
    }
    touch.select(null);
    click(info);
  };

  // Right-click without a drag = "move back" on levers (flaps up, throttle back). Windows sends the context menu
  // event when the button comes up; Linux and macOS when it goes down, before any drag (look around) has
  // happened: there it waits for the release, and a drag does nothing.
  const onContextMenu = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 6) return;
    const info = pick(e);
    if (!info) return;
    const press = () => click({ ...info, single: e.nativeEvent.altKey }, 'rclick');
    if (!(e.nativeEvent.buttons & 2)) return press();
    const { clientX: x0, clientY: y0 } = e.nativeEvent;
    const up = (u: PointerEvent) => {
      if (u.type === 'pointerup' && u.button !== 2) return;
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      if (u.type === 'pointerup' && Math.hypot(u.clientX - x0, u.clientY - y0) <= 6) press();
    };
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  };

  const onMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const next = pick(e);
    const st = useTrainer.getState();
    if ((next?.controlId ?? null) !== st.hoverControl) setHoverControl(next?.controlId ?? null);
    if (st.inspector && next?.nodeName !== st.hovered?.nodeName) setHovered(next);
  };

  const onWheel = (e: ThreeEvent<WheelEvent>) => {
    const info = pick(e);
    if (!info?.controlId) return;
    e.stopPropagation();
    const now = performance.now();
    const w = wheelStreak.current;
    const n = e.nativeEvent;
    // With Shift some browsers scroll sideways.
    const delta = n.deltaY || n.deltaX;
    // A busy frame makes the browser merge quick notches into one event with a bigger delta: one step each.
    const notches = wheelNotches(delta, n.deltaMode);
    for (let k = 0; k < notches; k++) {
      w.n = w.id === info.controlId && now - w.t < 140 ? w.n + 1 : 0;
      w.id = info.controlId;
      w.t = now;
      wheel({ ...info, single: n.altKey, shift: n.shiftKey }, delta < 0 ? 1 : -1, n.shiftKey || w.n >= 4);
    }
  };

  return (
    <primitive
      object={scene}
      onClick={mobile ? onTap : onClick}
      // No hover or wheel on touch, and no ray casts on every finger move.
      {...(mobile
        ? {}
        : {
            onPointerMove: onMove,
            onWheel,
            onContextMenu,
            onPointerOut: () => {
              setHoverControl(null);
              if (useTrainer.getState().inspector) setHovered(null);
            },
          })}
    />
  );
}
