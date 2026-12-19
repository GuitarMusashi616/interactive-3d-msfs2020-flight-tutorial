/** The CDU / MCDU text grid (24 columns, 14 rows), drawn from the FMS front end's screen. */
import type { Color, Seg } from '../fms/types';
import { frontEndOf, renderFms } from '../fms/unit';
import { fmsContext, type SimState } from '../sim/sim';
import { COL, FONT, text, type G } from './lib';

const CDU_COLOR: Record<Color, string> = { w: '#ffffff', g: COL.G, c: COL.C, m: COL.M, y: COL.Y, a: COL.A, d: COL.D };

export function drawCdu(g: G, W: number, H: number, s: SimState) {
  const phosphor = frontEndOf(s.aircraft).phosphor;
  g.fillStyle = phosphor?.background ?? '#000';
  g.fillRect(0, 0, W, H);
  const scr = renderFms(s.fms, fmsContext(s));
  const cols = 24;
  const cw = (W - 20) / cols;
  const lh = H / 14;
  const big = Math.round(cw * 1.45);
  const small = Math.round(cw * 1.1);
  const put = (segs: Seg[] | undefined, row: number, align: 'left' | 'right' | 'center', isLabel: boolean) => {
    if (!segs?.length) return;
    const y = row * lh + lh / 2 + 2;
    const total = segs.reduce((n, x) => n + x.t.length, 0);
    let col = align === 'left' ? 0 : align === 'right' ? cols - total : Math.floor((cols - total) / 2);
    for (const seg of segs) {
      const size = seg.s || isLabel ? small : big;
      g.font = `600 ${size}px ${FONT}`;
      g.fillStyle = phosphor?.foreground ?? CDU_COLOR[seg.c ?? 'w'];
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      for (const ch of seg.t) {
        g.fillText(ch, 10 + col * cw + (cw - g.measureText(ch).width) / 2, y);
        col++;
      }
    }
  };
  put(scr.title.left, 0, 'left', false);
  put(scr.title.center, 0, 'center', false);
  put(scr.title.right, 0, 'right', false);
  scr.rows.forEach((r, i) => {
    for (const side of ['left', 'center', 'right'] as const) {
      put(r.label[side], 1 + i * 2, side, true);
      put(r.data[side], 2 + i * 2, side, false);
    }
  });
  if (frontEndOf(s.aircraft).scratchBox) {
    g.fillStyle = '#111';
    g.fillRect(6, 13 * lh, W - 12, lh - 2);
  }
  put(scr.scratch, 13, 'left', false);
  if (scr.exec) {
    g.fillStyle = COL.Y;
    g.fillRect(W - 70, 13 * lh + 6, 60, lh - 14);
    text(g, 'EXEC', W - 40, 13 * lh + lh / 2, '#000', 16, 'center');
  }
}
