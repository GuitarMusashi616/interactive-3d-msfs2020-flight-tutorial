import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { DATA } from '../data/schema';
import { currentProcedure, currentStep, followingProcedure, highlightActive, nextProcedure, useTrainer } from '../store';
import { FlightPad, toggleFlightPad, useFlightPad } from './FlightPad';
import { entryHint } from '../sim/flow';
import { useSim } from '../sim/sim';
import { PROFILES } from '../aircraft';
import { buzz, insets, touchText, useTouch, walkStick } from '../mobile';
import { SpeedControl } from './SimControls';
import { groupOf, isAdjustable, padSpec, pull, push, touchHow, turn } from './controlPad';
import { AlreadySet, AlreadySetButtons } from './AlreadySet';
import { progressLines } from './progress';
import { Icon } from './Icon';
import { quickZoomButton } from '../scene/quickZoom';

/** A button that repeats while held. */
function Hold({ onFire, children, label, className = '' }: { onFire: () => void; children: ReactNode; label: string; className?: string }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const fire = useRef(onFire);
  fire.current = onFire;
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);
  const start = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const run = (delay: number) => {
      fire.current();
      buzz();
      timer.current = setTimeout(() => run(90), delay);
    };
    stop();
    run(420);
  };
  return (
    <button
      className={className}
      aria-label={label}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onContextMenu={(e) => e.preventDefault()}
      // Keyboard / screen-reader activation (a pointer already fired on press).
      onClick={(e) => e.detail === 0 && onFire()}
    >
      {children}
    </button>
  );
}

/** A ridged wheel: drag sideways to spin the knob; a quick flick takes the big steps. */
function Dial({ id, big }: { id: string; big: boolean }) {
  const last = useRef<{ x: number; t: number } | null>(null);
  const [offset, setOffset] = useState(0);
  return (
    <div
      className="m-dial"
      aria-hidden="true"
      style={{ backgroundPositionX: offset }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        last.current = { x: e.clientX, t: e.timeStamp };
      }}
      onPointerMove={(e) => {
        const l = last.current;
        if (!l) return;
        const d = e.clientX - l.x;
        const n = Math.trunc(d / 11);
        if (!n) return;
        const fast = big && Math.abs(d) / Math.max(1, e.timeStamp - l.t) > 1.2;
        for (let i = 0; i < (fast ? 1 : Math.abs(n)); i++) turn([id], n > 0 ? 1 : -1, fast);
        buzz();
        setOffset((o) => o + d);
        last.current = { x: e.clientX, t: e.timeStamp };
      }}
      onPointerUp={() => (last.current = null)}
      onPointerCancel={() => (last.current = null)}
    />
  );
}

/** Buttons for the selected knob / lever / selector: replaces right-click and the mouse wheel. */
function ControlPad() {
  const selected = useTouch((s) => s.selected);
  const select = useTouch((s) => s.select);
  const step = useTrainer(currentStep);
  const progress = useSim((s) => progressLines(step, s).join(' · '));
  const ids = selected ? groupOf(selected) : [];
  // One string, so the pad only re-renders when a shown value changes.
  const values = useSim((s) => ids.map((id) => padSpec(id).value(s, id)).join('|')).split('|');

  // Keep the pad while the next step uses the same control (e.g. set the altitude, then push).
  useEffect(() => {
    const cur = useTouch.getState().selected;
    if (cur && step && !groupOf(cur).some((id) => step.targets.includes(id))) select(null);
  }, [step, select]);

  if (!selected || !DATA.controls[selected]) return null;
  const spec = padSpec(selected);
  const row = (targets: string[], name: string | null, value: string) => (
    <div className="m-pad-row" key={targets.join()}>
      {(name || value) && (
        <div className="m-pad-value">
          {name && <span>{name}</span>}
          <b>{value}</b>
        </div>
      )}
      {spec.big && (
        <Hold label={`Decrease by ${spec.big}`} onFire={() => turn(targets, -1, true)}>
          −− <small>{spec.big}</small>
        </Hold>
      )}
      <Hold label={`${name ?? ''} ${spec.step ? `decrease by ${spec.step}` : spec.dirs[0]}`} onFire={() => turn(targets, -1)}>
        {spec.dirs[0]} {spec.step && <small>{spec.step}</small>}
      </Hold>
      <Hold label={`${name ?? ''} ${spec.step ? `increase by ${spec.step}` : spec.dirs[1]}`} onFire={() => turn(targets, 1)}>
        {spec.dirs[1]} {spec.step && <small>{spec.step}</small>}
      </Hold>
      {spec.big && (
        <Hold label={`Increase by ${spec.big}`} onFire={() => turn(targets, 1, true)}>
          ++ <small>{spec.big}</small>
        </Hold>
      )}
    </div>
  );
  const many = ids.length > 1;
  const short = (id: string) => (id === 'throttle_l' ? 'Left' : id === 'throttle_r' ? 'Right' : `ADIRS ${id.slice(-1)}`);
  const same = new Set(values).size === 1;
  return (
    <section className={`m-card m-pad ${spec.kind}`} aria-label="Control pad">
      <header>
        <strong>{many ? (selected.startsWith('throttle') ? 'Throttles' : 'ADIRS selectors') : DATA.controls[selected].label}</strong>
        {progress && <span className="m-goal">{progress}</span>}
        <button className="m-x" onClick={() => select(null)} aria-label="Close the control pad">
          ×
        </button>
      </header>
      {spec.kind !== 'buttons' && many && row(ids, ids.length === 2 ? 'Both' : 'All', same ? values[0] : '–')}
      {spec.kind !== 'buttons' && ids.map((id, i) => row([id], many ? short(id) : null, values[i]))}
      {spec.kind === 'buttons' && (
        <div className="m-pad-value">
          <b>{values[0]}</b>
        </div>
      )}
      {spec.kind === 'knob' && <Dial id={selected} big={!!spec.big} />}
      {(spec.push || spec.pull) && (
        <div className="m-pad-row">
          {spec.push && <button onClick={() => push(selected)}>{spec.push}</button>}
          {spec.pull && <button onClick={() => pull(selected)}>{spec.pull}</button>}
        </div>
      )}
    </section>
  );
}

/** The current step: instruction, progress and what to do next. Collapses to one line. */
function StepCard() {
  const s = useTrainer();
  const proc = currentProcedure(s);
  const step = currentStep(s);
  const folded = useTouch((t) => t.compact);
  // In portrait the open pad already shows the goal: fold the step to leave room for the cockpit.
  const padOpen = useTouch((t) => !!t.selected);
  const [peek, setPeek] = useState(false);
  useEffect(() => setPeek(false), [padOpen, step]);
  const squeeze = padOpen && window.innerHeight > window.innerWidth;
  const compact = squeeze ? !peek : folded;
  const progress = useSim((sim) => progressLines(step, sim).join(' · '));
  const aircraft = useSim((sim) => sim.aircraft);
  const more = s.whyOpen;
  if (!proc || s.mode === 'free') return null;
  const next = followingProcedure(proc.id);

  if (s.completed || !step)
    return (
      <section className="m-card m-step done">
        <strong>✓ {proc.title}: complete</strong>
        <div className="m-actions">
          {next && (
            <button className="primary" onClick={() => nextProcedure(proc.id)}>
              Next: {next.title} →
            </button>
          )}
          {s.mode === 'learn' && <button onClick={() => s.setMode('practice')}>Practice this</button>}
        </div>
      </section>
    );

  const shown = highlightActive(s);
  const waits = step.kind === 'check' && !!step.expect && !s.entrySatisfied;
  const target = step.targets[0];
  const hintable = !!(target || step.frame?.length || step.kind === 'cdu');
  const how = step.kind === 'click' && target ? (isAdjustable(target) ? touchHow(target) : touchText(step.instructions ?? DATA.controls[target].instructions)) : null;
  const main = s.entrySatisfied ? (
    <AlreadySetButtons />
  ) : step.kind === 'check' && !step.expect ? (
    <button className="primary" onClick={s.advance}>
      ✓ Checked
    </button>
  ) : step.kind === 'cdu' ? (
    <button className="primary" onClick={() => s.cduPopout || s.toggleCduPopout()}>
      Open {PROFILES[aircraft].cduName}
    </button>
  ) : null;

  return (
    <section className={`m-card m-step ${compact ? 'compact' : ''}`} aria-label="Current step">
      <header>
        <button className="m-fold" onClick={() => (squeeze ? setPeek(!peek) : useTouch.setState({ compact: !compact }))} aria-expanded={!compact} aria-label={compact ? 'Expand the step' : 'Shrink the step'}>
          <span className="step-no">{s.stepIndex + 1}</span>
          <strong>{step.title}</strong>
          <span aria-hidden="true">{compact ? '▴' : '▾'}</span>
        </button>
        {compact && main}
        {!compact && (
            <button className={`m-info ${more ? 'on' : ''}`} onClick={s.toggleWhy} aria-expanded={more} aria-label="Why this step?">
              i
            </button>
        )}
      </header>
      {!compact && (
        <>
          <p className="m-instr">{touchText(step.instruction)}</p>
          {step.kind === 'cdu' && step.keys && (shown || s.mode === 'learn') && <div className="keys">{entryHint(step.keys)}</div>}
          {progress && <div className="progress-line">{progress}</div>}
          {waits && <div className="waiting">Waiting for the aircraft…</div>}
          <AlreadySet />
          {more && (
            <div className="more">
              {how && (
                <p className="instructions">
                  <b>How:</b> {how}
                </p>
              )}
              {step.detail && touchText(step.detail) && <p>{touchText(step.detail)}</p>}
              <p>
                <b>Why:</b> {step.why}
              </p>
              <p className="disclaimer">⚠ {proc.disclaimer}</p>
            </div>
          )}
          <div className="m-actions">
            {main}
            {!hintable ? null : s.mode === 'practice' && !shown ? (
              <button onClick={s.revealHint}>Hint</button>
            ) : (
              <button onClick={s.refocus} aria-label="Show me: point the camera at it again">
                <Icon name="target" size={18} />
                {!main && ' Show me'}
              </button>
            )}
            {waits && <SpeedControl />}
            {!s.entrySatisfied && <button onClick={s.skip}>Skip</button>}
          </div>
        </>
      )}
    </section>
  );
}

/** Walk stick (left thumb) and eye height buttons. */
function Joystick() {
  const knob = useRef<HTMLDivElement>(null);
  const active = useRef<number | null>(null);
  const R = 42;
  const set = (x: number, y: number) => {
    walkStick.x = x;
    walkStick.y = y;
    if (knob.current) knob.current.style.transform = `translate(${x * R}px, ${-y * R}px)`;
  };
  useEffect(() => {
    const stop = () => Object.assign(walkStick, { x: 0, y: 0, z: 0 });
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('blur', stop);
      stop();
    };
  }, []);
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (active.current !== e.pointerId) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left - r.width / 2) / R;
    const y = -(e.clientY - r.top - r.height / 2) / R;
    const len = Math.hypot(x, y);
    if (len < 0.15) return set(0, 0);
    const k = len > 1 ? 1 / len : 1;
    set(x * k, y * k);
  };
  const end = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (active.current !== e.pointerId) return;
    active.current = null;
    set(0, 0);
  };
  const lift = (z: number) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      walkStick.z = z;
    },
    onPointerUp: () => void (walkStick.z = 0),
    onPointerCancel: () => void (walkStick.z = 0),
    onLostPointerCapture: () => void (walkStick.z = 0),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });
  return (
    <div className="m-walk">
      <div
        className="m-stick"
        role="application"
        aria-label="Walk: drag to move"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          active.current = e.pointerId;
          move(e);
        }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <div ref={knob} />
      </div>
      <div className="m-lift">
        <button aria-label="Move up" {...lift(1)}>
          ▲
        </button>
        <button aria-label="Move down" {...lift(-1)}>
          ▼
        </button>
      </div>
    </div>
  );
}

const GUIDE_KEY = 'cockpit-trainer-touch-guide';
function Guide() {
  const close = () => {
    try {
      localStorage.setItem(GUIDE_KEY, '1');
    } catch {
      /* storage blocked: it shows again next time */
    }
    useTouch.setState({ guide: false });
  };
  const rows: [Parameters<typeof Icon>[0]['name'], string, string][] = [
    ['drag', 'Drag', 'Look around (or circle the aircraft from outside)'],
    ['zoomIn', 'Two-finger tap', 'Zooms far in on that spot, to read the buttons. Two-finger tap again: back to the view before. Or tap Zoom, then the spot'],
    ['pinch', 'Pinch', 'Zoom in and out. Two-finger drag slides a close-up'],
    ['tap', 'Tap a button or switch', 'Press it'],
    ['knob', 'Tap a knob or lever', 'Opens its pad: − / +, push / pull, flaps up / down. Or drag up / down on the knob itself'],
    ['seat', 'Seat', 'Back to the pilot’s seat, from anywhere'],
    ['plane', 'Outside', 'See the aircraft from outside'],
    ['stick', 'Fly', 'Stick, steering, thrust and brakes: they work at any time'],
    ['move', 'Move', 'Shows a joystick to walk around'],
    ['eye', 'Hide', 'Clears the panels: only the view is left'],
  ];
  return (
    <div className="m-guide" role="dialog" aria-modal="true" aria-label="Touch controls">
      <div>
        <h2>Touch controls</h2>
        <dl>
          {rows.map(([icon, what, does]) => (
            <div key={what}>
              <span><Icon name={icon} size={22} /></span>
              <dt>{what}</dt>
              <dd>{does}</dd>
            </div>
          ))}
        </dl>
        <button className="primary" onClick={close}>
          Got it
        </button>
      </div>
    </div>
  );
}

/** Everything laid over the full-screen cockpit on phones and tablets. */
export function MobileHud() {
  const proc = useTrainer(currentProcedure);
  const stepIndex = useTrainer((s) => s.stepIndex);
  const completed = useTrainer((s) => s.completed);
  const ready = useTrainer((s) => s.modelStatus === 'ready');
  const exterior = useTrainer((s) => s.exteriorAvailable);
  const loadingOutside = useTrainer((s) => s.exteriorRequest > 0 && !s.exteriorReady);
  const cdu = useTrainer((s) => s.cduPopout);
  const aircraft = useSim((s) => s.aircraft);
  const { bare, joystick, guide, zoomed, zoomPick } = useTouch();
  const pad = useFlightPad();
  const free = useTrainer((s) => s.mode === 'free');
  const top = useRef<HTMLElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const [dockH, setDockH] = useState(0);
  const t = useTrainer.getState();

  useEffect(() => {
    try {
      if (!localStorage.getItem(GUIDE_KEY)) useTouch.setState({ guide: true });
    } catch {
      useTouch.setState({ guide: true });
    }
    // iOS Safari zooms the page on a pinch unless its own gesture event is refused.
    const no = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', no);
    return () => {
      document.removeEventListener('gesturestart', no);
      useTouch.setState({ selected: null, bare: false });
    };
  }, []);

  // Tell the camera which part of the screen is free.
  useEffect(() => {
    const measure = () => {
      const h = dock.current?.offsetHeight ?? 0;
      setDockH(h);
      insets.top = bare ? 0 : (top.current?.offsetHeight ?? 0);
      // In landscape the cards only cover the bottom corners.
      insets.bottom = window.innerWidth > window.innerHeight ? h / 2 : h;
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (dock.current) ro.observe(dock.current);
    if (top.current) ro.observe(top.current);
    return () => {
      ro.disconnect();
      insets.top = insets.bottom = 0;
    };
  }, [bare, cdu]);

  const fullscreen = document.fullscreenEnabled && !document.fullscreenElement;
  return (
    <div className="m-hud" style={{ '--dock': `${dockH}px` } as React.CSSProperties}>
      <header className="m-top" ref={top}>
        {!bare && (
          <button className="m-lesson" onClick={t.togglePanel} aria-label="Open the lesson list and settings">
            <Icon name="menu" size={18} />
            <span className="m-lesson-title">{free ? 'Free flight' : proc?.title}</span>
            <small>{free ? '' : completed ? '✓' : `${stepIndex + 1}/${proc?.steps.length ?? 0}`}</small>
          </button>
        )}
        <span className="m-space" />
        {!bare && fullscreen && (
          <button className="m-round" onClick={() => void document.documentElement.requestFullscreen().catch(() => {})} aria-label="Full screen">
            <Icon name="expand" />
          </button>
        )}
        {!bare && (
          <button className="m-round" onClick={() => useTouch.setState({ guide: true })} aria-label="Touch controls help">
            ?
          </button>
        )}
        <button className={`m-round ${bare ? 'on' : ''}`} onClick={() => useTouch.setState({ bare: !bare })} aria-pressed={bare} aria-label={bare ? 'Show the panels' : 'Hide the panels'}>
          <Icon name={bare ? 'eyeOff' : 'eye'} />
        </button>
      </header>

      {!bare && !cdu && (
        <nav className="m-rail" aria-label="View">
          <button onClick={t.backToSeat}>
            <Icon name="seat" />Seat
          </button>
          <button
            className={zoomPick ? 'on' : ''}
            aria-pressed={zoomed || zoomPick}
            onClick={quickZoomButton}
            aria-label={zoomed ? 'Zoom back out' : zoomPick ? 'Cancel: tap the spot to zoom in on' : 'Zoom in: then tap the spot'}
          >
            <Icon name={zoomed ? 'zoomOut' : 'zoomIn'} />
            {zoomed ? '1×' : zoomPick ? 'Tap…' : 'Zoom'}
          </button>
          {exterior && (
            <button onClick={t.viewExterior} disabled={!ready}>
              <Icon name="plane" />
              {loadingOutside ? 'Loading' : 'Outside'}
            </button>
          )}
          <button className={joystick ? 'on' : ''} aria-pressed={joystick} onClick={() => useTouch.setState({ joystick: !joystick })}>
            <Icon name="move" />Move
          </button>
          <button className={pad ? 'on' : ''} aria-pressed={pad} onClick={() => toggleFlightPad(pad)}>
            <Icon name="stick" />Fly
          </button>
          <button onClick={t.toggleCduPopout}>
            <Icon name="keypad" />
            {PROFILES[aircraft].cduName}
          </button>
        </nav>
      )}

      {joystick && !cdu && <Joystick />}
      {!bare && !cdu && (
        <div className="m-dock" ref={dock}>
          <StepCard />
          <ControlPad />
          {pad && <FlightPad />}
        </div>
      )}
      {guide && ready && <Guide />}
    </div>
  );
}
