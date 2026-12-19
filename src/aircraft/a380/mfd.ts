/**
 * A380 MFD (multi-function display) in its FMS role: the A380's view of the Airbus MCDU front end
 * (airbus/mcdu.ts, the same page logic and state). The real MFD is driven with the KCCU trackball; here
 * it shows the MCDU pages in the MFD style, and the six field rows on each side are clickable
 * (invisible hit boxes over the screen edges, see cockpit.ts).
 */
import type { SimState } from '../../sim/sim';
import { drawCdu } from '../../displays/cdu';

type G = CanvasRenderingContext2D;
const FONT = '"Roboto Mono", "DejaVu Sans Mono", Consolas, "Courier New", monospace';

/** Where the MCDU page sits on the MFD, as fractions of the screen (0 = top / left). */
export const MFD_LAYOUT = {
  top: 0.1,
  bottom: 0.95,
  /** Width of the clickable field column at each side. */
  edge: 0.17,
};

/** Vertical centre of field row `n` (1..6: its label + data line) as a fraction of the screen height. */
export const mfdRowV = (n: number) => MFD_LAYOUT.top + ((2 * n) / 14) * (MFD_LAYOUT.bottom - MFD_LAYOUT.top);
/** Height of one field row as a fraction of the screen height. */
export const mfdRowH = () => (2 / 14) * (MFD_LAYOUT.bottom - MFD_LAYOUT.top);

const TABS = ['ACTIVE', 'POSITION', 'SEC INDEX', 'DATA'] as const;

function tabOf(page: string): (typeof TABS)[number] {
  if (/^(SECFPLN)/.test(page)) return 'SEC INDEX';
  if (/^(PROG|RADNAV)/.test(page)) return 'POSITION';
  if (/^(DATA|MENU)/.test(page)) return 'DATA';
  return 'ACTIVE';
}

export function drawMfdFms(g: G, W: number, H: number, s: SimState) {
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);

  // Header: FMS label and the four menu tabs.
  const hh = H * MFD_LAYOUT.top;
  g.fillStyle = '#1b2027';
  g.fillRect(0, 0, W, hh * 0.92);
  const tab = tabOf(s.fms.page);
  const tw = W / TABS.length;
  const size = Math.round(Math.min(hh * 0.34, tw * 0.16));
  g.font = `600 ${size}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  TABS.forEach((t, i) => {
    const on = t === tab;
    g.fillStyle = on ? '#3a4552' : '#262d36';
    g.fillRect(i * tw + 3, hh * 0.38, tw - 6, hh * 0.48);
    g.fillStyle = on ? '#ffffff' : '#9aa4b0';
    g.fillText(t, i * tw + tw / 2, hh * 0.62);
  });
  g.font = `600 ${Math.round(hh * 0.26)}px ${FONT}`;
  g.textAlign = 'left';
  g.fillStyle = '#ffffff';
  g.fillText('FMS 1', 8, hh * 0.19);

  // The page itself.
  const y0 = H * MFD_LAYOUT.top;
  const ph = H * (MFD_LAYOUT.bottom - MFD_LAYOUT.top);
  g.save();
  g.translate(0, y0);
  drawCdu(g, W, ph, s);
  g.restore();

  // Field markers at both edges: the clickable rows.
  g.strokeStyle = '#4b5663';
  g.lineWidth = Math.max(1, W / 300);
  for (let n = 1; n <= 6; n++) {
    const yc = mfdRowV(n) * H;
    const h = mfdRowH() * H * 0.8;
    g.beginPath();
    g.moveTo(5, yc - h / 2);
    g.lineTo(2, yc - h / 2);
    g.lineTo(2, yc + h / 2);
    g.lineTo(5, yc + h / 2);
    g.moveTo(W - 5, yc - h / 2);
    g.lineTo(W - 2, yc - h / 2);
    g.lineTo(W - 2, yc + h / 2);
    g.lineTo(W - 5, yc + h / 2);
    g.stroke();
  }

  // Footer line.
  g.fillStyle = '#1b2027';
  g.fillRect(0, H * MFD_LAYOUT.bottom + 2, W, H * (1 - MFD_LAYOUT.bottom) - 2);
}
