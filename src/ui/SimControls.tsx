import { useEffect, useRef, useState } from 'react';
import { MAX_TIME_SCALE, useSim } from '../sim/sim';
import { MAP_FORMATS, mapRange } from '../sim/map';
import { push, turn } from './controlPad';
import { profileOf } from '../aircraft';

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

/** The map display's knobs, as buttons: range and format. */
export function MapControls() {
  const a320 = useSim((s) => profileOf(s).family === 'airbus');
  const range = useSim((s) => (a320 ? s.ab.ndRange : mapRange(s)));
  const auto = useSim((s) => !a320 && !s.map.range);
  const format = useSim((s) => (a320 ? (['LS', 'VOR', 'NAV', 'ARC', 'PLAN'][s.ab.ndMode] ?? '') : MAP_FORMATS[s.map.format]));
  const mode = useSim((s) => s.ab.ndMode);
  const knob = a320 ? 'efis.nd_range' : 'dcp.range';
  return (
    <div className="map-controls" role="group" aria-label={a320 ? 'Navigation display' : 'MFD map'}>
      <span>{a320 ? 'ND' : 'Map'}</span>
      <button onClick={() => turn([knob], -1)} title="Closer: shorter range" aria-label="Shorter map range">−</button>
      <b>{range} NM{auto ? ' auto' : ''}</b>
      <button onClick={() => turn([knob], 1)} title="Further: longer range" aria-label="Longer map range">+</button>
      <button
        onClick={() => {
          if (!a320) push('dcp.frmt');
          else if (mode < 4) turn(['efis.nd_mode'], 1);
          else for (let i = 0; i < 4; i++) turn(['efis.nd_mode'], -1);
        }}
        title="Change the map format"
      >
        {format}
      </button>
      {!a320 && !auto && (
        <button onClick={() => push('dcp.range')} title="Automatic range: the next waypoint stays on the map">
          Auto
        </button>
      )}
    </div>
  );
}
