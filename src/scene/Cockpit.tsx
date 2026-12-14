import { useEffect, useMemo, useRef } from 'react';
import { useGLTF } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { NODE_TO_CONTROL } from '../data/schema';
import { useTrainer, yokeNeeded } from '../store';
import { DETENT_ANIM, getSimState, type SimState } from '../sim/sim';
import { screenMaterial, SCREEN_IDS } from '../displays/displays';
import { indexModel, registry, resolveNode } from './registry';

const MODEL_URL = '/assets-local/cj4/cockpit.gltf';

/**
 * Stray parts of the interior model placed ~4.5 m ahead of the nose (never seen from the seat, but
 * they float in front of the aircraft in the outside view).
 */
const STRAY_NODES = new Set(['HANDLING_Yoke_Base', 'HANDLING_YOKE_BASE_1']);

/** Invisible MSFS click-box meshes that must stay raycastable. */
const HITBOX_NODES = new Set(['HANDLING_Yoke_Hider_1_Add_2', 'HANDLING_Yoke_Hider_2_Add_2']);

interface MsfsHints {
  invisible?: boolean;
  glass?: boolean;
  decal?: boolean;
}

function prepareMaterials(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (STRAY_NODES.has(o.name)) o.visible = false;
    if (!mesh.isMesh) return;
    // Legacy "AS_*" screen meshes overlap the WT_* ones.
    if (/^AS_(PFD|MFD|FMS)_Screen/.test(mesh.name) || /^AS_(PFD|MFD|FMS)_Screen/.test(mesh.parent?.name ?? '')) {
      mesh.visible = false;
      return;
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      const hints = (mat.userData?.msfs ?? {}) as MsfsHints;
      if (hints.invisible) {
        // MSFS click-boxes (e.g. the yoke-hider base) stay clickable but are never drawn.
        if (HITBOX_NODES.has(mesh.name)) mesh.userData.hitbox = true;
        else mesh.visible = false;
      }
      if (hints.glass) {
        mat.transparent = true;
        mat.depthWrite = false;
        (mat as THREE.MeshStandardMaterial).opacity = Math.min((mat as THREE.MeshStandardMaterial).opacity, 0.18);
      }
      if (mat.name === 'WINDSHIELD') {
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
    if (first && SCREEN_IDS[first.name]) mesh.material = screenMaterial(SCREEN_IDS[first.name]);
    mesh.userData.originalMaterial = mesh.material;
  });
}

/**
 * Button lamps: the `*_SEQ1` / `*_SEQ2` decal meshes carry the lit legend in the DECALS emissive map.
 * In MSFS their emissive is driven by the cockpit XML; here it follows the simulator, and a lamp
 * only lights when the battery bus is powered. (The RUN/STOP button: SEQ1 = RUN, SEQ2 = STOP.)
 */
export const LAMPS: Record<string, (s: SimState) => boolean> = {
  LIGHTING_Push_Light_Beacon_1_SEQ1: (s) => s.lights.beacon,
  LIGHTING_Push_Light_Navigation_1_SEQ1: (s) => s.lights.nav,
  LIGHTING_Push_Light_Taxi_1_SEQ1: (s) => s.lights.taxi,
  LIGHTING_Push_Light_Logo_1_SEQ1: (s) => s.lights.logo,
  LIGHTING_Push_Light_Strobe_1_SEQ1: (s) => s.lights.strobe,
  LIGHTING_Push_Light_Landing_1_SEQ1: (s) => s.lights.landing,
  LIGHTING_Push_Light_SeatBelt_SEQ1: (s) => s.lights.seatbelt,
  FUEL_Push_RunStop_1_SEQ1: (s) => s.eng[0].runStop,
  FUEL_Push_RunStop_2_SEQ1: (s) => s.eng[1].runStop,
  ENGINE_Push_Starter_1_SEQ1: (s) => s.eng[0].starting,
  ENGINE_Push_Starter_2_SEQ1: (s) => s.eng[1].starting,
  ENGINE_Push_Ignition_1_SEQ1: (s) => s.eng[0].ign,
  ENGINE_Push_Ignition_2_SEQ1: (s) => s.eng[1].ign,
  DEICE_Push_Pitot_1_SEQ1: (s) => s.pitot[0],
  DEICE_Push_Pitot_2_SEQ1: (s) => s.pitot[1],
};
const LAMP_ON = 2.2;

/** Gives every lamp mesh its own copy of the (shared) decal material, with a white emissive tint. */
function prepareLamps(root: THREE.Object3D) {
  const out: { node: string; mat: THREE.MeshStandardMaterial }[] = [];
  root.traverse((o) => {
    if (!LAMPS[o.name]) return;
    o.traverse((m) => {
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

function isVisibleChain(o: THREE.Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}

function isGlass(o: THREE.Object3D): boolean {
  const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
  const mat = Array.isArray(m) ? m[0] : m;
  return !!mat && (!!(mat.userData?.msfs as MsfsHints | undefined)?.glass || mat.name === 'WINDSHIELD');
}

/** First visible, non-glass hit (glass over the screens / windshield must not swallow clicks). */
function firstSolidHit(e: ThreeEvent<PointerEvent | MouseEvent | WheelEvent>) {
  return e.intersections.find((i) => isVisibleChain(i.object) && !isGlass(i.object));
}

function describe(obj: THREE.Object3D) {
  const { nodeName, path } = resolveNode(obj);
  // Report the mapped node (e.g. AUTOPILOT_Push_Heading) rather than a child like its DECAL mesh.
  const mappedNode = path.find((n) => NODE_TO_CONTROL.has(n));
  return { nodeName: mappedNode ?? nodeName, path, controlId: mappedNode ? NODE_TO_CONTROL.get(mappedNode) : undefined };
}

/**
 * Model animations driven from the simulation, as fractions of each clip (MSFS anims are 0–100 %
 * of the control's travel). The yokes sit at mid-clip = neutral, which is what CJ4_Cockpit.xml's
 * HANDLING_YOKE_Lever_StickLR / StickForeAft anims show at zero input (ANIM_LENGTH 200, bias 100).
 */
function animFractions(s: SimState): Record<string, number> {
  const flapFrac = s.flaps === 0 ? 0 : s.flaps === 15 ? 0.5 : 1;
  const knob = (v: number, step: number) => ((((v / step) % 36) + 36) % 36) / 36;
  return {
    HANDLING_YOKE_Lever_StickLR: 0.5,
    HANDLING_YOKE_Lever_StickForeAft: 0.5,
    HANDLING_Lever_Flaps: flapFrac,
    ENGINE_Lever_Throttle_1: DETENT_ANIM[s.throttle[0]],
    ENGINE_Lever_Throttle_2: DETENT_ANIM[s.throttle[1]],
    LANDING_GEAR_Lever_Gear: s.gear === 'DOWN' ? 1 : 0,
    LANDING_GEAR_Switch_ParkingBrake: s.parkBrake ? 1 : 0,
    ELECTRICAL_Switch_Battery_Master_1: s.elec.battery === 'ON' ? 0 : s.elec.battery === 'OFF' ? 0.5 : 1,
    ELECTRICAL_Switch_Avionics_Bus_1: s.elec.avionics ? 0 : 0.5,
    HANDLING_Lever_Spoilers: s.speedbrake ? 1 : 0,
    AUTOPILOT_Knob_Heading: knob(s.fgc.hdgBug, 1),
    AUTOPILOT_Knob_Altitude: knob(s.fgc.altSel, 100),
    AUTOPILOT_Knob_SpeedMach: knob(s.fgc.spd, 1),
    AUTOPILOT_Knob_Course_1: knob(s.fgc.crs1, 1),
    AUTOPILOT_Knob_Baro_1: knob(Math.round(s.fgc.baro * 100), 1),
  };
}

export function Cockpit() {
  const gltf = useGLTF(`${MODEL_URL}?v=${encodeURIComponent(registry.version)}`);
  const setModelStatus = useTrainer((s) => s.setModelStatus);
  const click = useTrainer((s) => s.click);
  const wheel = useTrainer((s) => s.wheel);
  const setHovered = useTrainer((s) => s.setHovered);
  const setHoverControl = useTrainer((s) => s.setHoverControl);
  const wheelStreak = useRef({ id: '', t: 0, n: 0 });

  const scene = useMemo(() => {
    prepareMaterials(gltf.scene);
    return gltf.scene;
  }, [gltf.scene]);
  const lamps = useMemo(() => prepareLamps(scene), [scene]);

  // One paused action per driven clip; its time is set from the sim every frame.
  const mixer = useMemo(() => new THREE.AnimationMixer(scene), [scene]);
  const actions = useMemo(() => {
    const out = new Map<string, THREE.AnimationAction>();
    const wanted = Object.keys(animFractions(getSimState()));
    for (const clip of gltf.animations) {
      if (!wanted.includes(clip.name)) continue;
      const a = mixer.clipAction(clip);
      a.play();
      a.paused = true;
      out.set(clip.name, a);
    }
    return out;
  }, [gltf.animations, mixer]);
  const shown = useRef(new Map<string, number>());

  useEffect(() => {
    const names = ((gltf.parser.json as { nodes: { name?: string }[] }).nodes ?? []).map((n) => n.name ?? '');
    const missing = indexModel(scene, names);
    if (missing.length) console.warn('[controls] nodes not found in model:', missing);
    registry.anims = shown.current;
    setModelStatus('ready', missing);
  }, [scene, gltf.parser, setModelStatus]);

  useFrame((_, dt) => {
    const s = getSimState();
    const goal = animFractions(s);
    let changed = false;
    for (const [name, a] of actions) {
      const cur = shown.current.get(name);
      const g = goal[name];
      // Levers glide to their new position instead of jumping.
      const next = cur === undefined ? g : Math.abs(g - cur) < 0.002 ? g : cur + (g - cur) * Math.min(1, dt * 10);
      if (next !== cur) {
        shown.current.set(name, next);
        a.time = next * a.getClip().duration;
        changed = true;
      }
    }
    if (changed) mixer.update(0);
    const powered = s.elec.battery !== 'OFF';
    for (const l of lamps) {
      const goal = powered && LAMPS[l.node](s) ? LAMP_ON : 0;
      const cur = l.mat.emissiveIntensity;
      if (cur !== goal) l.mat.emissiveIntensity = Math.abs(goal - cur) < 0.02 ? goal : cur + (goal - cur) * Math.min(1, dt * 18);
    }
    const y1 = registry.byName.get('HANDLING_Yoke_Hider_1');
    const y2 = registry.byName.get('HANDLING_Yoke_Hider_2');
    if (y1) y1.visible = !s.yokeHidden[0] || yokeNeeded(useTrainer.getState());
    if (y2) y2.visible = !s.yokeHidden[1];
  });

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.nativeEvent.button !== 0) return;
    if (e.delta > 6) return; // that was a drag (camera), not a click
    const hit = firstSolidHit(e);
    if (hit) click(describe(hit.object));
  };

  // Right-click without a drag = "move back" on levers (flaps up, throttle back), like MSFS legacy mode.
  const onContextMenu = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 6) return;
    const hit = firstSolidHit(e);
    if (hit) click(describe(hit.object), 'rclick');
  };

  const onMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const hit = firstSolidHit(e);
    const next = hit ? describe(hit.object) : null;
    const st = useTrainer.getState();
    if ((next?.controlId ?? null) !== st.hoverControl) setHoverControl(next?.controlId ?? null);
    if (st.inspector && next?.nodeName !== st.hovered?.nodeName) setHovered(next);
  };

  const onWheel = (e: ThreeEvent<WheelEvent>) => {
    const hit = firstSolidHit(e);
    if (!hit) return;
    const info = describe(hit.object);
    if (!info.controlId) return;
    e.stopPropagation();
    const now = performance.now();
    const w = wheelStreak.current;
    w.n = w.id === info.controlId && now - w.t < 140 ? w.n + 1 : 0;
    w.id = info.controlId;
    w.t = now;
    const n = e.nativeEvent;
    wheel(info, n.deltaY < 0 ? 1 : -1, n.shiftKey || w.n >= 4);
  };

  return (
    <primitive
      object={scene}
      onClick={onClick}
      onPointerMove={onMove}
      onWheel={onWheel}
      onContextMenu={onContextMenu}
      onPointerOut={() => {
        setHoverControl(null);
        if (useTrainer.getState().inspector) setHovered(null);
      }}
    />
  );
}
