import { useEffect, useRef, useState } from 'react';
import { DATA, PHASES } from '../data/schema';
import { currentProcedure, currentStep, highlightActive, nextProcedure, useTrainer } from '../store';
import { entryHint } from '../sim/flow';
import { useSim } from '../sim/sim';
import { AlreadySet, AlreadySetButtons } from './AlreadySet';
import { progressLines } from './progress';
import { PROFILES } from '../aircraft';
import { useConfig } from '../config';
import { currentRoute } from '../sim/navdb';
import { useMobile } from '../mobile';

export function SidePanel() {
  const s = useTrainer();
  const proc = currentProcedure(s);
  const step = currentStep(s);
  const showTarget = highlightActive(s);
  const listRef = useRef<HTMLOListElement>(null);
  const [more, setMore] = useState(false);
  const progress = useSim((sim) => progressLines(step, sim).join(' · '));
  const timeScale = useSim((sim) => sim.timeScale);
  const setTimeScale = useSim((sim) => sim.setTimeScale);
  const yokesHidden = useSim((sim) => sim.yokeHidden[0] && sim.yokeHidden[1]);
  const aircraft = useSim((sim) => sim.aircraft);
  useConfig((c) => c.rev); // re-render with the new route after a setup change
  const profile = PROFILES[aircraft];
  const route = currentRoute();
  const mobile = useMobile();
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
            {s.completed ? '✓' : `${s.stepIndex + 1}/${proc.steps.length}`}
          </div>
        )}
      </aside>
    );

  if (!proc) return <aside className="panel">No procedures found.</aside>;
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
            <button className="link" onClick={openMenu} title="Change the aircraft, route or sound">
              {route.origin.ident} {route.depRwy.id} → {route.dest.ident} {route.arrRwy.id} · FL{Math.round(route.cruiseAlt / 100)}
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
          {(['learn', 'practice'] as const).map((m) => (
            <button
              key={m}
              role="radio"
              aria-checked={s.mode === m}
              className={`seg ${s.mode === m ? 'on' : ''}`}
              onClick={() => s.setMode(m)}
              title={m === 'learn' ? 'Guided: the target is highlighted' : 'Find each control yourself: the camera stays where you put it'}
            >
              {m === 'learn' ? 'Learn' : 'Practice'}
            </button>
          ))}
        </div>
        <button className="icon" onClick={() => { s.reset(); closeDrawer(); }} title="Restart this procedure (resets the aircraft to its start state)" aria-label="Restart procedure">
          ↺
        </button>
      </div>

      <div className="progress" aria-label={`${done} of ${total} steps done`}>
        <div className="progress-bar" style={{ width: `${(done / total) * 100}%` }} />
        <span>
          {done}/{total}
        </span>
      </div>

      {s.completed ? (
        <section className="card done-card">
          <div className="card-title">✓ {proc.title}: complete</div>
          <p className="small">The cockpit stays live: keep exploring, or pick the next procedure.</p>
          <div className="btns">
            <button className="primary" onClick={() => { nextProcedure(proc.id); closeDrawer(); }}>
              Next procedure →
            </button>
            {s.mode === 'learn' && <button onClick={() => s.setMode('practice')}>Practice this</button>}
          </div>
        </section>
      ) : (
        step && (
          <section className={`card ${s.entrySatisfied ? 'done-card' : ''}`}>
            <div className="card-title">
              <span className="step-no">{s.stepIndex + 1}</span> {step.title}
              <button className={`icon info ${more ? 'on' : ''}`} onClick={() => setMore(!more)} title="More: why it matters and how to operate the control" aria-expanded={more}>
                i
              </button>
            </div>
            <p className="instruction">{step.instruction}</p>
            {step.kind === 'cdu' && step.keys && (showTarget || s.mode === 'learn') && <div className="keys">{entryHint(step.keys)}</div>}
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
                <p>
                  <b>Why it matters:</b> {step.why}
                </p>
                <p className="disclaimer">⚠ {proc.disclaimer}</p>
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
                {st.kind !== 'click' && <span className="tag">{st.kind === 'cdu' ? 'CDU' : 'check'}</span>}
              </button>
            </li>
          );
        })}
      </ol>
      <p className="example-badge" title={proc.disclaimer}>
        EXAMPLE PROCEDURE · verify in sim
      </p>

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
        <button className={s.cduPopout ? 'on' : ''} onClick={() => { s.toggleCduPopout(); closeDrawer(); }} title={`Pop-out ${profile.cduName} with keyboard entry`}>
          {profile.cduName} ⧉
        </button>
        <label className="speed" title="Simulation speed">
          ⏱
          <select value={timeScale} onChange={(e) => {
            setTimeScale(Number(e.target.value));
            e.target.blur();
          }}>
            {[1, 2, 4, 8, 16].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
        </label>
        <label className="toggle" title="Developer tool: show node names under the mouse">
          <input type="checkbox" checked={s.inspector} onChange={s.toggleInspector} /> Inspector
        </label>
      </footer>
    </aside>
  );
}
