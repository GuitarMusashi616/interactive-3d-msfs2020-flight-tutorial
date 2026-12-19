/** Cockpit-model helpers shared by the Airbus aircraft. */
import * as THREE from 'three';
import type { SimState } from '../../sim/sim';
import { between } from '../../scene/cockpitConfig';

export const blankMaterial = new THREE.MeshBasicMaterial({ color: '#05070a', toneMapped: false });

export const ndMode = (s: SimState) => s.ab.ndMode / 4;
export const ndRange = (s: SimState) => Math.max(0, [10, 20, 40, 80, 160, 320].indexOf(s.ab.ndRange)) / 5;
/** Throttle travel: TLA −20° (full reverse) … 0 IDLE … 25 CL … 35 FLX/MCT … 45 TOGA over the clip. */
export const TLA = [-20, 0, 25, 35, 45];
export const thr = (d: number) => (between(TLA, d) + 20) / 65;
export const recently = (s: SimState, t: number, secs: number) => t > 0 && s.t - t < secs;
