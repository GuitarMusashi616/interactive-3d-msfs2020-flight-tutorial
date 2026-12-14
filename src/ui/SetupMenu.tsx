import { useEffect, useMemo, useState } from 'react';
import { AIRCRAFT_IDS, PROFILES } from '../aircraft';
import { DEFAULT_SOUND, useConfig, type AircraftId, type FlightSettings, type SoundSettings } from '../config';
import { AIRPORTS, bearingDeg, bestRunway, distanceNm, findAirport, maxCruiseFor } from '../sim/navdb';
import { audio } from '../audio/engine';

type Availability = Record<AircraftId, 'checking' | 'ok' | 'missing'>;

/** Shortest trip the generated SID / airway / approach still fits in. */
const MIN_TRIP_NM = 100;
const MIN_CRUISE = 6000;

function useAvailability(): Availability {
  const [avail, setAvail] = useState<Availability>(() => Object.fromEntries(AIRCRAFT_IDS.map((id) => [id, 'checking'])) as Availability);
  useEffect(() => {
    let live = true;
    for (const id of AIRCRAFT_IDS)
      fetch(`${import.meta.env.BASE_URL}assets-local/${PROFILES[id].assets}/meta.json`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then(() => live && setAvail((a) => ({ ...a, [id]: 'ok' })))
        .catch(() => live && setAvail((a) => ({ ...a, [id]: 'missing' })));
    return () => {
      live = false;
    };
  }, []);
  return avail;
}

function Slider({ label, value, onChange, disabled }: { label: string; value: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <label className="slider">
      <span>{label}</span>
      <input type="range" min={0} max={1} step={0.05} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="val">{Math.round(value * 100)}</span>
    </label>
  );
}

/**
 * Flight setup: aircraft, departure / arrival airports and runways, cruise level, and sound.
 * "Start" applies it: the trainer rebuilds the route (fictional SID, airway and approach between
 * the two real airports), reloads the lessons for the aircraft and puts you at the gate.
 */
export function SetupMenu() {
  const cfg = useConfig();
  const avail = useAvailability();
  const [f, setF] = useState<FlightSettings>(() => ({ ...cfg.flight }));
  const firstRun = cfg.firstRun;
  const profile = PROFILES[f.aircraft];
  const origin = findAirport(f.origin);
  const dest = findAirport(f.dest);
  const dist = origin && dest ? distanceNm(origin, dest) : 0;
  const course = origin && dest ? bearingDeg(origin, dest) : 0;
  const ceiling = maxCruiseFor(dist, profile.maxCruiseAlt);
  const autoDep = origin && dest ? bestRunway(origin, course).id : '';
  const autoArr = origin && dest ? bestRunway(dest, course).id : '';

  const problem = useMemo(() => {
    if (avail[f.aircraft] === 'missing') return `${profile.title} assets are not installed (run setup-assets for it).`;
    if (!origin || !dest) return 'Pick both airports.';
    if (origin.ident === dest.ident) return 'Departure and arrival must differ.';
    if (dist < MIN_TRIP_NM) return `Too short: at least ${MIN_TRIP_NM} NM between the airports.`;
    if (dist > profile.rangeNm) return `${Math.round(dist)} NM is beyond the ${profile.short}'s range (~${profile.rangeNm} NM).`;
    return null;
  }, [avail, f.aircraft, profile, origin, dest, dist]);

  const set = (p: Partial<FlightSettings>) => setF((cur) => ({ ...cur, ...p }));
  const sound = cfg.sound;
  const setSound = (p: Partial<SoundSettings>) => {
    cfg.setSound(p);
    audio.resume();
  };

  // Keep the cruise level legal for the trip and aircraft.
  useEffect(() => {
    if (!dist) return;
    const clamped = Math.max(MIN_CRUISE, Math.min(ceiling, f.cruiseAlt));
    if (clamped !== f.cruiseAlt) set({ cruiseAlt: clamped });
  }, [ceiling, dist, f.cruiseAlt]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !firstRun) cfg.setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cfg, firstRun]);

  const start = () => {
    if (problem) return;
    audio.resume();
    audio.ui('start');
    cfg.applyFlight({ ...f, cruiseAlt: Math.round(f.cruiseAlt / 1000) * 1000 });
  };

  const levels: number[] = [];
  for (let a = MIN_CRUISE; a <= ceiling; a += 1000) levels.push(a);

  return (
    <div className="menu-backdrop" role="dialog" aria-modal="true" aria-label="Flight setup">
      <div className="menu">
        <header className="menu-head">
          <div>
            <h2>Flight setup</h2>
            <p className="muted small">Choose the aircraft and route, then start at the gate, cold &amp; dark.</p>
          </div>
          {!firstRun && (
            <button className="icon" onClick={() => cfg.setMenuOpen(false)} aria-label="Close the menu" title="Close (Esc)">
              ×
            </button>
          )}
        </header>

        <section>
          <h3>Aircraft</h3>
          <div className="aircraft-cards" role="radiogroup" aria-label="Aircraft">
            {AIRCRAFT_IDS.map((id) => {
              const p = PROFILES[id];
              const a = avail[id];
              return (
                <button
                  key={id}
                  role="radio"
                  aria-checked={f.aircraft === id}
                  className={`aircraft-card ${f.aircraft === id ? 'on' : ''} ${a === 'missing' ? 'missing' : ''}`}
                  onClick={() => set({ aircraft: id })}
                >
                  <strong>{p.title}</strong>
                  <span className="muted small">{p.subtitle}</span>
                  <span className="small">
                    {p.cduName} · {p.detents.join(' / ')} · ceiling FL{p.maxCruiseAlt / 100}
                  </span>
                  <span className={`small ${a === 'missing' ? 'warn' : 'muted'}`}>
                    {a === 'checking' ? 'checking assets…' : a === 'ok' ? 'model installed' : 'model not installed'}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section>
          <h3>Route</h3>
          <div className="route-grid">
            <label>
              <span className="muted small">From</span>
              <select value={f.origin} onChange={(e) => set({ origin: e.target.value, depRwy: '' })}>
                {AIRPORTS.map((ap) => (
                  <option key={ap.ident} value={ap.ident}>
                    {ap.ident} · {ap.city}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="muted small">Departure runway</span>
              <select value={f.depRwy} onChange={(e) => set({ depRwy: e.target.value })}>
                <option value="">Auto ({autoDep})</option>
                {origin?.runways.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} · {r.lengthFt.toLocaleString()} ft
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="muted small">To</span>
              <select value={f.dest} onChange={(e) => set({ dest: e.target.value, arrRwy: '' })}>
                {AIRPORTS.map((ap) => (
                  <option key={ap.ident} value={ap.ident}>
                    {ap.ident} · {ap.city}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="muted small">Arrival runway (ILS)</span>
              <select value={f.arrRwy} onChange={(e) => set({ arrRwy: e.target.value })}>
                <option value="">Auto ({autoArr})</option>
                {dest?.runways.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} · {r.lengthFt.toLocaleString()} ft
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="muted small">Cruise level</span>
              <select value={f.cruiseAlt} onChange={(e) => set({ cruiseAlt: Number(e.target.value) })} disabled={!levels.length}>
                {levels.map((a) => (
                  <option key={a} value={a}>
                    {a >= 18000 ? `FL${a / 100}` : `${a.toLocaleString()} ft`}
                  </option>
                ))}
              </select>
            </label>
            <div className="route-info small">
              {dist > 0 && (
                <>
                  <div>
                    {Math.round(dist)} NM direct · course {String(Math.round(course) % 360).padStart(3, '0')}°
                  </div>
                  <div className="muted">Highest sensible level for this trip: FL{ceiling / 100}</div>
                </>
              )}
            </div>
          </div>
          <p className="muted small">
            Airports and runways are real; the departure, airway, arrival and ILS between them are generated for
            training (fictional, not for real-world or in-sim navigation).
          </p>
        </section>

        <section>
          <h3>Sound</h3>
          <div className="sound-grid">
            <label className="toggle">
              <input type="checkbox" checked={sound.enabled} onChange={(e) => setSound({ enabled: e.target.checked })} /> Sound on
            </label>
            <label className="toggle">
              <input type="checkbox" checked={sound.callouts} disabled={!sound.enabled} onChange={(e) => setSound({ callouts: e.target.checked })} />{' '}
              Voice callouts
            </label>
            <Slider label="Master" value={sound.master} disabled={!sound.enabled} onChange={(v) => setSound({ master: v })} />
            <Slider label="Engines & wind" value={sound.engines} disabled={!sound.enabled} onChange={(v) => setSound({ engines: v })} />
            <Slider label="Switches & levers" value={sound.cockpit} disabled={!sound.enabled} onChange={(v) => setSound({ cockpit: v })} />
            <Slider label="Alerts" value={sound.alerts} disabled={!sound.enabled} onChange={(v) => setSound({ alerts: v })} />
            <Slider label="Trainer feedback" value={sound.ui} disabled={!sound.enabled} onChange={(v) => setSound({ ui: v })} />
            <div className="btns">
              <button onClick={() => setSound({ ...DEFAULT_SOUND })}>Defaults</button>
              <button onClick={() => audio.test()} disabled={!sound.enabled}>
                Test
              </button>
            </div>
          </div>
          <p className="muted small">All sounds are synthesized in the browser (no recordings from the sim).</p>
        </section>

        <footer className="menu-foot">
          <span className={problem ? 'warn small' : 'muted small'}>
            {problem ?? `${profile.short} · ${f.origin} → ${f.dest} · ${f.cruiseAlt >= 18000 ? `FL${f.cruiseAlt / 100}` : `${f.cruiseAlt} ft`}`}
          </span>
          <div className="btns">
            {!firstRun && <button onClick={() => cfg.setMenuOpen(false)}>Cancel</button>}
            <button className="primary" onClick={start} disabled={!!problem}>
              {firstRun ? 'Start' : 'Start new flight'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
