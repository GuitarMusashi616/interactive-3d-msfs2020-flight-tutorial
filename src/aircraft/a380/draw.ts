/** A380 FCU / EFIS displays (the MFD's FMS view is in mfd.ts). */
import type { SimState } from '../../sim/sim';
import { fcuHdgText, latManaged } from '../airbus/draw';

type G = CanvasRenderingContext2D;
const FONT = '"Roboto Mono", "DejaVu Sans Mono", Consolas, "Courier New", monospace';

/**
 * The A380 FCU "screen" is one mesh with six windows cut out of one texture atlas (UV regions below,
 * measured from the model): SPD + HDG and ALT + V/S on the FCU, and the baro window on each EFIS panel.
 * The canvas covers the whole atlas; each window is drawn into its own region.
 */
const FCU_WINDOWS = {
  spdHdg: { u: [-0.035, 0.442], v: [0.021, 0.211] },
  altVs: { u: [0.57, 1.035], v: [0.021, 0.211] },
  // The baro windows beside each EFIS panel's baro knob (the long strips between its button rows,
  // u 0.004–0.474, v 0.332–0.502 / 0.554–0.724, carry two rows of EFIS labels, not the QNH one).
  baroL: { u: [0.576, 0.764], v: [0.347, 0.541] },
  baroR: { u: [0.787, 0.964], v: [0.347, 0.541] },
} as const;

export function drawFcuA380(g: G, W: number, H: number, s: SimState, baro: string) {
  g.fillStyle = '#050403';
  g.fillRect(0, 0, W, H);
  const fg = s.fgc;
  const col = '#eeeaff';
  g.fillStyle = '#3024bf';
  for (const win of Object.values(FCU_WINDOWS)) {
    g.fillRect(win.u[0] * W, win.v[0] * H, (win.u[1] - win.u[0]) * W, (win.v[1] - win.v[0]) * H);
  }
  // Each EFIS panel occupies one atlas rectangle with two rows behind the bezel.
  const labels = [
    ['CSTR', 'WPT', 'VORD', 'NDB', 'ARPT'],
    ['VOR1', 'WX', 'TERR', 'TRAF', 'VOR2'],
  ];
  for (const y of [0.332, 0.554]) {
    g.font = Math.round(H * 0.052) + 'px monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    labels.forEach((row, i) => {
      const centre = (y + (i ? 0.135 : 0.035)) * H;
      g.fillStyle = '#3024bf';
      g.fillRect(0.004 * W, centre - H * 0.04, 0.47 * W, H * 0.08);
      g.fillStyle = col;
      row.forEach((word, j) => g.fillText(word, (0.004 + (j + 0.5) * 0.094) * W, centre, 0.087 * W));
    });
  }
  /** Text at (x, y) as fractions of a window. */
  const put = (win: keyof typeof FCU_WINDOWS, str: string, xf: number, yf: number, sizeF: number) => {
    const w = FCU_WINDOWS[win];
    const x0 = Math.max(0, w.u[0]) * W,
      x1 = Math.min(1, w.u[1]) * W;
    const y0 = w.v[0] * H,
      y1 = w.v[1] * H;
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
  put('spdHdg', fcuHdgText(fg), 0.7, 0.62, 0.5);
  if (latManaged(fg)) dot('spdHdg', 0.9);
  // ALT (left half) and V/S (right half).
  put('altVs', 'ALT', 0.22, 0.2, 0.22);
  put('altVs', 'LVL/CH', 0.47, 0.2, 0.22);
  put('altVs', String(fg.altSel).padStart(5, '0'), 0.25, 0.62, 0.5);
  if (fg.vnav) dot('altVs', 0.47);
  put('altVs', 'V/S', 0.75, 0.2, 0.22);
  put(
    'altVs',
    fg.vert === 'VS' ? `${fg.vsTarget >= 0 ? '+' : '-'}${String(Math.abs(fg.vsTarget / 100)).padStart(2, '0')}oo` : '-----',
    0.76,
    0.62,
    0.5,
  );
  // EFIS panel baro windows: QNH (hPa, or inHg where that is the local unit) or STD.
  for (const w of ['baroL', 'baroR'] as const) {
    if (!s.fgc.baroStd) put(w, 'QNH', 0.5, 0.25, 0.26);
    put(w, baro, 0.5, s.fgc.baroStd ? 0.5 : 0.66, 0.4);
  }
}
