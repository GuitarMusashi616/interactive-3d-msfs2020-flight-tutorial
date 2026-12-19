import { useEffect, useRef, useState } from 'react';
import { MAX_TIME_SCALE, useSim } from '../sim/sim';
import { mapRange } from '../systems/map';
import { settingsOf } from '../systems';
import { push, turn } from './controlPad';

export const SPEEDS = [1, 2, 4, 8, 16];

/** The next speed step up (dir 1) or down (dir -1) from the current one. */
export function stepSpeed(dir: 1 | -1): number {
  const { timeScale, setTimeScale } = useSim.getState();
  const next = dir > 0 ? (SPEEDS.find((n) => n > timeScale) ?? timeScale) : ([...SPEEDS].reverse().find((n) => n < timeScale) ?? 1);
  setTimeScale(next);
  return next;
}

/** Simulation speed: the usual steps, or "---" to type any number. */
export function SpeedControl() {
  const scale = useSim((s) => s.timeScale);
  const setScale = useSim((s) => s.setTimeScale);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const custom = typing || !SPEEDS.includes(scale);
  useEffect(() => {
    if (typing) input.current?.focus();
  }, [typing]);
  // A speed set somewhere else (a new flight starts at 1×) shows here too.
  useEffect(() => setText(SPEEDS.includes(scale) ? '' : String(scale)), [scale]);
  const enter = () => {
    const n = Number(text);
    if (n >= 1) {
      setScale(n);
      setText(String(Math.min(MAX_TIME_SCALE, Math.round(n))));
    } else setText(SPEEDS.includes(scale) ? '' : String(scale));
    setTyping(false);
  };
  return (
    <span className="speed" title="Simulation speed">
      ⏱
      <select
        aria-label="Simulation speed"
        value={custom ? 'custom' : scale}
        onChange={(e) => {
          if (e.target.value === 'custom') return setTyping(true);
          setTyping(false);
          setScale(Number(e.target.value));
          e.target.blur(); // so the keys fly again
        }}
      >
        {SPEEDS.map((n) => (
          <option key={n} value={n}>
            {n}×
          </option>
        ))}
        <option value="custom">---</option>
      </select>
      {custom && (
        <>
          <input
            ref={input}
            aria-label={`Type the simulation speed, 1 to ${MAX_TIME_SCALE}`}
            type="text"
            inputMode="numeric"
            placeholder="100"
            maxLength={4}
            value={text}
            onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              e.stopPropagation();
            }}
            onBlur={enter}
          />
          ×
        </>
      )}
    </span>
  );
}

/** The map display's knobs, as buttons: range and format (from the aircraft's map module settings). */
export function MapControls() {
  const aircraft = useSim((s) => s.aircraft);
  const set = settingsOf({ aircraft }, 'map');
  const range = useSim((s) => mapRange(s));
  const auto = useSim((s) => !!set?.autoRange && !s.sys.map?.range);
  const format = useSim((s) => s.sys.map?.format ?? 0);
  if (!set) return null;
  const last = set.formats.length - 1;
  return (
    <div className="map-controls" role="group" aria-label={set.title}>
      <span>{set.label}</span>
      <button onClick={() => turn([set.rangeControl], -1)} title="Closer: shorter range" aria-label="Shorter map range">−</button>
      <b>{range} NM{auto ? ' auto' : ''}</b>
      <button onClick={() => turn([set.rangeControl], 1)} title="Further: longer range" aria-label="Longer map range">+</button>
      <button
        onClick={() => {
          if (set.formatCycles) push(set.formatControl);
          else if (format < last) turn([set.formatControl], 1);
          else for (let i = 0; i < last; i++) turn([set.formatControl], -1);
        }}
        title="Change the map format"
      >
        {set.formats[format] ?? ''}
      </button>
      {set.autoRange && !auto && (
        <button onClick={() => push(set.rangeControl)} title="Automatic range: the next waypoint stays on the map">
          Auto
        </button>
      )}
    </div>
  );
}
