/**
 * What every FMS front end shares: the scratchpad and page helpers, screen building blocks, the
 * keyboard keys common to all units, and the entry points that hand a key press or a render to the
 * aircraft's front end (its definition's `fms`).
 */
import type { Draft } from 'immer';
import { definitionOf } from '../aircraft/definitions';
import type { AircraftId } from '../aircraft/ids';
import { PROFILES } from '../aircraft';
import { initialFmsCore, pageOf, setCurrentKey } from './plan';
import { formatLatLon } from '../sim/navdb';
import type { CduKey, CduLine, CduScreen, Color, FmsContext, FmsFrontEnd, FmsState, Seg } from './types';

type D = Draft<FmsState>;

/** The aircraft's FMS front end (its code must be loaded). */
export const frontEndOf = (aircraft: AircraftId): FmsFrontEnd => definitionOf(aircraft).fms;

export function pressFms(f: FmsState, key: CduKey, ctx: FmsContext): FmsState {
  const fe = frontEndOf(ctx.aircraft);
  if (f.page === SELWPT && f.select && ctx.powered) return pressSelect(f, key, ctx, fe);
  setCurrentKey(key);
  return fe.press(f, key, ctx);
}

export function renderFms(f: FmsState, ctx: FmsContext): CduScreen {
  if (f.page === SELWPT && f.select) return renderSelect(f);
  return frontEndOf(ctx.aircraft).render(f, ctx);
}

// ───────────────────────────── SELECT WPT (fixes of the same name) ─────────────────────────────

/** The page every unit shows when a typed ident names several fixes (plan.ts resolveFix). */
export const SELWPT = 'SELWPT';
const PER_PAGE = 5;

function pressSelect(f: FmsState, key: CduKey, ctx: FmsContext, fe: FmsFrontEnd): FmsState {
  const sel = f.select!;
  const back = { ...f, page: sel.page, pageNum: sel.pageNum, scratch: sel.scratch, msg: null };
  const pages = Math.max(1, Math.ceil(sel.cands.length / PER_PAGE));
  if (fe.rotaryCursor && (key === 'OUTER_UP' || key === 'OUTER_DOWN')) {
    const direction = key === 'OUTER_UP' ? 1 : -1;
    const i = Math.max(0, Math.min(sel.cands.length - 1, (f.pageNum - 1) * PER_PAGE + (sel.cursor ?? 0) + direction));
    return { ...f, pageNum: Math.floor(i / PER_PAGE) + 1, select: { ...sel, cursor: i % PER_PAGE } };
  }
  if (key === 'NEXT' || key === 'PREV' || key === 'R6') {
    const n = key === 'PREV' ? ((f.pageNum + pages - 2) % pages) + 1 : (f.pageNum % pages) + 1;
    return { ...f, pageNum: n };
  }
  if (key === 'L6' || key === 'CLR' || key === 'BACK') return { ...back, select: null };
  const lsk = key === 'ENT' && fe.rotaryCursor ? ['L', (sel.cursor ?? 0) + 1] as const : lskOf(key);
  if (!lsk || lsk[1] > PER_PAGE) return f;
  const c = sel.cands[(f.pageNum - 1) * PER_PAGE + lsk[1] - 1];
  if (!c) return f;
  // Make the entry again, with the choice.
  setCurrentKey(sel.key);
  const after = fe.press({ ...back, select: { ...sel, chosen: { lat: c.lat, lon: c.lon } } }, sel.key as CduKey, ctx);
  return after.select?.chosen ? { ...after, select: null } : after;
}

const KIND_NAME: Record<string, string> = { wpt: 'WPT', vor: 'VOR', ndb: 'NDB', airport: 'APT', rwy: 'RWY' };

function renderSelect(f: FmsState): CduScreen {
  const sel = f.select!;
  const { rows, set } = screenRows();
  const { items, first, pages } = pageOf(sel.cands, f.pageNum, PER_PAGE);
  items.forEach((c, k) => {
    const freq = c.freq ? `  ${c.kind === 'vor' ? c.freq.toFixed(2) : Math.round(c.freq)}` : '';
    set(k + 1, 'left', [sg(`${KIND_NAME[c.kind] ?? c.kind.toUpperCase()} ${c.region ?? ''}${freq}`, 'w', true)], [sg(`${sel.cursor === k ? '›' : ''}${sel.ident}`, 'c'), sg(` ${formatLatLon(c.lat, c.lon).replace(/°/g, '')}`, 'g', true)]);
    set(k + 1, 'right', null, [sg(`${c.distNm}NM`, 'w', true)]);
    void first;
  });
  set(6, 'left', [sg('-------------------------', 'w', true)], [sg('<CANCEL')]);
  if (pages > 1) set(6, 'right', null, [sg('NEXT>')]);
  return { title: { center: [sg('SELECT DESIRED WPT')], right: [sg(`${Math.min(f.pageNum, pages)}/${pages}`, 'w', true)] }, rows, scratch: [sg(sel.scratch)], exec: false };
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
