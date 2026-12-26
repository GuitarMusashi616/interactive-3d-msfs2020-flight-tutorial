import { useCallback, useEffect, useState } from 'react';
import { readFlight, watchFlight } from './flightSave';
import { initTrainer, restoreFlight, useTrainer } from './store';
import { CduPopout, useCduKeyboard } from './ui/CduPopout';
import { DATA } from './data/schema';
import { loadAircraft } from './aircraft/load';
import { PROFILES } from './aircraft';
import { registry } from './scene/registry';
import { Scene } from './scene/Scene';
import { SidePanel } from './ui/SidePanel';
import { FeedbackToast, InspectorPanel, InstructionBar } from './ui/Overlays';
import { SetupMenu } from './ui/SetupMenu';
import { AudioDriver } from './audio/AudioDriver';
import { useConfig, type AircraftId } from './config';
import { download, fetchModelMeta, textureSetFor, useModels } from './localModels';
import { lightenGraphics, useGraphics } from './graphics';
import { forgetModels } from './scene/models';
import { MobileHud } from './ui/MobileHud';
import { useMobile } from './mobile';
import { FlightPad, useFlightKeys, useFlightPad } from './ui/FlightPad';

interface Meta {
  generatedAt: string;
  pilotCamera: { eye: [number, number, number]; pitchDeg: number };
  /** Set when setup-assets also converted the exterior model. */
  exterior?: unknown;
}

export function App() {
  const [assets, setAssets] = useState<'checking' | 'ok' | 'missing'>('checking');
  const collapsed = useTrainer((s) => s.panelCollapsed);
  useCduKeyboard();
  useFlightKeys();
  const pad = useFlightPad();
  const aircraft = useConfig((s) => s.flight.aircraft);
  const rev = useConfig((s) => s.rev);
  const menuOpen = useConfig((s) => s.menuOpen);
  const firstRun = useConfig((s) => s.firstRun);
  const mobile = useMobile();
  // The 3D view is built again after a lost WebGL context, with the heaviest settings turned down.
  const [sceneGen, setSceneGen] = useState(0);
  const contextLost = useCallback(() => {
    lightenGraphics();
    useTrainer.setState({ feedback: { kind: 'info', text: 'The graphics card ran out of memory: the 3D view was reloaded with lighter graphics settings (menu → Graphics).', at: Date.now() } });
    setTimeout(() => setSceneGen((g) => g + 1), 300);
  }, []);
  useEffect(() => void document.documentElement.classList.toggle('mobile', mobile), [mobile]);
  const [loaded, setLoaded] = useState<AircraftId | null>(null);
  // The texture set in use (the setting, as far as this aircraft has it): another one reloads the 3D
  // view, and the models with the old textures are dropped from memory.
  const wantedSet = useGraphics((s) => s.settings.textureSet);
  const { status: modelStatus, progress } = useModels((m) => m[aircraft]);
  const textureSet = textureSetFor(aircraft, wantedSet);
  useEffect(() => forgetModels((url) => url.endsWith(`&tex=${textureSet}`)), [textureSet]);

  // The browser tab shows the aircraft being flown.
  useEffect(() => {
    const p = firstRun ? null : PROFILES[aircraft];
    document.title = p ? `${p.short} cockpit trainer` : 'Cockpit trainer';
    document.querySelector('link[rel="icon"]')?.setAttribute('href', `${import.meta.env.BASE_URL}${p ? `${aircraft}-icon` : 'icon'}.svg`);
  }, [aircraft, firstRun]);

  // A new flight setup (menu "Start"): load that aircraft's code and lessons, then reload the procedures, route
  // and simulator. The 3D view waits for it.
  const [resuming, setResuming] = useState(false);
  const [dataRev, setDataRev] = useState(-1);
  useEffect(() => {
    let cancelled = false;
    loadAircraft(aircraft).then(() => {
      if (cancelled) return;
      initTrainer();
      const saved = rev === 0 && readFlight();
      if (saved) restoreFlight(saved);
      setResuming(!!saved);
      setDataRev(rev);
    });
    return () => {
      cancelled = true;
    };
  }, [rev, aircraft]);

  useEffect(() => {
    if (!resuming || rev !== 0 || !firstRun) return;
    if (modelStatus === 'idle') void download(aircraft);
    if (useModels.getState()[aircraft].progress === 100) {
      setResuming(false);
      useConfig.setState({ firstRun: false, menuOpen: false });
    }
  }, [resuming, rev, firstRun, aircraft, modelStatus]);

  useEffect(() => {
    if (!firstRun && dataRev === rev) return watchFlight(rev);
  }, [firstRun, dataRev, rev]);

  useEffect(() => {
    if (firstRun) return;
    let cancelled = false;
    setAssets('checking');
    useTrainer.getState().setModelStatus('loading');
    fetchModelMeta<Meta>(aircraft)
      .then((meta) => {
        if (cancelled) return;
        registry.eye.fromArray(meta.pilotCamera.eye);
        registry.pitchDeg = meta.pilotCamera.pitchDeg;
        registry.version = meta.generatedAt;
        registry.exteriorBox = null;
        registry.exteriorRoot = null;
        useTrainer.getState().setExteriorAvailable(!!meta.exterior);
        setLoaded(aircraft);
        setAssets('ok');
        useTrainer.setState((s) => ({ seatRequest: s.seatRequest + 1, exteriorRequest: 0, exteriorReady: false }));
      })
      .catch(() => { if (!cancelled) { setAssets('missing'); useConfig.setState({ firstRun: true, menuOpen: true }); } });
    return () => {
      cancelled = true;
    };
  }, [aircraft, firstRun, rev]);

  if (firstRun && resuming && rev === 0) return (
    <main className="hangar"><div>
      <h1>Resuming {PROFILES[aircraft].short}</h1>
      {modelStatus === 'error' ? <>
        <p>Some aircraft files are unavailable. Your flight is saved.</p>
        <button onClick={() => void download(aircraft)}>Retry</button>
      </> : <p>Restoring aircraft files… {progress}%</p>}
      <button onClick={() => setResuming(false)}>Choose another aircraft</button>
    </div></main>
  );

  if (firstRun || assets === 'missing') return <SetupMenu picker />;

  if (DATA.errors.length)
    return (
      <div className="fatal">
        <h1>Data file errors</h1>
        <pre>{DATA.errors.join('\n\n')}</pre>
      </div>
    );

  return (
    <div className={`app ${mobile ? 'app-mobile' : ''} ${collapsed ? 'panel-collapsed' : ''}`}>
      {mobile && !collapsed && <button className="m-scrim" onClick={() => useTrainer.getState().togglePanel()} aria-label="Close the lesson panel" />}
      <SidePanel />
      <main className={`stage ${pad && !mobile ? 'with-pad' : ''}`}>
        {assets === 'ok' && loaded === aircraft && dataRev === rev && <Scene key={`${aircraft}:${textureSet}:${sceneGen}`} aircraft={aircraft} rev={rev} onContextLost={contextLost} />}
        {mobile ? <MobileHud /> : <InstructionBar />}
        {!mobile && pad && <FlightPad />}
        <FeedbackToast />
        {!mobile && <InspectorPanel />}
        <CduPopout />
      </main>
      {menuOpen && <SetupMenu />}
      <AudioDriver />
    </div>
  );
}
