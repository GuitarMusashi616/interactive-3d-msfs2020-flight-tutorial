import { drawStby } from '../cj4/draw';
import { drawCdu } from '../../displays/cdu';
import { text, COL } from '../../displays/lib';
import type { DisplaySet } from '../../displays/types';
import { acPower, dcPower } from '../../systems/power';
import { drawEicas, drawFlightDisplay, drawNavigation } from './draw';

export const B747_DISPLAYS: DisplaySet = {
  sameAs: { cdu2: 'cdu1' },
  powered: (id, s) => id === 'stby' ? dcPower(s) : acPower(s),
  draw(id, g, w, h, s) {
    switch (id) {
      case 'pfd1': case 'pfd2': drawFlightDisplay(g, w, h, s, id === 'pfd2'); break;
      case 'mfd1': case 'mfd2': drawNavigation(g, w, h, s); break;
      case 'ewd': case 'sd': drawEicas(g, w, h, s, id === 'sd'); break;
      case 'cdu1': case 'cdu2': drawCdu(g, w, h, s); break;
      case 'stby': drawStby(g, w, h, s); break;
      default: {
        const values = {
          mcpIas: String(s.fgc.spd),
          mcpHdg: String(s.fgc.hdgBug || 360).padStart(3, '0'),
          mcpAlt: String(s.fgc.altSel),
          mcpVs: s.fgc.vert === 'VS' ? String(s.fgc.vsTarget) : '',
        };
        g.fillStyle = '#060606';
        g.fillRect(0, 0, w, h);
        text(g, values[id as keyof typeof values] ?? '', w / 2, h / 2, COL.W, 48, 'center');
      }
    }
  },
};
