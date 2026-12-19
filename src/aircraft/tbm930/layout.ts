/**
 * Where things are on the GTC screen, as fractions of its width and height (0,0 = top left): used by
 * the drawing (draw.ts) and by the click boxes laid over the screen mesh (cockpit.ts).
 */
import type { CduKey } from '../../fms/types';
import { GTC_BAR, GTC_KEYPAD } from './gtc';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const TOP = 0.1;
const ROW_H = 0.128;
const PANE = 0.585;

/** Title bar (not a button: a click there focuses the GTC for keyboard typing). */
export const GTC_TITLE: Rect = { x: 0, y: 0, w: 1, h: 0.09 };

/** The touch button of line-select key `side` + `n` (1..6). */
export function gtcButton(side: 'L' | 'R', n: number): Rect {
  const w = (PANE - 0.02) / 2;
  return { x: side === 'L' ? 0.01 : 0.01 + w + 0.005, y: TOP + (n - 1) * ROW_H, w: w - 0.005, h: ROW_H - 0.01 };
}

/** The keypad's entry line. */
export const GTC_ENTRY: Rect = { x: 0.6, y: TOP, w: 0.39, h: 0.08 };

const KEY_TOP = 0.19;
const KEY_ROWS = GTC_KEYPAD.length;
const KEY_COLS = GTC_KEYPAD[0].length;
const KEY_H = (0.87 - KEY_TOP) / KEY_ROWS;
const KEY_W = 0.39 / KEY_COLS;

/** Keypad keys and bottom bar keys with their rectangles. */
export function gtcKeys(): { key: CduKey; r: Rect }[] {
  const out: { key: CduKey; r: Rect }[] = [];
  GTC_KEYPAD.forEach((row, i) =>
    row.forEach((key, j) => {
      if (key) out.push({ key, r: { x: 0.6 + j * KEY_W + 0.003, y: KEY_TOP + i * KEY_H + 0.004, w: KEY_W - 0.006, h: KEY_H - 0.008 } });
    }),
  );
  GTC_BAR.forEach((key, i) => {
    const r = key === 'ENT' ? { x: 0.6, y: 0.885, w: 0.39, h: 0.1 } : { x: 0.01 + i * 0.115, y: 0.885, w: 0.105, h: 0.1 };
    out.push({ key, r });
  });
  return out;
}

/** Labels of the keys that do not show their own name. */
export const GTC_KEY_LABEL: Partial<Record<CduKey, string>> = {
  DOT: '.',
  DIV: '/',
  PLUSMINUS: '-',
  SP: 'SPC',
  CLR: 'BKSP',
  ENT: 'ENTER',
  PREV: '▲',
  NEXT: '▼',
};

/** Name of the generated click box of a GTC key (see cockpit.ts; controls.json maps cdu.<key> to it). */
export const gtcBoxName = (key: string) => `GEN_GTC_${key}`;
