import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { getSimState, useSim } from '../sim/sim';
import { drawDisplays } from '../displays/displays';
import { cameraOutside, registry } from './registry';

const TICK = 0.1; // s of sim time per step

/** Steps the simulation at 10 Hz and redraws the cockpit displays (each at its own rate). */
export function SimDriver() {
  const acc = useRef({ tick: 0 });
  useFrame(({ camera }, dt) => {
    registry.outside = cameraOutside(camera);
    const a = acc.current;
    a.tick += Math.min(dt, 0.5);
    while (a.tick >= TICK) {
      a.tick -= TICK;
      useSim.getState().tick(TICK);
    }
    drawDisplays(getSimState(), dt);
  });
  return null;
}
