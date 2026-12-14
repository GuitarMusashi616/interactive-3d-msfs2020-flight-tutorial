/** Glue between procedure steps and the simulation: CDU key tokens, fast-forwarding, hints. */
import { DATA, type Procedure, type Step } from '../data/schema';
import { CDU_KEYS, type CduKey } from './fms';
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

/** The state a step leaves behind (used by Skip and when jumping ahead). */
export function applyStep(s: SimState, step: Step): SimState {
  let next = s;
  if (step.kind === 'cdu' && step.keys) next = replayCdu(next, parseKeys(step.keys));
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
