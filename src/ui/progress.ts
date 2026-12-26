import type { Step } from '../data/schema';
import { derived, getPath, type SimState } from '../sim/sim';
import { leverLabel, PROFILES } from '../aircraft';

const LABELS: Record<string, string> = {
  'fgc.altSel': 'ALT SEL',
  'fgc.hdgBug': 'HDG bug',
  'fgc.spd': 'Speed target',
  'fgc.vsTarget': 'VS target',
  'fgc.crs1': 'CRS1',
  'fgc.baro': 'Baro',
  'levers.0': 'L throttle',
  'levers.1': 'R throttle',
  flaps: 'Flaps',
  'flight.ias': 'Speed',
  'flight.gs': 'Ground speed',
  'flight.agl': 'Height',
  'flight.alt': 'Altitude',
  'eng.0.n2': 'L N2',
  'eng.1.n2': 'R N2',
  'sys.apu.n': 'APU N',
  'sys.adirs.align': 'IRS align',
  'sys.engStart.mode': 'ENG MODE',
  'sys.map.range': 'ND range',
};

function fmt(path: string, v: unknown, s: SimState): string {
  const p = PROFILES[s.aircraft];
  if (path.startsWith('levers.') && typeof v === 'number') return leverLabel(s, v);
  if (path === 'flaps' && typeof v === 'number') return p.flapLabel(v);
  if (path === 'sys.adirs.align' && typeof v === 'number') return `${Math.round(v * 100)} %`;
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(1);
  return String(v);
}

/** "ALT SEL 3000 → 5000" style progress lines for numeric expectations the user dials in. */
export function progressLines(step: Step | undefined, s: SimState): string[] {
  if (!step?.expect) return [];
  const d = derived(s);
  const out: string[] = [];
  if (('taxi.linedUp' in step.expect || 'taxi.atStand' in step.expect) && s.flight.onGround)
    out.push(`${d.taxi.toGo} m to go · ${Math.round(s.flight.gs)} kt${d.taxi.onPavement ? '' : ' · off the taxiway!'}`);
  for (const [path, exp] of Object.entries(step.expect)) {
    const engine = /^eng\.(\d+)\.n2$/.exec(path);
    const lever = /^levers\.(\d+)$/.exec(path);
    const label = s.levers.length > 2 && lever ? `Thrust lever ${Number(lever[1]) + 1}`
      : s.levers.length > 2 && engine ? `Engine ${Number(engine[1]) + 1} N2` : LABELS[path];
    if (!label) continue;
    const v = getPath(d, path);
    if (typeof exp === 'number') out.push(`${label}: ${fmt(path, v, s)} → ${fmt(path, exp, s)}`);
    else if (exp && typeof exp === 'object' && ('min' in exp || 'max' in exp)) {
      const lim = [exp.min != null ? `≥ ${exp.min}` : '', exp.max != null ? `≤ ${exp.max}` : ''].filter(Boolean).join(' ');
      out.push(`${label}: ${fmt(path, typeof v === 'number' && path !== 'sys.adirs.align' ? Math.round(v) : v, s)} (${lim})`);
    }
  }
  return out;
}

let cache: { step: Step | undefined; s: SimState | null; text: string } = { step: undefined, s: null, text: '' };

/**
 * `progressLines` as one string, for store selectors: several components show it, and each runs its
 * selector on every sim tick, so the last result is kept for the same step and state.
 */
export function progressText(step: Step | undefined, s: SimState): string {
  if (cache.step !== step || cache.s !== s) cache = { step, s, text: progressLines(step, s).join(' · ') };
  return cache.text;
}
