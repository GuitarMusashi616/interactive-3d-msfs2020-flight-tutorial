import type { Step } from '../data/schema';
import { DETENTS, derived, getPath, type SimState } from '../sim/sim';

const LABELS: Record<string, string> = {
  'fgc.altSel': 'ALT SEL',
  'fgc.hdgBug': 'HDG bug',
  'fgc.spd': 'Speed target',
  'fgc.vsTarget': 'VS target',
  'fgc.crs1': 'CRS1',
  'fgc.baro': 'Baro',
  'throttle.0': 'L throttle',
  'throttle.1': 'R throttle',
  flaps: 'Flaps',
  'flight.ias': 'Speed',
  'flight.agl': 'Height',
  'flight.alt': 'Altitude',
  'eng.0.n2': 'L N2',
  'eng.1.n2': 'R N2',
};

function fmt(path: string, v: unknown): string {
  if (path.startsWith('throttle.') && typeof v === 'number') return DETENTS[v] ?? String(v);
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(1);
  return String(v);
}

/** "ALT SEL 3000 → 5000" style progress lines for numeric expectations the user dials in. */
export function progressLines(step: Step | undefined, s: SimState): string[] {
  if (!step?.expect) return [];
  const d = derived(s);
  const out: string[] = [];
  for (const [path, exp] of Object.entries(step.expect)) {
    const label = LABELS[path];
    if (!label) continue;
    const v = getPath(d, path);
    if (typeof exp === 'number') out.push(`${label}: ${fmt(path, v)} → ${fmt(path, exp)}`);
    else if (exp && typeof exp === 'object' && ('min' in exp || 'max' in exp)) {
      const lim = [exp.min != null ? `≥ ${exp.min}` : '', exp.max != null ? `≤ ${exp.max}` : ''].filter(Boolean).join(' ');
      out.push(`${label}: ${fmt(path, typeof v === 'number' ? Math.round(v) : v)} (${lim})`);
    }
  }
  return out;
}
