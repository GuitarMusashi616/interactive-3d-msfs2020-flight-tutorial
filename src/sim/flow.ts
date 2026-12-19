/** Glue between procedure steps and the simulation: CDU key tokens, fast-forwarding, hints. */
import { DATA, type Procedure, type Step } from '../data/schema';
import { CDU_KEYS, type CduKey } from '../fms/types';
import { applyPatch, applyPreset, initialSim, replayCdu, type SimState } from './sim';

const KEYSET = new Set<string>(CDU_KEYS);
const CHAR_KEY: Record<string, CduKey> = { '/': 'DIV', '.': 'DOT', ' ': 'SP', '-': 'PLUSMINUS' };

/** ["FPLN", "KJFK", "L1"] → FPLN, K, J, F, K, L1. Tokens that are key names are pressed, others typed. */
export function parseKeys(tokens: string[]): CduKey[] {
  const out: CduKey[] = [];
  for (const t of tokens) {
    if (t.length > 1 && KEYSET.has(t)) out.push(t as CduKey);
    else for (const ch of t) out.push((CHAR_KEY[ch] ?? ch) as CduKey);
  }
  return out;
}

const KEY_LABEL: Partial<Record<string, string>> = { DEPARR: 'DEP/ARR', PLUSMINUS: '+/-' };

/** Human-readable entry: "FPLN → type KJFK → LSK 1L". */
export function entryHint(tokens: string[]): string {
  return tokens
    .map((t) => {
      const lsk = /^([LR])([1-6])$/.exec(t);
      if (lsk) return `LSK ${lsk[2]}${lsk[1]}`;
      if (t.length > 1 && KEYSET.has(t)) return KEY_LABEL[t] ?? t;
      return `type ${t}`;
    })
    .join(' → ');
}

const KEY_CHAR = Object.fromEntries(Object.entries(CHAR_KEY).map(([ch, key]) => [key, ch])) as Partial<Record<CduKey, string>>;
const charOf = (k: CduKey) => KEY_CHAR[k] ?? (k.length === 1 ? k : null);

/**
 * The next key of a CDU step. `at` is where the current entry starts in the key sequence (everything
 * before it is done); the rest follows from the scratchpad itself, so typos (→ CLR) and corrections
 * are always right, whichever way the keys were pressed.
 */
export function nextCduKey(step: Step | undefined, at: number, scratch: string): CduKey | null {
  if (step?.kind !== 'cdu' || !step.keys) return null;
  const seq = parseKeys(step.keys);
  const start = at < seq.length ? at : 0;
  let text = '';
  let i = start;
  for (; i < seq.length; i++) {
    const ch = charOf(seq[i]);
    if (ch === null) break;
    text += ch;
  }
  if (scratch === text) return seq[i] ?? null;
  return text.startsWith(scratch) ? seq[start + scratch.length] : 'CLR';
}

/** `at` after pressing `key`: it moves on once an entry is complete and its function / select key is pressed. */
export function afterCduKey(step: Step | undefined, at: number, scratch: string, key: CduKey): number {
  if (step?.kind !== 'cdu' || !step.keys || charOf(key) !== null || key === 'CLR' || nextCduKey(step, at, scratch) !== key) return at;
  const seq = parseKeys(step.keys);
  return seq.indexOf(key, at < seq.length ? at : 0) + 1;
}

/** The state a step leaves behind (used by Skip and when jumping ahead). */
export function applyStep(s: SimState, step: Step): SimState {
  let next = s;
  if (step.kind === 'cdu' && step.keys) {
    // A skipped entry replaces any partial field still being edited.
    if (s.fms.mcdu?.mfdEdit) next = replayCdu(next, ['BACK']);
    next = replayCdu(next, parseKeys(step.keys));
  }
  return applyPatch(next, step.expect, step.set);
}

/**
 * Start state for a procedure (and optionally a step inside it): cold & dark, plus every earlier
 * procedure's steps applied in flight order, then the procedure's own start preset.
 */
export function computeStart(proc: Procedure, stepIndex = 0): SimState {
  let s = initialSim();
  for (const p of DATA.procedures) {
    if (p.order >= proc.order) break;
    if (p.start) s = applyPreset(s, p.start);
    for (const st of p.steps) s = applyStep(s, st);
  }
  if (proc.start) s = applyPreset(s, proc.start);
  for (const st of proc.steps.slice(0, stepIndex)) s = applyStep(s, st);
  // Fresh CDU screen for the new lesson.
  return { ...s, fms: { ...s.fms, page: s.fms.page, scratch: '', msg: null } };
}
