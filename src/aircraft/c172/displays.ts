import type { DisplaySet } from '../../displays/types';
import { drawMfd, drawPfd } from './draw';
import { mfdPower, pfdPower, piston } from './systems';

export const C172_DISPLAYS: DisplaySet = {
  sameAs: {},
  powered: (id, s) => id === 'pfd1' ? pfdPower(s) : mfdPower(s),
  draw(id, g, width, height, s) {
    g.save();
    g.scale(width / 800, height / 600);
    if (id === 'pfd1' || piston(s).reversion) drawPfd(g, s, piston(s).reversion || !mfdPower(s));
    else drawMfd(g, s);
    g.restore();
  },
};
