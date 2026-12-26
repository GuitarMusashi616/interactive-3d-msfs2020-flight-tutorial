import { Occupants } from './CabinLife';
import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { PROFILES } from '../aircraft';
import type { AircraftId } from '../config';
import { getSimState, power } from '../sim/sim';
import { signs } from '../systems/cabin';
import { registry } from './registry';
import { useModel } from './models';
import { animatedNodes, batchStatic } from './staticBatch';
import { useLivery } from './liveries';
import { warmUp } from './warmUp';

type Group = 'lights' | 'seatbelt' | 'noSmoking' | 'exit' | 'glow';
type Lit = { mat: THREE.MeshStandardMaterial; base: number; group: Group };

/** Cabin lights by the cabin light selector (OFF / DIM / BRT). */
const CABIN_LEVEL = [0, 0.45, 1];
const SIGN_ON = 1.6;
/** The cockpit door clips (A320neo COCKPITDOOR, A380 COCKPITDOOR_OPEN_ANIM, A310 COCKPIT_DOOR). */
const DOOR_CLIP = /^COCKPIT_?DOOR/;

/**
 * The passenger cabin behind the cockpit door (menu option, aircraft with a `cabin` profile trait). It is a
 * separate model in the cockpit's coordinate frame. Its light strips and other
 * glowing parts follow the cabin light selector, and the seat belt / no smoking / exit signs light with
 * their switches (and electrical power). It is drawn only while the door is open or the camera is in it.
 */
export function Cabin({ aircraft, experimental }: { aircraft: AircraftId; experimental: boolean }) {
  const cfg = PROFILES[aircraft].cabin!;
  const gltf = useModel(aircraft, 'cabin');
  const scene = gltf.scene;
  useLivery(aircraft, scene);

  const lit = useMemo(() => {
    const pattern = (src?: string) => (src ? new RegExp(src) : null);
    const groups: [Group, RegExp | null][] = [
      ['seatbelt', pattern(cfg.seatbelt)],
      ['noSmoking', pattern(cfg.noSmoking)],
      ['exit', pattern(cfg.exit)],
      ['lights', pattern(cfg.lights)],
    ];
    const out: Lit[] = [];
    const own = new Map<string, THREE.MeshStandardMaterial>();
    const moving = new Set<THREE.Object3D>();
    const shared = new Map<THREE.Material, Lit>();
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[];
      for (const mat of mats) {
        const hints = (mat.userData?.hints ?? {}) as { invisible?: boolean; glass?: boolean; decal?: boolean };
        if (hints.invisible || /^(COLLISION|ENVIRONMENT_OCCLUDER|INVISBLE_CLICKSPOTS)/.test(mat.name)) mesh.visible = false;
        if (hints.glass) {
          mat.transparent = true;
          mat.depthWrite = false;
          mat.opacity = Math.min(mat.opacity, 0.18);
        }
        if (hints.decal) mat.depthWrite = false;
      }
      // Each named light / sign gets its own copy of its (shared) emissive material.
      const name = mesh.name || mesh.parent?.name || '';
      const group = groups.find(([, re]) => re?.test(name) || (mesh.parent && re?.test(mesh.parent.name)))?.[0];
      if (group && !Array.isArray(mesh.material)) {
        const key = `${group}:${mesh.material.uuid}`;
        let mat = own.get(key);
        if (!mat) {
          mat = (mesh.material as THREE.MeshStandardMaterial).clone();
          own.set(key, mat);
          out.push({ mat, base: Math.max(mat.emissiveIntensity, 1), group });
        }
        mesh.material = mat;
        moving.add(mesh);
        return;
      }
      // Everything else that glows by itself (placards, baked light in the wall panels) follows the cabin lights.
      for (const mat of mats)
        if (mat.emissiveMap && mat.emissiveIntensity > 0 && !shared.has(mat)) {
          const l: Lit = { mat, base: mat.emissiveIntensity, group: 'glow' };
          shared.set(mat, l);
          out.push(l);
        }
    });
    batchStatic(scene, new Set([...moving, ...animatedNodes(scene, [])]));
    return out;
  }, [scene, cfg]);

  useEffect(() => {
    registry.cabinRoot = scene;
    return () => {
      registry.cabinRoot = null;
      registry.inCabin = false;
    };
  }, [scene]);

  // Its shaders and textures are made ready while it is still hidden, so opening the door does not stall
  // the first frame that shows it.
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const root = useThree((s) => s.scene);
  useEffect(() => {
    let stop = () => {};
    const t = setTimeout(() => {
      const shown = scene.visible;
      scene.visible = true;
      stop = warmUp(gl, scene, camera, root);
      scene.visible = shown;
    }, 2500);
    return () => {
      clearTimeout(t);
      stop();
    };
  }, [gl, camera, root, scene]);

  /** The door's clip, while it is not fully shut the cabin shows through the doorway (also while it swings closed). */
  const doorClip = useMemo(() => ({ name: undefined as string | undefined }), [scene]);
  const doorOpen = () => {
    if (!registry.anims) return false;
    doorClip.name ??= [...registry.anims.keys()].find((k) => DOOR_CLIP.test(k));
    return !!doorClip.name && (registry.anims.get(doorClip.name) ?? 0) > 0.001;
  };

  const box = useMemo(() => {
    const b = new THREE.Box3(new THREE.Vector3(...cfg.walk.min), new THREE.Vector3(...cfg.walk.max));
    return b.expandByScalar(0.3);
  }, [cfg]);
  const cam = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }) => {
    const s = getSimState();
    const c = s.sys.cabin;
    camera.getWorldPosition(cam);
    // Aft of the door and of the cockpit's own walking room (which may reach a little past the door).
    registry.inCabin = cam.z < Math.min(cfg.doorZ, PROFILES[aircraft].walk.min[2] - 0.06) && box.containsPoint(cam);
    scene.visible = registry.inCabin || !!c?.door || doorOpen();
    if (!scene.visible) return;
    // Powered: the lights and signs; unpowered, only the exit signs (batteries).
    const on = power.lamps(s);
    const sign = c ? signs(s) : { seatbelt: false, noSmoking: false, exit: false };
    const level = on ? CABIN_LEVEL[c?.cabin ?? 2] ?? 1 : 0;
    for (const l of lit) {
      const f =
        l.group === 'lights' || l.group === 'glow' ? level
        : // The exit signs have their own batteries: ON lights them, ARM lights them when the power fails.
          l.group === 'exit' ? (sign.exit || (!on && c?.emerExit === 1) ? SIGN_ON : 0)
        : on && sign[l.group] ? SIGN_ON
        : 0;
      const v = l.base * f;
      if (l.mat.emissiveIntensity !== v) l.mat.emissiveIntensity = v;
    }
  });

  return <><primitive object={scene} />{experimental && <Occupants wide={cfg.seating === 'twin-aisle'} />}</>;
}
