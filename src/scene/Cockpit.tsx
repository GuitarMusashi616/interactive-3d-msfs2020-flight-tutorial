import { useEffect, useMemo, useRef } from 'react';
import { useGLTF } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { DATA, NODE_TO_CONTROL } from '../data/schema';
import { useTrainer, yokeNeeded } from '../store';
import { getSimState, power } from '../sim/sim';
import { PROFILES } from '../aircraft';
import { COCKPITS, type CockpitConfig } from './cockpitConfig';
import { indexModel, registry, resolveNode } from './registry';
import { compactTextures } from './compactTextures';
import { animatedNodes, batchStatic, PICK_LAYER, touch } from './staticBatch';
import { buildPickTrees } from './fastPick';
import { nearbyTarget } from './TouchRig';
import { isAdjustable } from '../ui/controlPad';
import { buzz, isMobile, useTouch } from '../mobile';
import { currentStep } from '../store';
import type { AircraftId } from '../config';

interface MaterialHints {
  invisible?: boolean;
  glass?: boolean;
  decal?: boolean;
}

const isWindshield = (mat: THREE.Material) =>
  mat.name === 'WINDSHIELD' || (mat.userData as { ASOBO_material_code?: string }).ASOBO_material_code === 'Windshield';

function prepareMaterials(root: THREE.Object3D, cfg: CockpitConfig) {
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
    const screen = first ? cfg.screen(mesh, first) : undefined;
    if (screen === null) mesh.visible = false;
    else if (screen) mesh.material = screen;
    mesh.userData.originalMaterial = mesh.material;
  });
}

const LAMP_ON = 2.2;

/**
 * Button lamps: the `*_SEQ1` / `*_SEQ2` decal meshes carry the lit legend in an emissive map. In
 * In the simulator their emissive is driven by the cockpit XML; here every lamp mesh gets its own copy of the
 * (shared) material with a white emissive tint whose intensity follows the simulator.
 */
function prepareLamps(root: THREE.Object3D, lamps: CockpitConfig['lamps']) {
  const out: { node: string; mat: THREE.MeshStandardMaterial }[] = [];
  root.traverse((o) => {
    if (!lamps[o.name]) return;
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
  return !!mat && (!!(mat.userData?.hints as MaterialHints | undefined)?.glass || isWindshield(mat));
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

export function Cockpit({ aircraft }: { aircraft: AircraftId }) {
  const cfg = COCKPITS[aircraft];
  const mobile = isMobile();
  const gltf = useGLTF(`${import.meta.env.BASE_URL}assets-local/${PROFILES[aircraft].assets}/cockpit.gltf?v=${encodeURIComponent(registry.version)}`, undefined, undefined, mobile ? compactTextures(aircraft) : undefined);
  const setModelStatus = useTrainer((s) => s.setModelStatus);
  const click = useTrainer((s) => s.click);
  const wheel = useTrainer((s) => s.wheel);
  const setHovered = useTrainer((s) => s.setHovered);
  const setHoverControl = useTrainer((s) => s.setHoverControl);
  const wheelStreak = useRef({ id: '', t: 0, n: 0 });

  const scene = useMemo(() => {
    prepareMaterials(gltf.scene, cfg);
    return gltf.scene;
  }, [gltf.scene, cfg]);
  const lamps = useMemo(() => prepareLamps(scene, cfg.lamps), [scene, cfg]);

  // One paused action per driven clip; its time is set from the sim every frame.
  const mixer = useMemo(() => new THREE.AnimationMixer(scene), [scene]);
  const actions = useMemo(() => {
    const out = new Map<string, THREE.AnimationAction>();
    const wanted = Object.keys(cfg.anims(getSimState()));
    for (const clip of gltf.animations) {
      if (!wanted.includes(clip.name)) continue;
      const a = mixer.clipAction(clip);
      a.play();
      a.paused = true;
      out.set(clip.name, a);
    }
    return out;
  }, [gltf.animations, mixer, cfg]);
  const shown = useRef(new Map<string, number>());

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
  useEffect(() => {
    raycaster.layers.enable(PICK_LAYER);
    // Parts cut off by the camera's near plane (leaning past the yoke) are not seen: don't click them.
    raycaster.near = 0.02;
  }, [raycaster]);
  // Touch has no hover, so the odd slow ray cast is not worth the memory there.
  useEffect(() => (mobile ? undefined : buildPickTrees(scene)), [scene, mobile]);

  useEffect(() => {
    const names = ((gltf.parser.json as { nodes: { name?: string }[] }).nodes ?? []).map((n) => n.name ?? '');
    const missing = indexModel(scene, names);
    if (missing.length) console.warn('[controls] nodes not found in model:', missing);
    registry.anims = shown.current;
    setModelStatus('ready', missing);
  }, [scene, gltf.parser, setModelStatus]);

  useFrame((_, dt) => {
    const s = getSimState();
    const goal = cfg.anims(s);
    let changed = false;
    for (const [name, a] of actions) {
      const cur = shown.current.get(name);
      const g = goal[name];
      // Levers glide to their new position instead of jumping.
      const next =
        cur === undefined || cfg.instant?.has(name) || Math.abs(g - cur) < 0.002 ? g : cur + (g - cur) * Math.min(1, dt * 10);
      if (next !== cur) {
        shown.current.set(name, next);
        a.time = Math.min(next, 0.9999) * a.getClip().duration;
        changed = true;
      }
    }
    if (changed) {
      mixer.update(0);
      touch(scene);
    }
    const powered = power.lamps(s);
    for (const l of lamps) {
      const goal = powered && cfg.lamps[l.node](s) ? LAMP_ON : 0;
      const cur = l.mat.emissiveIntensity;
      if (cur !== goal) l.mat.emissiveIntensity = Math.abs(goal - cur) < 0.02 ? goal : cur + (goal - cur) * Math.min(1, dt * 18);
    }
    if (!PROFILES[aircraft].hideableYokes) return;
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

  /**
   * Touch: a tap presses buttons and switches like a click, but a knob or lever is only selected,
   * which opens its control pad (a finger has no right button or wheel).
   */
  const onTap = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 12) return;
    const hit = firstSolidHit(e);
    if (!hit) return;
    const info = describe(hit.object);
    if (!info.controlId || info.controlId.startsWith('yoke_hider')) {
      const r = (e.nativeEvent.target as HTMLElement).getBoundingClientRect();
      const near = nearbyTarget(e.nativeEvent.clientX - r.left, e.nativeEvent.clientY - r.top, e.camera, r.width, r.height);
      if (near) Object.assign(info, { controlId: near, nodeName: DATA.controls[near].nodes[0] });
    }
    buzz();
    if (info.controlId === 'cdu.screen') {
      useTrainer.setState({ cduPopout: true });
      return;
    }
    const step = currentStep(useTrainer.getState());
    const touch = useTouch.getState();
    if (isAdjustable(info.controlId) && (!step || step.targets.includes(info.controlId))) {
      touch.select(info.controlId);
      return;
    }
    touch.select(null);
    click(info);
  };

  // Right-click without a drag = "move back" on levers (flaps up, throttle back).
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
