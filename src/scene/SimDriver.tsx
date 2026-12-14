import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { getSimState, useSim } from '../sim/sim';
import { drawDisplays } from '../displays/displays';
import { cameraOutside, registry } from './registry';

const TICK = 0.1; // s of sim time per step
const DRAW = 1 / 12; // display refresh

/** Steps the simulation at 10 Hz and redraws the cockpit displays at ~12 Hz. */
export function SimDriver() {
  const acc = useRef({ tick: 0, draw: 1 });
  useFrame(({ camera }, dt) => {
    registry.outside = cameraOutside(camera);
    const a = acc.current;
    a.tick += Math.min(dt, 0.5);
    a.draw += dt;
    while (a.tick >= TICK) {
      a.tick -= TICK;
      useSim.getState().tick(TICK);
    }
    if (a.draw >= DRAW) {
      a.draw = 0;
      drawDisplays(getSimState());
    }
  });
  return null;
}
