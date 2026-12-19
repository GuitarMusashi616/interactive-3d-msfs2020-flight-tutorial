import { useEffect, useState } from 'react';
import { BINDINGS, bindingInfo, chordLabel, chordOf, DEFAULT_BINDINGS, isModifierCode, useKeys, type BindingId } from '../keybindings';

const GROUPS = ['Camera', 'Flying', 'Simulation'] as const;

/**
 * The keyboard bindings: two keys per action. Click a key box, then press the new key (with any modifiers);
 * Escape cancels, Backspace / Delete clears it. A key already used elsewhere moves here.
 */
export function ControlsSection() {
  const bindings = useKeys((s) => s.bindings);
  const bind = useKeys((s) => s.bind);
  const reset = useKeys((s) => s.reset);
  const [wait, setWait] = useState<{ id: BindingId; slot: 0 | 1 } | null>(null);
  const [note, setNote] = useState('');

  // While waiting for a key, every key goes here (not to the menu, the camera or the flight keys).
  useEffect(() => {
    if (!wait) return;
    /** A modifier pressed on its own: bound when it is let go without another key. */
    let lone: string | null = null;
    const take = (chord: string | null) => {
      const taken = bind(wait.id, wait.slot, chord);
      setNote(taken && chord ? `${chordLabel(chord)} was used for “${bindingInfo(taken).label}”: moved here.` : '');
      setWait(null);
    };
    const down = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') return setWait(null);
      if (e.code === 'Backspace' || e.code === 'Delete') return take(null);
      if (isModifierCode(e.code)) {
        lone = chordOf(e);
        return;
      }
      take(chordOf(e));
    };
    const up = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (lone && isModifierCode(e.code)) take(lone);
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
    };
  }, [wait, bind]);

  const changed = BINDINGS.some((b) => bindings[b.id].some((c, i) => c !== DEFAULT_BINDINGS[b.id][i]));
  return (
    <section>
      <p className="muted small">
        Click a key, then press the new one (hold Shift, Ctrl or Alt with it for a combination). Escape cancels,
        Backspace clears it. Shift with the flying keys still makes the small steps.
      </p>
      {GROUPS.map((g) => (
        <div key={g} className="keys-group">
          <h4>{g}</h4>
          <dl className="keys-list">
            {BINDINGS.filter((b) => b.group === g).map((b) => (
              <div key={b.id}>
                <dt>{b.label}</dt>
                {([0, 1] as const).map((slot) => {
                  const on = wait?.id === b.id && wait.slot === slot;
                  const chord = bindings[b.id][slot];
                  return (
                    <dd key={slot}>
                      <button
                        className={`key-box ${on ? 'on' : ''} ${chord ? '' : 'empty'}`}
                        aria-label={`${b.label}, key ${slot + 1}: ${chord ? chordLabel(chord) : 'none'}. Click to change.`}
                        onClick={() => {
                          setNote('');
                          setWait(on ? null : { id: b.id, slot });
                        }}
                      >
                        {on ? 'Press a key…' : chord ? chordLabel(chord) : '—'}
                      </button>
                    </dd>
                  );
                })}
              </div>
            ))}
          </dl>
        </div>
      ))}
      <p className="small keys-note" role="status">{note}</p>
      <div className="btns">
        <button onClick={() => { reset(); setNote(''); setWait(null); }} disabled={!changed}>
          Defaults
        </button>
      </div>
      <p className="muted small">
        Mouse: left-click presses cockpit controls (right-click turns knobs the other way), right-drag looks around, the
        wheel zooms or turns the knob under the pointer. The Move button shows on-screen walking controls.
      </p>
    </section>
  );
}
