import { useEffect, useRef, type CSSProperties } from 'react';
import { useTrainer } from '../store';
import { keyFromKeyboard, type CduKey } from '../sim/fms';
import { getSimState, power, useSim } from '../sim/sim';
import { PROFILES } from '../aircraft';
import { drawCdu } from '../displays/draw';

const CJ4_FN_ROWS: [CduKey, string][][] = [
  [
    ['IDX', 'IDX'],
    ['FPLN', 'FPLN'],
    ['LEGS', 'LEGS'],
    ['DEPARR', 'DEP ARR'],
    ['PERF', 'PERF'],
  ],
  [
    ['DIR', 'DIR'],
    ['TUN', 'TUN'],
    ['PREV', 'PREV'],
    ['NEXT', 'NEXT'],
    ['EXEC', 'EXEC'],
  ],
];
/** A320 MCDU function keys (the real layout, top to bottom). */
const MCDU_FN_ROWS: [CduKey, string][][] = [
  [
    ['DIR', 'DIR'],
    ['PROG', 'PROG'],
    ['PERF', 'PERF'],
    ['INIT', 'INIT'],
    ['DATA', 'DATA'],
  ],
  [
    ['FPLN', 'F-PLN'],
    ['RADNAV', 'RAD NAV'],
    ['FUELPRED', 'FUEL PRED'],
    ['SECFPLN', 'SEC F-PLN'],
    ['ATCCOMM', 'ATC COMM'],
    ['MENU', 'MCDU MENU'],
  ],
  [
    ['AIRPORT', 'AIR PORT'],
    ['PREV', '←'],
    ['UP', '↑'],
    ['NEXT', '→'],
    ['DOWN', '↓'],
  ],
];
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('') as CduKey[];
const NUM: [CduKey, string][] = [
  ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['7', '7'], ['8', '8'], ['9', '9'],
  ['DOT', '.'], ['0', '0'], ['PLUSMINUS', '+/-'], ['DIV', '/'], ['SP', 'SP'], ['CLR', 'CLR'],
];
const MCDU_NUM: [CduKey, string][] = [...NUM.slice(0, 12), ['DIV', '/'], ['SP', 'SP'], ['OVFY', 'OVFY'], ['CLR', 'CLR']];

/** LSKs line up with the CDU's data lines (rows 2, 4 … 12 of 14). */
const lskPos = (i: number): CSSProperties => ({ top: `${((2 * (i + 1) + 0.5) / 14) * 100}%` });

/** Global keyboard → CDU while the CDU is focused (click the 3D CDU screen or the pop-out). */
export function useCduKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = useTrainer.getState();
      if (!t.cduFocused) return;
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
      if (e.key === 'Escape') {
        t.setCduFocused(false);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = keyFromKeyboard(e, getSimState().aircraft);
      if (!k) return;
      e.preventDefault();
      t.cduKey(k);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** A 2D copy of the pilot's CDU (like MSFS's pop-out), clickable and keyboard-enabled. */
export function CduPopout() {
  const open = useTrainer((s) => s.cduPopout);
  const focused = useTrainer((s) => s.cduFocused);
  const cduKey = useTrainer((s) => s.cduKey);
  const setFocused = useTrainer((s) => s.setCduFocused);
  const toggle = useTrainer((s) => s.toggleCduPopout);
  const ref = useRef<HTMLCanvasElement>(null);
  const aircraft = useSim((s) => s.aircraft);
  const profile = PROFILES[aircraft];

  useEffect(() => {
    if (!open) return;
    const draw = () => {
      const c = ref.current;
      if (!c) return;
      const g = c.getContext('2d')!;
      const s = getSimState();
      if (!power.avionics(s)) {
        g.fillStyle = '#020304';
        g.fillRect(0, 0, c.width, c.height);
        g.fillStyle = '#556';
        g.font = '20px sans-serif';
        g.textAlign = 'center';
        g.fillText(s.aircraft === 'a320' ? 'MCDU unpowered (no AC power)' : 'CDU unpowered (AVIONICS off)', c.width / 2, c.height / 2);
      } else drawCdu(g, c.width, c.height, s);
    };
    draw();
    return useSim.subscribe((s, prev) => {
      if (s.fms !== prev.fms || s.elec !== prev.elec || s.ab !== prev.ab || s.eng !== prev.eng) draw();
    });
  }, [open, aircraft]);

  if (!open) return null;
  const mcdu = aircraft === 'a320';
  const k = (key: CduKey, label: string, cls = '', style?: CSSProperties) => (
    <button key={key} className={`cdu-key ${cls}`} style={style} title={key} onMouseDown={(e) => e.preventDefault()} onClick={() => cduKey(key)}>
      {label}
    </button>
  );
  return (
    <div className={`cdu-pop ${focused ? 'focused' : ''}`} onMouseDown={() => setFocused(true)} role="group" aria-label={`Pop-out ${profile.cduName}`}>
      <div className="cdu-pop-head">
        <span>
          {profile.cduName} (captain) {focused ? '· keyboard on' : '· click to type'}
        </span>
        <button className="icon" onClick={toggle} aria-label={`Close pop-out ${profile.cduName}`}>
          ×
        </button>
      </div>
      <div className="cdu-face">
        <div className="lsk-col">{(['L1', 'L2', 'L3', 'L4', 'L5', 'L6'] as CduKey[]).map((x, i) => k(x, '—', 'lsk', lskPos(i)))}</div>
        <canvas ref={ref} width={620} height={500} className="cdu-screen" />
        <div className="lsk-col">{(['R1', 'R2', 'R3', 'R4', 'R5', 'R6'] as CduKey[]).map((x, i) => k(x, '—', 'lsk', lskPos(i)))}</div>
      </div>
      {(mcdu ? MCDU_FN_ROWS : CJ4_FN_ROWS).map((row, i) => (
        <div className="cdu-row" key={i}>
          {row.map(([key, label]) => k(key, label, key === 'EXEC' ? 'exec' : 'fn'))}
        </div>
      ))}
      <div className="cdu-grid">{ALPHA.map((a) => k(a, a))}</div>
      <div className="cdu-grid">{(mcdu ? MCDU_NUM : NUM).map(([key, label]) => k(key, label, key === 'CLR' || key === 'OVFY' ? 'fn' : ''))}</div>
      <div className="small muted">
        {mcdu
          ? 'Keys: letters/digits · / . - · Space · Backspace = CLR · F1–F6 = 1L–6L · Shift+F1–F6 = 1R–6R · PgUp/PgDn = ← / → · Shift+PgUp/PgDn = ↑ / ↓'
          : 'Keys: letters/digits · / . - · Space · Backspace = CLR · Enter = EXEC · F1–F6 = 1L–6L · Shift+F1–F6 = 1R–6R · PgUp/PgDn = PREV/NEXT'}
      </div>
    </div>
  );
}
