import { useEffect, useRef, type CSSProperties } from 'react';
import { useTrainer } from '../store';
import { keyFromKeyboard, type CduKey } from '../sim/fms';
import { getSimState, useSim } from '../sim/sim';
import { drawCdu } from '../displays/draw';

const FN_ROWS: [CduKey, string][][] = [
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
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('') as CduKey[];
const NUM: [CduKey, string][] = [
  ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['7', '7'], ['8', '8'], ['9', '9'],
  ['DOT', '.'], ['0', '0'], ['PLUSMINUS', '+/-'], ['DIV', '/'], ['SP', 'SP'], ['CLR', 'CLR'],
];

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
      const k = keyFromKeyboard(e);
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

  useEffect(() => {
    if (!open) return;
    const draw = () => {
      const c = ref.current;
      if (!c) return;
      const g = c.getContext('2d')!;
      const s = getSimState();
      if (s.elec.battery === 'OFF' || !s.elec.avionics) {
        g.fillStyle = '#020304';
        g.fillRect(0, 0, c.width, c.height);
        g.fillStyle = '#556';
        g.font = '20px sans-serif';
        g.textAlign = 'center';
        g.fillText('CDU unpowered (AVIONICS off)', c.width / 2, c.height / 2);
      } else drawCdu(g, c.width, c.height, s);
    };
    draw();
    return useSim.subscribe((s, prev) => {
      if (s.fms !== prev.fms || s.elec !== prev.elec) draw();
    });
  }, [open]);

  if (!open) return null;
  const k = (key: CduKey, label: string, cls = '', style?: CSSProperties) => (
    <button key={key} className={`cdu-key ${cls}`} style={style} title={key} onMouseDown={(e) => e.preventDefault()} onClick={() => cduKey(key)}>
      {label}
    </button>
  );
  return (
    <div className={`cdu-pop ${focused ? 'focused' : ''}`} onMouseDown={() => setFocused(true)} role="group" aria-label="Pop-out CDU">
      <div className="cdu-pop-head">
        <span>CDU (pilot) {focused ? '· keyboard on' : '· click to type'}</span>
        <button className="icon" onClick={toggle} aria-label="Close pop-out CDU">
          ×
        </button>
      </div>
      <div className="cdu-face">
        <div className="lsk-col">{(['L1', 'L2', 'L3', 'L4', 'L5', 'L6'] as CduKey[]).map((x, i) => k(x, '—', 'lsk', lskPos(i)))}</div>
        <canvas ref={ref} width={620} height={500} className="cdu-screen" />
        <div className="lsk-col">{(['R1', 'R2', 'R3', 'R4', 'R5', 'R6'] as CduKey[]).map((x, i) => k(x, '—', 'lsk', lskPos(i)))}</div>
      </div>
      {FN_ROWS.map((row, i) => (
        <div className="cdu-row" key={i}>
          {row.map(([key, label]) => k(key, label, key === 'EXEC' ? 'exec' : 'fn'))}
        </div>
      ))}
      <div className="cdu-grid">{ALPHA.map((a) => k(a, a))}</div>
      <div className="cdu-grid">{NUM.map(([key, label]) => k(key, label, key === 'CLR' ? 'fn' : ''))}</div>
      <div className="small muted">Keys: letters/digits · / . - · Space · Backspace = CLR · Enter = EXEC · F1–F6 = 1L–6L · Shift+F1–F6 = 1R–6R · PgUp/PgDn = PREV/NEXT</div>
    </div>
  );
}
