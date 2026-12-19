/** Ground spoilers: armed with the speed brake lever, deployed at touchdown, retracted for taxi. */
import { profileOf } from '../aircraft';
import type { S } from '../sim/state';
import type { SpoilerState, SystemModule } from './types';

const sp = (s: S) => s.sys.spoilers!;

/** The `speedbrake` lever: click = ARM ground spoilers (lever pulled up); right-click = speed brakes in flight. */
export function groundSpoilers(lever = 'speedbrake'): SystemModule<'spoilers'> {
  return {
    name: 'ground spoilers',
    key: 'spoilers',
    init: (): SpoilerState => ({ arm: false, up: false }),
    actions: {
      [lever]: {
        click: (s) => {
          sp(s).arm = !sp(s).arm;
          if (sp(s).arm) s.speedbrake = false;
          else sp(s).up = false;
        },
        rclick: (s) => {
          if (s.flight.onGround) return 'Speed brakes are used in flight; on the ground, ARM the ground spoilers instead (left-click).';
          s.speedbrake = !s.speedbrake;
        },
      },
    },
    tick(s) {
      // The ground spoilers (and the autobrake with them) let go when thrust is set to taxi.
      const f = s.flight;
      const idle = profileOf(s).idleDetent;
      if (sp(s).up && f.onGround && f.gs < 30 && s.levers.some((t) => t > idle)) sp(s).up = false;
    },
    touchdown(s) {
      if (sp(s).arm) sp(s).up = true;
    },
    preset(s) {
      if (!s.flight.onGround) sp(s).up = false;
    },
  };
}
