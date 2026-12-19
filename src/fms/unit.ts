/**
 * What every FMS front end shares: the scratchpad and page helpers, screen building blocks, the
 * keyboard keys common to all units, and the entry points that hand a key press or a render to the
 * aircraft's front end (its definition's `fms`).
 */
import type { Draft } from 'immer';
import { definitionOf } from '../aircraft/definitions';
import type { AircraftId } from '../aircraft/ids';
import { PROFILES } from '../aircraft';
import { initialFmsCore } from './plan';
import type { CduKey, CduLine, CduScreen, Color, FmsContext, FmsFrontEnd, FmsState, Seg } from './types';

type D = Draft<FmsState>;

/** The aircraft's FMS front end (its code must be loaded). */
export const frontEndOf = (aircraft: AircraftId): FmsFrontEnd => definitionOf(aircraft).fms;

export function pressFms(f: FmsState, key: CduKey, ctx: FmsContext): FmsState {
  return frontEndOf(ctx.aircraft).press(f, key, ctx);
}

export function renderFms(f: FmsState, ctx: FmsContext): CduScreen {
  return frontEndOf(ctx.aircraft).render(f, ctx);
}

/** The FMS state at power-up: the core, on the profile's start page, plus the front end's section. */
export function initialFms(aircraft: AircraftId): FmsState {
  const fe = frontEndOf(aircraft);
  return { ...initialFmsCore(PROFILES[aircraft].fms.startPage), [fe.key]: fe.init() };
}

// ───────────────────────────── scratchpad and pages ─────────────────────────────

/** Keys that type a character other than their name. */
export const CHAR: Partial<Record<CduKey, string>> = { DIV: '/', DOT: '.', SP: ' ', PLUSMINUS: '-' };

/** The character a key types (letters, digits, / . space -), or undefined. */
export const charOfKey = (key: CduKey): string | undefined => (key.length === 1 ? key : CHAR[key]);

/** Take the scratchpad (and clear it). */
export function take(f: D): string {
  const s = f.scratch;
  f.scratch = '';
  return s;
}

export function goPage(f: D, page: string, num = 1) {
  f.page = page;
  f.pageNum = num;
}

/** A line-select key: side and row (1..6), or null. */
export function lskOf(key: CduKey): [side: 'L' | 'R', n: number] | null {
  const m = /^([LR])([1-6])$/.exec(key);
  return m ? [m[1] as 'L' | 'R', Number(m[2])] : null;
}

/** Keyboard keys every unit has: letters, digits, / . space ± and Backspace / Delete (CLR); F1–F6 = LSKs (Shift: right). */
export function typingKey(e: KeyboardEvent): CduKey | null {
  const k = e.key;
  if (/^[a-z0-9]$/i.test(k)) return k.toUpperCase() as CduKey;
  if (k === '/') return 'DIV';
  if (k === '.') return 'DOT';
  if (k === ' ') return 'SP';
  if (k === '-' || k === '+') return 'PLUSMINUS';
  if (k === 'Backspace' || k === 'Delete') return 'CLR';
  return null;
}

export function lskFromKeyboard(e: KeyboardEvent): CduKey | null {
  const fk = /^F([1-6])$/.exec(e.key);
  return fk ? (`${e.shiftKey ? 'R' : 'L'}${fk[1]}` as CduKey) : null;
}

// ───────────────────────────── screen ─────────────────────────────

export const sg = (t: string, c: Color = 'w', s = false): Seg => ({ t, c, s });
export const blankRows = () => Array.from({ length: 6 }, () => ({ label: {} as CduLine, data: {} as CduLine }));
export const boxes = (n: number) => '□'.repeat(n);
export const dashes = (n: number) => '-'.repeat(n);

/** A screen being built: `set(row, side, label, data)` fills one of the six rows. */
export function screenRows() {
  const rows = blankRows();
  const set = (i: number, side: 'left' | 'right' | 'center', label: Seg[] | null, data: Seg[] | null) => {
    if (label) rows[i - 1].label[side] = label;
    if (data) rows[i - 1].data[side] = data;
  };
  return { rows, set };
}
