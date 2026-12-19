/**
 * Where things are on the King Air's G3X Touch screens, in the drawing's 1280 × 800 units: the MFD's
 * engine strip, map and flight plan pane, and the touch fields. The drawing (draw.ts) and the
 * invisible touch boxes over the screens (cockpit.ts) both read this, so a field is drawn where it is
 * touched.
 */
export const VW = 1280;
export const VH = 800;

export const MFD = {
  eis: { x0: 0, x1: 280 },
  map: { x0: 280, x1: 780, y0: 0, y1: 720 },
  fpl: { x0: 780, x1: 1280, title: 60, rowH: 100, entryY: 660, entryH: 60 },
  bar: { y0: 720, y1: 800 },
};

export interface TouchZone {
  /** Name of the generated touch box (a model node for controls.json). */
  name: string;
  screen: 'mfd' | 'pfd1';
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Button caption, for the buttons the drawing shows (fields draw their own text). */
  label?: string;
}

const f = MFD.fpl;
const half = (f.x0 + f.x1) / 2;

/** The MFD's bottom bar: page buttons of the flight plan pane. */
export const MFD_BUTTONS: TouchZone[] = [
  ['TOUCH_MFD_FPL', 'FPL'],
  ['TOUCH_MFD_PROC', 'PROC'],
  ['TOUCH_MFD_DIR', 'D→'],
  ['TOUCH_MFD_VSPD', 'V-SPD / W&B'],
  ['TOUCH_MFD_RADIO', 'RADIOS'],
].map(([name, label], i, all) => {
  const w = (VW - MFD.map.x0) / all.length;
  return { name, label, screen: 'mfd', x0: MFD.map.x0 + i * w + 6, x1: MFD.map.x0 + (i + 1) * w - 6, y0: MFD.bar.y0 + 10, y1: MFD.bar.y1 - 8 };
});

export const TOUCH_ZONES: TouchZone[] = [
  // Flight plan pane fields: left and right half of each of the six rows.
  ...[1, 2, 3, 4, 5, 6].flatMap((n): TouchZone[] => {
    const y0 = f.title + (n - 1) * f.rowH + 4;
    const y1 = y0 + f.rowH - 8;
    return [
      { name: `TOUCH_MFD_L${n}`, screen: 'mfd', x0: f.x0 + 6, x1: half - 3, y0, y1 },
      { name: `TOUCH_MFD_R${n}`, screen: 'mfd', x0: half + 3, x1: f.x1 - 6, y0, y1 },
    ];
  }),
  { name: 'TOUCH_MFD_PREV', label: '◀', screen: 'mfd', x0: 1120, x1: 1195, y0: 8, y1: 52 },
  { name: 'TOUCH_MFD_NEXT', label: '▶', screen: 'mfd', x0: 1200, x1: 1272, y0: 8, y1: 52 },
  { name: 'TOUCH_MFD_BKSP', label: 'BKSP', screen: 'mfd', x0: 1170, x1: 1272, y0: f.entryY + 8, y1: f.entryY + f.entryH - 6 },
  ...MFD_BUTTONS,
  // Map pane: range (+ closer, − further) and orientation.
  { name: 'TOUCH_MFD_RANGE_IN', label: '+', screen: 'mfd', x0: 710, x1: 770, y0: 70, y1: 130 },
  { name: 'TOUCH_MFD_RANGE_OUT', label: '−', screen: 'mfd', x0: 710, x1: 770, y0: 140, y1: 200 },
  { name: 'TOUCH_MFD_ORIENT', screen: 'mfd', x0: 290, x1: 470, y0: 8, y1: 52 },
  // The engine strip (for pointing at the gauges).
  { name: 'TOUCH_MFD_EIS', screen: 'mfd', x0: 2, x1: MFD.eis.x1 - 2, y0: 2, y1: VH - 2 },
  // PFD: the CDI (navigation source) button.
  { name: 'TOUCH_PFD1_CDI', label: 'CDI', screen: 'pfd1', x0: 16, x1: 196, y0: 752, y1: 796 },
];
