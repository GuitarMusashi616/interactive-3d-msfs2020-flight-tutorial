import { useEffect, useRef, useState } from 'react';
import { DATA, PHASES } from '../data/schema';
import { currentProcedure, currentStep, followingProcedure, highlightActive, nextProcedure, useTrainer } from '../store';
import { FreeFlightCard } from './FreeFlight';
import { toggleFlightPad, useFlightPad } from './FlightPad';
import { entryHint } from '../sim/flow';
import { useSim } from '../sim/sim';
import { SpeedControl } from './SimControls';
import { AlreadySet, AlreadySetButtons } from './AlreadySet';
import { progressText } from './progress';
import { PROFILES } from '../aircraft';
import { flightIdOf, useConfig } from '../config';
import { currentRoute } from '../sim/route';
import { useMobile, useTouch } from '../mobile';

export function SidePanel() {
  const s = useTrainer();
  const proc = currentProcedure(s);
  const step = currentStep(s);
  const showTarget = highlightActive(s);
  const listRef = useRef<HTMLOListElement>(null);
  const more = s.whyOpen;
  /** A step of the list whose explanation is unfolded. */
  const [explained, setExplained] = useState<string | null>(null);
  const pad = useFlightPad();
  const free = s.mode === 'free';
  const progress = useSim((sim) => progressText(step, sim));
  const yokesHidden = useSim((sim) => sim.yokeHidden[0] && sim.yokeHidden[1]);
  const aircraft = useSim((sim) => sim.aircraft);
  useConfig((c) => c.rev); // re-render with the new route after a setup change
  const profile = PROFILES[aircraft];
  const route = currentRoute();
  const flightId = useConfig((c) => flightIdOf(c.flight));
  const mobile = useMobile();
  const walkPad = useTouch((t) => t.joystick);
  /** On phones the panel is a drawer: it gets out of the way once something is chosen. */
  const closeDrawer = () => mobile && useTrainer.setState({ panelCollapsed: true });
  const openMenu = () => {
    closeDrawer();
    useConfig.getState().setMenuOpen(true);
  };

  useEffect(() => {
    listRef.current?.querySelector('.current')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [s.stepIndex, s.procedureId, s.panelCollapsed]);

  if (s.panelCollapsed && mobile) return null;
  if (s.panelCollapsed)
    return (
      <aside className="panel collapsed">
        <button className="icon" onClick={s.togglePanel} title="Show the lesson panel" aria-label="Show the lesson panel">
          »
        </button>
        {proc && (
          <div className="collapsed-step" title={step?.instruction}>
            {free ? 'Free flight' : s.completed ? '✓' : `${s.stepIndex + 1}/${proc.steps.length}`}
          </div>
        )}
      </aside>
    );

  if (!proc) return <aside className="panel">No procedures found.</aside>;
  const next = followingProcedure(proc.id);
  const total = proc.steps.length;
  const done = s.completed ? total : s.stepIndex;
  const control = step?.targets[0] ? DATA.controls[step.targets[0]] : undefined;
  /** There is something in the cockpit to point at. */
  const hintable = !!(step?.targets.length || step?.frame?.length || step?.kind === 'cdu');
  const waitsForSim = step?.kind === 'check' && !!step.expect;

  return (
    <aside className="panel">
      <header className="panel-head">
        <div>
          <h1>{profile.short} cockpit trainer</h1>
          <p className="muted small">
                {profile.title} ·{' '}
            <button className="link" onClick={openMenu} title="Change the aircraft, flight ID, route or sound">
              {flightId} · {route.origin.ident} {route.depRwy.id} → {route.dest.ident} {route.arrRwy.id} · FL{Math.round(route.cruiseAlt / 100)}
            </button>
          </p>
        </div>
        <div className="head-btns">
          <button className="icon" onClick={openMenu} title="Aircraft, route and sound settings" aria-label="Open the setup menu">
            ☰
          </button>
          <button className="icon" onClick={s.togglePanel} title="Collapse the panel" aria-label="Collapse the panel">
            «
          </button>
        </div>
      </header>

      <select className="picker" value={s.procedureId} onChange={(e) => {
          s.selectProcedure(e.target.value);
          closeDrawer();
          e.target.blur(); // so the arrow keys walk instead of changing the procedure
        }} aria-label="Procedure">
        {PHASES.map((ph) => {
          const procs = DATA.procedures.filter((p) => p.phase === ph);
          if (!procs.length) return null;
          return (
            <optgroup key={ph} label={ph}>
              {procs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.order}. {p.title}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>

      <div className="row-2">
        <div className="seg-group" role="radiogroup" aria-label="Mode">
          {(['learn', 'practice', 'free'] as const).map((m) => (
            <button
              key={m}
              role="radio"
              aria-checked={s.mode === m}
              className={`seg ${s.mode === m ? 'on' : ''}`}
              onClick={() => s.setMode(m)}
              title={m === 'learn' ? 'Guided: the target is highlighted' : m === 'practice' ? 'Find each control yourself: the camera stays where you put it' : 'No lesson: fly and operate the aircraft as you like'}
            >
              {m === 'learn' ? 'Learn' : m === 'practice' ? 'Practice' : 'Free flight'}
            </button>
          ))}
        </div>
        {!free && <button className="icon" onClick={() => { s.reset(); closeDrawer(); }} title="Restart this procedure (resets the aircraft to its start state)" aria-label="Restart procedure">
          ↺
        </button>}
      </div>

      {free && <FreeFlightCard onPick={closeDrawer} mobile={mobile} />}
      {!free && (<>
      <label className="toggle live" title="Operate any control, even if it is not the one this step asks for">
        <input type="checkbox" checked={s.openControls} onChange={s.toggleOpenControls} /> All controls work, not just this step's
      </label>
      <div className="progress" aria-label={`${done} of ${total} steps done`}>
        <div className="progress-bar" style={{ width: `${(done / total) * 100}%` }} />
        <span>
          {done}/{total}
        </span>
      </div>

      {s.completed ? (
        <section className="card done-card">
          <div className="card-title">✓ {proc.title}: complete</div>
          <p className="small">
            {next ? 'The cockpit stays live: keep exploring, or go on with the next procedure.' : 'That was the whole flight. The aircraft stays as you left it, and every control still works.'}
          </p>
          <div className="btns">
            {next ? (
              <button className="primary" onClick={() => { nextProcedure(proc.id); closeDrawer(); }}>
                Next: {next.title} →
              </button>
            ) : (
              <button onClick={openMenu}>Plan another flight</button>
            )}
            {s.mode === 'learn' && <button onClick={() => s.setMode('practice')}>Practice this</button>}
          </div>
        </section>
      ) : (
        step && (
          <section className={`card step-card ${s.entrySatisfied ? 'done-card' : ''}`}>
            <div className="card-title">
              <span className="step-no">{s.stepIndex + 1}</span> {step.title}
              <button className={`why ${more ? 'on' : ''}`} onClick={s.toggleWhy} title="Why you do this step, and how to operate the control" aria-expanded={more}>
                <i>i</i> Why?
              </button>
            </div>
            <p className="instruction">{step.instruction}</p>
            {step.kind === 'cdu' && step.keys && (showTarget || s.mode === 'learn') && <div className="keys">{step.keyHint ?? entryHint(step.keys)}</div>}
            {step.kind === 'click' && step.match === 'all' && step.targets.length > 1 && (
              <div className="chips">
                {step.targets.map((t) => (
                  <span key={t} className={`chip ${s.clickedTargets.includes(t) ? 'chip-done' : ''}`}>
                    {DATA.controls[t].label}
                  </span>
                ))}
              </div>
            )}
            {progress && <div className="progress-line">{progress}</div>}
            {waitsForSim && !s.entrySatisfied && <div className="waiting">Waiting for the aircraft…</div>}
            <AlreadySet />
            <div className="btns">
              {s.entrySatisfied ? (
                <AlreadySetButtons />
              ) : step.kind === 'check' && !step.expect ? (
                <button className="primary" onClick={s.advance}>
                  ✓ Checked
                </button>
              ) : s.mode === 'practice' && !showTarget ? (
                hintable && 
                <button onClick={s.revealHint}>💡 Hint</button>
              ) : (
                hintable && (
                  <button onClick={s.refocus} title="Move the camera to the target">
                    ⌖ Show me
                  </button>
                )
              )}
              {!s.entrySatisfied && (
                <button onClick={s.skip} title="Do this step for me and move on">
                  Skip ⏭
                </button>
              )}
            </div>
            {s.mode === 'practice' && step.kind !== 'check' && !showTarget && !s.entrySatisfied && (
              <p className="small muted">Wrong clicks: {s.wrongClicks}/2 (the target is shown after 2).</p>
            )}
            {more && (
              <div className="more">
                <p>
                  <b>Why:</b> {step.why}
                </p>
                {step.detail && <p>{step.detail}</p>}
                {(step.instructions || control) && step.kind !== 'cdu' && (
                  <p className="instructions">
                    <b>How:</b> {step.instructions ?? control?.instructions}
                  </p>
                )}
                {step.kind === 'cdu' && (
                  <p className="instructions">
                    <b>CDU:</b> click the keys on the 3D CDU, use the pop-out CDU, or click the CDU screen and type on your keyboard.
                  </p>
                )}
              </div>
            )}
          </section>
        )
      )}

      <ol className="steps" ref={listRef}>
        {proc.steps.map((st, i) => {
          const state = s.completed || i < s.stepIndex ? 'done' : i === s.stepIndex ? 'current' : 'todo';
          return (
            <li key={st.id} className={state}>
              <button onClick={() => { s.goToStep(i); closeDrawer(); }} title={st.instruction}>
                <span className="dot">{state === 'done' ? '✓' : i + 1}</span>
                <span className="st-title">{st.title}</span>
                {state === 'done' && s.alreadySet.includes(st.id) && <span className="tag tag-set">already set</span>}
                {st.kind !== 'click' && <span className="tag">{st.kind === 'cdu' ? 'CDU' : st.fly ? 'fly' : 'check'}</span>}
              </button>
              <button className={`st-why ${explained === st.id ? 'on' : ''}`} onClick={() => setExplained(explained === st.id ? null : st.id)} aria-expanded={explained === st.id} aria-label={`Why: ${st.title}`} title="Why this step?">
                i
              </button>
              {explained === st.id && <p className="st-explain">{st.why}</p>}
            </li>
          );
        })}
      </ol>
      <p className="example-badge" title={proc.disclaimer}>
        EXAMPLE PROCEDURE · verify in sim
      </p>
      </>)}

      <footer className="panel-foot">
        <button onClick={() => { s.backToSeat(); closeDrawer(); }} title="Back to the pilot's eye point">
          ⌂ Seat
        </button>
        {s.exteriorAvailable && (
          <button onClick={() => { s.viewExterior(); closeDrawer(); }} title="Step outside: orbit around the aircraft (Ctrl+Space or ⌂ Seat to get back in)">
            ✈ Outside
          </button>
        )}
        {profile.hideableYokes && (
          <button onClick={s.toggleYokes} title="Hide / show both yokes (or click a yoke column in the cockpit)">
            {yokesHidden ? 'Show yokes' : 'Hide yokes'}
          </button>
        )}
        {/* The A380's MFD is worked with the KCCU and the screen itself: its pop-out is left out for Move. */}
        {!profile.noCduPopout && (
          <button className={s.cduPopout ? 'on' : ''} onClick={() => { s.toggleCduPopout(); closeDrawer(); }} title={`Pop-out ${profile.cduName} with keyboard entry`}>
            {profile.cduName} ⧉
          </button>
        )}
        <button className={walkPad ? 'on' : ''} aria-pressed={walkPad} onClick={() => { useTouch.setState({ joystick: !walkPad }); closeDrawer(); }} title="On-screen controls to move the camera: walk, up / down, fast">
          Move
        </button>
        <button className={pad ? 'on' : ''} onClick={() => { toggleFlightPad(pad); closeDrawer(); }} title="Stick, rudder, thrust and brakes (they work in every mode)">
          Fly
        </button>
        <SpeedControl />
        <label className="toggle" title="Developer tool: show node names under the mouse">
          <input type="checkbox" checked={s.inspector} onChange={s.toggleInspector} /> Inspector
        </label>
      </footer>
    </aside>
  );
}
