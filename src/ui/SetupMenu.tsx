import { useEffect, useMemo, useState } from 'react';
import { AIRCRAFT_IDS, PROFILES } from '../aircraft';
import { cleanFlightId, DEFAULT_FLIGHT, DEFAULT_HELP, DEFAULT_SOUND, FLIGHT_ID_MAX, flightIdOf, useConfig, type FlightSettings, type HelpMode, type LessonHelp, type SoundSettings } from '../config';
import { AIRPORTS, AIRPORT_REGIONS, bearingDeg, distanceNm, findAirport } from '../sim/navdb';
import { autoCruiseFor, chooseRunways, currentRoute, maxCruiseFor, parseRouteString } from '../sim/route';
import { hasRealData } from '../sim/navdb';
import { audio } from '../audio/engine';
import { download, sizeMB, useModels } from '../localModels';
import { useMobile } from '../mobile';
import { LoadModels } from './LoadModels';
import { GraphicsSection } from './GraphicsSettings';
import { ControlsSection } from './ControlsSettings';
import { keyLabel } from '../keybindings';
import { liveriesOf, type Livery } from '../localModels';

function LiveryPicker({ aircraft }: { aircraft: FlightSettings['aircraft'] }) {
  const source = useModels(m => m[aircraft].status === 'local');
  const chosen = useConfig((s) => s.liveries[aircraft] ?? '');
  const setLivery = useConfig((s) => s.setLivery);
  const [liveries, setLiveries] = useState<Livery[]>([]);
  useEffect(() => {
    let live = true;
    setLiveries([]);
    void liveriesOf(aircraft).then((l) => live && setLiveries(l));
    return () => void (live = false);
  }, [aircraft, source]);
  return <div className="aircraft-options"><label>
    <span className="muted small">Livery · {liveries.length + 1} available</span>
    <select value={chosen} onChange={e => setLivery(aircraft, e.target.value)}>
      <option value="">Default · {PROFILES[aircraft].short}</option>
      {liveries.map(l => <option key={l.id} value={l.id}>{l.name}{l.by && ' · ' + l.by}</option>)}
    </select>
  </label></div>;
}

function AircraftOptions({ aircraft }: { aircraft: FlightSettings['aircraft'] }) {
  const profile = PROFILES[aircraft];
  const cabin = useConfig((s) => s.cabin);
  const experimental = useConfig((s) => s.experimental);
  const setExperimental = useConfig((s) => s.setExperimental);
  const setCabin = useConfig((s) => s.setCabin);
  if (!profile.cabin) return null;
  return (
    <div className="aircraft-options">
      {profile.cabin && (
        <label className="check">
          <input type="checkbox" checked={cabin} onChange={(e) => setCabin(e.target.checked)} />
          <span>
            Passenger cabin
            <span className="muted small">
              {' '}
              · click the cockpit door to open it and walk back (arrow keys{profile.cabin.walk.max[1] - profile.cabin.walk.min[1] > 2 ? `, ${keyLabel('camUp')} / ${keyLabel('camDown')} between the decks` : ''}). A large extra
              download and millions more triangles: slower computers may stutter.
            </span>
          </span>
        </label>
      )}
      {profile.cabin && cabin && (
        <label className="check">
          <input type="checkbox" checked={experimental} onChange={(e) => setExperimental(e.target.checked)} />
          <span>Experimental features <span className="muted small">· passengers, flight attendants, Lavatory and Call attendant</span></span>
        </label>
      )}
    </div>
  );
}

type SubPage = 'controls' | 'graphics' | 'sound';
const SUB_PAGES: [SubPage, string, string][] = [
  ['controls', 'Controls', 'Keyboard keys for moving the camera and flying'],
  ['graphics', 'Graphics', 'Quality, resolution, textures, clouds'],
  ['sound', 'Sound', 'Volume of engines, switches, alerts and callouts'],
];

/** Shortest trip the generated SID / airway / approach still fits in. */
const MIN_TRIP_NM = 100;
const MIN_CRUISE = 6000;

function Slider({ label, value, onChange, disabled }: { label: string; value: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <label className="slider">
      <span>{label}</span>
      <input type="range" min={0} max={1} step={0.05} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="val">{Math.round(value * 100)}</span>
    </label>
  );
}

/** The airports, grouped by region. */
function AirportOptions() {
  return (
    <>
      {AIRPORT_REGIONS.map((r) => (
        <optgroup key={r} label={r}>
          {AIRPORTS.filter((ap) => ap.region === r).map((ap) => (
            <option key={ap.ident} value={ap.ident}>
              {ap.ident} · {ap.city}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

const HELP_ROWS: [keyof LessonHelp, string, string][] = [
  ['configure', 'Set up the cockpit for me', 'Switches, levers, engines, autopilot and FMS as that step expects'],
  ['teleport', 'Move the aircraft for me', 'To where that step starts: position, altitude, speed'],
];

/**
 * Flight setup: aircraft, departure / arrival airports and runways, cruise level, an optional route
 * string, and sound. "Start" applies it: the trainer rebuilds the route (real SID, airways, STAR and
 * approach from the navigation database, src/sim/route.ts), reloads the lessons for the aircraft and
 * puts you at the gate.
 */
export function SetupMenu({ picker = false, canResume = false }: { picker?: boolean; canResume?: boolean }) {
  const cfg = useConfig();
  const models = useModels();
  const mobile = useMobile();
  const [f, setF] = useState<FlightSettings>(() => ({ ...cfg.flight }));
  const [search, setSearch] = useState('');
  const fleet = AIRCRAFT_IDS.filter(id => {
    const p = PROFILES[id];
    return [id, p.title, p.subtitle, p.family].join(' ').toLowerCase().includes(search.trim().toLowerCase());
  });
  const selected = models[f.aircraft];
  const busy = selected.status === 'checking' || selected.status === 'downloading';
  const ready = selected.progress === 100;
  const profile = PROFILES[f.aircraft];
  const origin = findAirport(f.origin);
  const dest = findAirport(f.dest);
  const dist = origin && dest ? distanceNm(origin, dest) : 0;
  const course = origin && dest ? bearingDeg(origin, dest) : 0;
  const ceiling = maxCruiseFor(dist, profile.maxCruiseAlt, profile.climbFtPerNm);
  // "Auto" (0): the sensible level for this trip and aircraft.
  const autoAlt = autoCruiseFor(dist, profile.maxCruiseAlt, course, profile.climbFtPerNm);
  const crzAlt = f.cruiseAlt || autoAlt;
  const eastbound = ((course % 360) + 360) % 360 < 180;
  const fl = (a: number) => (a >= 18000 ? `FL${a / 100}` : `${a.toLocaleString()} ft`);
  const runways = origin && dest ? chooseRunways({ route: f.route }, origin, dest) : null;
  const autoDep = runways?.depRwy.id ?? '';
  const autoArr = runways?.arrRwy.id ?? '';
  // The pilot's route string, checked against the database (flown only when it is valid).
  const real = !!origin && !!dest && hasRealData(origin.ident) && hasRealData(dest.ident);
  const routeError = useMemo(() => {
    if (!f.route?.trim() || !origin || !dest || !runways) return null;
    if (!real) return 'Needs the navigation database for both airports.';
    return parseRouteString(f.route, origin, dest, f.depRwy || runways.depRwy.id, f.arrRwy || runways.arrRwy.id).error ?? null;
  }, [f.route, f.depRwy, f.arrRwy, origin, dest, runways, real]);
  const cur = currentRoute();
  const curText = cur.origin.ident === f.origin && cur.dest.ident === f.dest ? cur.text : null;

  const problem = useMemo(() => {
    if (!origin || !dest) return 'Pick both airports.';
    if (origin.ident === dest.ident) return 'Departure and arrival must differ.';
    if (dist < MIN_TRIP_NM) return `Too short: at least ${MIN_TRIP_NM} NM between the airports.`;
    if (dist > profile.rangeNm) return `${Math.round(dist)} NM is beyond the ${profile.short}'s range (~${profile.rangeNm} NM).`;
    return null;
  }, [profile, origin, dest, dist]);

  const set = (p: Partial<FlightSettings>) => setF((cur) => ({ ...cur, ...p }));
  const sound = cfg.sound;
  const setSound = (p: Partial<SoundSettings>) => {
    cfg.setSound(p);
    audio.resume();
  };

  // Keep the cruise level legal for the trip and aircraft (Auto always is).
  useEffect(() => {
    if (!dist || !f.cruiseAlt) return;
    const clamped = Math.max(MIN_CRUISE, Math.min(ceiling, f.cruiseAlt));
    if (clamped !== f.cruiseAlt) set({ cruiseAlt: clamped });
  }, [ceiling, dist, f.cruiseAlt]);

  /** A settings page open over the flight setup. */
  const [sub, setSub] = useState<SubPage | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (sub) setSub(null);
      else if (!picker) cfg.setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cfg, picker, sub]);

  const start = () => {
    if (problem || busy) return;
    if (!ready) return void download(f.aircraft);
    audio.resume();
    audio.ui('start');
    cfg.applyFlight({ ...f, cruiseAlt: Math.round(f.cruiseAlt / 1000) * 1000 });
  };

  const levels: number[] = [];
  for (let a = MIN_CRUISE; a <= ceiling; a += 1000) levels.push(a);

  const cards = (
    <div className="aircraft-cards">
      {fleet.map(id => {
        const { status, progress } = models[id];
        const label = {
          checking: 'Checking downloads…', idle: 'Not downloaded', downloading: `Downloading · ${progress}%`,
          cached: 'Downloaded', local: 'Local folder', session: 'Ready for this visit', error: 'Download interrupted',
        }[status];
        return (
          <button key={id} aria-pressed={f.aircraft === id}
            className={`aircraft-card ${f.aircraft === id ? 'on' : ''}`}
            onClick={() => set({ aircraft: id })}>
            <span className="plane-art" aria-hidden="true">
              <img src={`${import.meta.env.BASE_URL}${id}.svg`} alt="" />
              <img style={{ clipPath: `inset(0 ${100 - (f.aircraft === id ? 100 : progress)}% 0 0)` }} src={`${import.meta.env.BASE_URL}${id}.svg`} alt="" />
            </span>
            <span className="plane-info">
              <strong>{PROFILES[id].title}</strong>
              <span className="meter"><span style={{ width: progress + '%' }} /></span>
              <span className="plane-state">
                <span>{label}</span>
                <b>{f.aircraft === id ? '✓ Selected' : progress === 100 ? 'Ready' : sizeMB(id) + ' MB'}</b>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );

  if (picker) return (
    <main className="hangar planner">
      <div>
        <header className="menu-head">
          <div><div className="trainer-name">Cockpit trainer</div><h1>Plan your flight</h1></div>
          {canResume && <button disabled={models[cfg.flight.aircraft].status === 'checking' || models[cfg.flight.aircraft].status === 'downloading'}
            onClick={() => {
              if (models[cfg.flight.aircraft].progress !== 100) return void download(cfg.flight.aircraft);
              audio.resume();
              useConfig.setState({ firstRun: false, menuOpen: false });
            }}>Resume {PROFILES[cfg.flight.aircraft].short} · {cfg.flight.origin} → {cfg.flight.dest}</button>}
        </header>
        <div className="plan-grid">
          <div>
            <input type="search" value={search} aria-label="Search aircraft" placeholder={`Search ${AIRCRAFT_IDS.length} aircraft by name or type`} onChange={e => setSearch(e.target.value)} />
            {cards}
            {!fleet.length && <p>No matching aircraft. <button className="link" onClick={() => setSearch('')}>Clear search</button></p>}
            {!mobile && <LoadModels />}
          </div>
          <aside className="menu dispatch">
            <h2>{profile.title}</h2>
            <span className="muted small">{profile.subtitle} · {profile.rangeNm.toLocaleString()} NM range</span>
            <LiveryPicker key={f.aircraft} aircraft={f.aircraft} />
        <section>
          <div className="menu-head"><h3>Route</h3><button className="link small" onClick={() => set({ ...DEFAULT_FLIGHT, aircraft: f.aircraft })}>Reset route</button></div>
          <div className="route-grid">
            <label>
              <span className="muted small">Departure airport</span>
              <select value={f.origin} onChange={(e) => set({ origin: e.target.value, depRwy: '', route: '' })}>
                <AirportOptions />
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
              <span className="muted small">Arrival airport</span>
              <select value={f.dest} onChange={(e) => set({ dest: e.target.value, arrRwy: '', route: '' })}>
                <AirportOptions />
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
              <select value={f.cruiseAlt} onChange={(e) => set({ cruiseAlt: Number(e.target.value) })} disabled={!levels.length} title="Auto picks the highest level the trip leaves time to climb to, cruise at and descend from (odd levels eastbound, even westbound)">
                <option value={0}>Auto ({fl(autoAlt)})</option>
                {levels.map((a) => (
                  <option key={a} value={a}>
                    {fl(a)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="muted small">Flight ID</span>
              <span className="flight-id">
                <input
                  type="text"
                  value={f.flightId}
                  placeholder={profile.flightId}
                  maxLength={FLIGHT_ID_MAX}
                  spellCheck={false}
                  autoCapitalize="characters"
                  title={`Flight number or call sign typed into the FMS in the lessons. Empty: ${profile.flightId}, the ${profile.short} default.`}
                  onChange={(e) => set({ flightId: cleanFlightId(e.target.value) })}
                />
                {f.flightId && (
                  <button type="button" className="link small" onClick={() => set({ flightId: '' })} title={`Back to the ${profile.short} default, ${profile.flightId}`}>
                    Default
                  </button>
                )}
              </span>
            </label>
            <label className="route-string">
              <span className="muted small">Route (optional: SID, airways and fixes, STAR)</span>
              <input
                type="text"
                spellCheck={false}
                value={f.route ?? ''}
                placeholder={curText ?? 'Automatic'}
                onChange={(e) => set({ route: e.target.value.toUpperCase() })}
              />
              {routeError && <span className="small warn">{routeError}: the automatic route is flown instead.</span>}
            </label>
            <div className="route-info small">
              {dist > 0 && (
                <>
                  <div>
                    {Math.round(dist)} NM direct · course {String(Math.round(course) % 360).padStart(3, '0')}°
                  </div>
                  <div className="muted">
                    {autoAlt === ceiling
                      ? `Auto: ${fl(autoAlt)}, the highest sensible level for this trip`
                      : `Auto: ${fl(autoAlt)} (${eastbound ? 'odd' : 'even'} thousands flying ${eastbound ? 'east' : 'west'}); highest sensible for this trip: ${fl(ceiling)}`}
                  </div>
                </>
              )}
            </div>
          </div>
        </section>
            <footer className="menu-foot">
              <span className={problem ? 'warn small' : 'muted small'}>{problem ?? `${flightIdOf(f)} · ${f.origin} → ${f.dest} · ${fl(crzAlt)}`}</span>
              <button className="primary" onClick={start} disabled={!!problem || busy}>
                {ready ? 'Start flight →' : busy ? selected.status === 'checking' ? 'Checking…' : `Downloading ${selected.progress}%` :
                  `${selected.status === 'error' ? 'Retry' : 'Download'} · ${sizeMB(f.aircraft)} MB`}
              </button>
            </footer>
          </aside>
        </div>
      </div>
    </main>
  );

  if (sub) {
    const [, title] = SUB_PAGES.find(([id]) => id === sub)!;
    return (
      <div className="menu-backdrop" role="dialog" aria-modal="true" aria-label={title}>
        <div className="menu menu-sub">
          <header className="menu-head">
            <div className="menu-crumbs">
              <button className="link" onClick={() => setSub(null)}>
                ‹ Settings
              </button>
              <h2>{title}</h2>
            </div>
            <button className="icon" onClick={() => cfg.setMenuOpen(false)} aria-label="Close the menu">×</button>
          </header>
          {sub === 'controls' && <ControlsSection />}
          {sub === 'graphics' && <GraphicsSection title={false} />}
          {sub === 'sound' && (
            <section>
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
          )}
          <footer className="menu-foot">
            <span className="muted small">{sub === 'controls' ? 'Keys are kept in this browser.' : 'Changes apply at once.'}</span>
            <div className="btns">
              <button className="primary" onClick={() => setSub(null)}>
                Done
              </button>
            </div>
          </footer>
        </div>
      </div>
    );
  }

  return (
    <div className="menu-backdrop" role="dialog" aria-modal="true" aria-label="Flight settings">
      <div className="menu">
        <header className="menu-head">
          <h2>Flight settings</h2>
          <button className="icon" onClick={() => cfg.setMenuOpen(false)} aria-label="Close the menu">×</button>
        </header>
        <AircraftOptions aircraft={cfg.flight.aircraft} />
        <section>
          <h3>Settings</h3>
          <div className="settings-links">
            {SUB_PAGES.map(([id, title, hint]) => (
              <button key={id} onClick={() => setSub(id)}>
                <b>{title} ›</b>
                <span className="muted small">{hint}</span>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3>Lessons</h3>
          <p className="muted small">When you jump to another step or lesson (the step list, Skip, the next lesson):</p>
          <table className="help-grid">
            <thead>
              <tr>
                <th />
                <th scope="col">Learn</th>
                <th scope="col">Practice</th>
              </tr>
            </thead>
            <tbody>
              {HELP_ROWS.map(([key, label, hint]) => (
                <tr key={key}>
                  <th scope="row">
                    {label}
                    <span className="muted small">{hint}</span>
                  </th>
                  {(['learn', 'practice'] as HelpMode[]).map((mode) => (
                    <td key={mode}>
                      <input
                        type="checkbox"
                        aria-label={`${label} (${mode} mode)`}
                        checked={cfg.help[mode][key]}
                        onChange={(e) => cfg.setHelp(mode, { [key]: e.target.checked })}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="btns">
            <button
              onClick={() => {
                cfg.setHelp('learn', DEFAULT_HELP.learn);
                cfg.setHelp('practice', DEFAULT_HELP.practice);
              }}
            >
              Defaults
            </button>
          </div>
        </section>

        <footer className="menu-foot">
          <button onClick={() => useConfig.setState({ firstRun: true, menuOpen: true })}>Back to main menu</button>
          <button className="primary" onClick={() => cfg.setMenuOpen(false)}>Resume flight</button>
        </footer>
      </div>
    </div>
  );
}
