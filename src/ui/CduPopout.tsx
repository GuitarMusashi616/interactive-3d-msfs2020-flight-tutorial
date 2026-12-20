import { useEffect, useRef, type CSSProperties } from 'react';
import { useTrainer } from '../store';
import type { CduKey } from '../fms/types';
import { frontEndOf } from '../fms/unit';
import { getSimState, power, useSim } from '../sim/sim';
import { PROFILES } from '../aircraft';
import { drawCdu } from '../displays/cdu';
import { definitionOf } from '../aircraft/definitions';
import { currentStep } from '../store';
import { entryHint } from '../sim/flow';
import { useConfig } from '../config';
import { useNextCduKey } from './useNextCduKey';
import { touchText, useMobile } from '../mobile';

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('') as CduKey[];
/** LSKs line up with the CDU's data lines (rows 2, 4 … 12 of 14). */
const lskPos = (i: number): CSSProperties => ({ top: `${((2 * (i + 1) + 0.5) / 14) * 100}%` });

/**
 * Are key presses going to the CDU? Only while it is focused (its screen or a key clicked, or the pop-out),
 * whatever the lesson step: otherwise the keyboard flies the aircraft. Esc or a click elsewhere leaves it.
 */
export function cduKeyboardOn(): boolean {
  const t = useTrainer.getState();
  return t.cduFocused && t.modelStatus === 'ready' && !t.inspector && !useConfig.getState().menuOpen;
}

/** A CDU step and the keyboard is not on the CDU: say how to type, once in a while. */
let hintAt = 0;

/** Global keyboard → CDU, while the CDU is focused (click its screen, one of its keys, or the pop-out). */
export function useCduKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = useTrainer.getState();
      if (!cduKeyboardOn()) {
        const el = e.target as HTMLElement | null;
        if (currentStep(t)?.kind !== 'cdu' || t.modelStatus !== 'ready' || e.ctrlKey || e.metaKey || e.altKey || (el && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(el.tagName))) return;
        if (!frontEndOf(getSimState().aircraft).keyboard(e) || Date.now() - hintAt < 8000) return;
        hintAt = Date.now();
        const name = PROFILES[getSimState().aircraft].cduName;
        useTrainer.setState({ feedback: { kind: 'info', text: `To type on the ${name}, click its screen (or one of its keys) first. The keyboard flies the aircraft until then.`, at: Date.now() } });
        return;
      }
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
      // Someone who tabbed to a button presses it with Enter / Space.
      if (!t.cduFocused && el?.matches('button:focus-visible') && /^( |Enter)$/.test(e.key)) return;
      if (e.key === 'Escape') {
        if (getSimState().fms.mcdu?.mfdEdit) t.cduKey('BACK');
        t.setCduFocused(false);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.repeat && e.key !== 'Backspace') return;
      const k = frontEndOf(getSimState().aircraft).keyboard(e);
      if (!k) return;
      e.preventDefault();
      t.cduKey(k);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** A 2D copy of the pilot's CDU, clickable and keyboard-enabled. */
export function CduPopout() {
  const open = useTrainer((s) => s.cduPopout);
  const focused = useTrainer((s) => s.cduFocused);
  const cduKey = useTrainer((s) => s.cduKey);
  const setFocused = useTrainer((s) => s.setCduFocused);
  const toggle = useTrainer((s) => s.toggleCduPopout);
  const ref = useRef<HTMLCanvasElement>(null);
  const aircraft = useSim((s) => s.aircraft);
  const profile = PROFILES[aircraft];
  const displays = open ? definitionOf(aircraft).displays : undefined;
  const mobile = useMobile();
  const step = useTrainer(currentStep);
  const learn = useTrainer((s) => s.mode === 'learn' || s.hintRevealed);
  const skip = useTrainer((s) => s.skip);
  const stepNo = useTrainer((s) => s.stepIndex + 1);
  const nextKey = useNextCduKey();
  // The sheet closes by itself when the lesson leaves the CDU.
  const wasCdu = useRef(false);
  useEffect(() => {
    if (mobile && wasCdu.current && step?.kind !== 'cdu') useTrainer.setState({ cduPopout: false });
    wasCdu.current = step?.kind === 'cdu';
  }, [mobile, step]);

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
        g.fillText(`${profile.cduName} unpowered (${profile.fms.unpowered})`, c.width / 2, c.height / 2);
      } else if (displays?.cduHit) displays.draw('cdu1', g, c.width, c.height, s);
      else drawCdu(g, c.width, c.height, s);
    };
    draw();
    return useSim.subscribe((s, prev) => {
      if (s.fms !== prev.fms || s.sys !== prev.sys || s.eng !== prev.eng) draw();
    });
  }, [open, aircraft]);

  if (!open) return null;
  const pad = frontEndOf(aircraft).pad;
  const k = (key: CduKey, label: string, cls = '', style?: CSSProperties) => (
    <button key={key} className={`cdu-key ${cls} ${key === nextKey ? 'next' : ''}`} style={style} title={key} onMouseDown={(e) => e.preventDefault()} onClick={() => cduKey(key)}>
      {label}
    </button>
  );
  return (
    <div className={`cdu-pop ${focused ? 'focused' : ''}`} onMouseDown={() => !mobile && setFocused(true)} role="group" aria-label={`Pop-out ${profile.cduName}`}>
      <div className="cdu-pop-head">
        {mobile && step?.kind === 'cdu' ? (
          <div className="cdu-step">
            <div>
              <span className="step-no">{stepNo}</span> {touchText(step.instruction)}
            </div>
            {learn && step.keys && <div className="callout-keys">{step.keyHint ?? entryHint(step.keys)}</div>}
          </div>
        ) : mobile ? (
          <span className="cdu-step">{profile.cduName}</span>
        ) : (
        <span>
          {profile.cduName} (captain) {focused ? '· keyboard on' : '· click to type'}
        </span>
        )}
        {mobile && step?.kind === 'cdu' && <button onClick={skip}>Skip</button>}
        <button className="icon" onClick={toggle} aria-label={`Close pop-out ${profile.cduName}`}>
          ×
        </button>
      </div>
      {displays?.cduHit ? (
        <canvas ref={ref} width={640} height={800} className="mfd-screen" aria-label="FMS multifunction display"
          onClick={e => {
            const r = e.currentTarget.getBoundingClientRect();
            const key = displays.cduHit?.(getSimState(), (e.clientX-r.left)/r.width, (e.clientY-r.top)/r.height);
            if (key) cduKey(key);
          }} />
      ) : <div className="cdu-face">
        <div className="lsk-col">{(['L1', 'L2', 'L3', 'L4', 'L5', 'L6'] as CduKey[]).map((x, i) => k(x, '—', 'lsk', lskPos(i)))}</div>
        <canvas ref={ref} width={620} height={500} className="cdu-screen" />
        <div className="lsk-col">{(['R1', 'R2', 'R3', 'R4', 'R5', 'R6'] as CduKey[]).map((x, i) => k(x, '—', 'lsk', lskPos(i)))}</div>
      </div>}
      <div className="cdu-keys">
        {pad.fn.map((row, i) => (
          <div className="cdu-row" key={i} style={mobile ? { gridTemplateColumns: `repeat(${row.length}, 1fr)` } : undefined}>
            {row.map(([key, label]) => k(key, label, key === 'EXEC' ? 'exec' : 'fn'))}
          </div>
        ))}
        <div className="cdu-grid">{ALPHA.map((a) => k(a, a))}</div>
        <div className="cdu-grid">{pad.num.map(([key, label]) => k(key, label, key === 'CLR' || key === 'OVFY' ? 'fn' : ''))}</div>
      </div>
      <div className="small muted cdu-help">
        {pad.help}
      </div>
    </div>
  );
}
