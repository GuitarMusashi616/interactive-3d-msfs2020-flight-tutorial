/**
 * A380 MFD (multi-function display) in its FMS role. The real MFD is driven with the KCCU trackball;
 * here it shows the trainer's MCDU pages in the MFD style, and the six field rows on each side are
 * clickable (invisible hit boxes over the screen edges, see cockpitConfig.ts).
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

const pad3 = (v: number) => String(Math.round(v) % 360 || 360).padStart(3, '0');

/**
 * The A380 FCU "screen" is one mesh with six windows cut out of one texture atlas (UV regions below,
 * measured from the model): SPD + HDG and ALT + V/S on the FCU, and a small display on each EFIS panel.
 * The canvas covers the whole atlas; each window is drawn into its own region.
 */
const FCU_WINDOWS = {
  spdHdg: { u: [-0.035, 0.442], v: [0.021, 0.211] },
  altVs: { u: [0.57, 1.035], v: [0.021, 0.211] },
  efisL: { u: [0.004, 0.474], v: [0.332, 0.502] },
  efisR: { u: [0.004, 0.474], v: [0.554, 0.724] },
} as const;

export function drawFcuA380(g: G, W: number, H: number, s: SimState, baro: string) {
  g.fillStyle = '#050403';
  g.fillRect(0, 0, W, H);
  const fg = s.fgc;
  const col = '#ffb15a';
  /** Text at (x, y) as fractions of a window. */
  const put = (win: keyof typeof FCU_WINDOWS, str: string, xf: number, yf: number, sizeF: number) => {
    const w = FCU_WINDOWS[win];
    const x0 = Math.max(0, w.u[0]) * W, x1 = Math.min(1, w.u[1]) * W;
    const y0 = w.v[0] * H, y1 = w.v[1] * H;
    g.font = `700 ${Math.round((y1 - y0) * sizeF)}px ${FONT}`;
    g.fillStyle = col;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(str, x0 + (x1 - x0) * xf, y0 + (y1 - y0) * yf);
  };
  const dot = (win: keyof typeof FCU_WINDOWS, xf: number) => put(win, '●', xf, 0.62, 0.3);
  // SPD (left half) and HDG (right half).
  put('spdHdg', 'SPD', 0.2, 0.2, 0.22);
  put('spdHdg', fg.spdManaged ? '---' : String(fg.spd).padStart(3, '0'), 0.2, 0.62, 0.5);
  if (fg.spdManaged) dot('spdHdg', 0.4);
  put('spdHdg', 'HDG', 0.66, 0.2, 0.22);
  put('spdHdg', 'LAT', 0.88, 0.2, 0.22);
  put('spdHdg', fg.lat === 'HDG' || fg.hdgBug ? pad3(fg.hdgBug) : '---', 0.7, 0.62, 0.5);
  if (fg.lat === 'NAV' || fg.latArmed === 'NAV') dot('spdHdg', 0.9);
  // ALT (left half) and V/S (right half).
  put('altVs', 'ALT', 0.22, 0.2, 0.22);
  put('altVs', 'LVL/CH', 0.47, 0.2, 0.22);
  put('altVs', String(fg.altSel).padStart(5, '0'), 0.25, 0.62, 0.5);
  if (fg.vnav) dot('altVs', 0.47);
  put('altVs', 'V/S', 0.75, 0.2, 0.22);
  put('altVs', fg.vert === 'VS' ? `${fg.vsTarget >= 0 ? '+' : '-'}${String(Math.abs(fg.vsTarget / 100)).padStart(2, '0')}oo` : '-----', 0.76, 0.62, 0.5);
  // EFIS panel windows: the baro setting.
  for (const w of ['efisL', 'efisR'] as const) {
    put(w, s.fgc.baroStd ? '' : 'QNH', 0.5, 0.22, 0.24);
    put(w, baro, 0.5, 0.64, 0.5);
  }
}
