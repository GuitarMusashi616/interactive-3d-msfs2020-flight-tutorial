import { useEffect, useState } from 'react';
import { initTrainer, useTrainer } from './store';
import { CduPopout, useCduKeyboard } from './ui/CduPopout';
import { DATA } from './data/schema';
import { registry } from './scene/registry';
import { Scene } from './scene/Scene';
import { SidePanel } from './ui/SidePanel';
import { FeedbackToast, InspectorPanel, InstructionBar } from './ui/Overlays';
import { SetupMenu } from './ui/SetupMenu';
import { AudioDriver } from './audio/AudioDriver';
import { useConfig, type AircraftId } from './config';
import { PROFILES } from './aircraft';
import { fetchModelMeta, useLocalModels } from './localModels';
import { LoadModels } from './ui/LoadModels';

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
  const aircraft = useConfig((s) => s.flight.aircraft);
  const rev = useConfig((s) => s.rev);
  const menuOpen = useConfig((s) => s.menuOpen);
  const localRev = useLocalModels((s) => s.rev);
  const [loaded, setLoaded] = useState<AircraftId | null>(null);

  // A new flight setup (menu "Start"): reload the procedures, route and simulator.
  useEffect(() => initTrainer(), [rev]);

  useEffect(() => {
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
        useTrainer.setState((s) => ({ seatRequest: s.seatRequest + 1 }));
      })
      .catch(() => !cancelled && setAssets('missing'));
    return () => {
      cancelled = true;
    };
  }, [aircraft, localRev]);

  if (DATA.errors.length)
    return (
      <div className="fatal">
        <h1>Data file errors</h1>
        <pre>{DATA.errors.join('\n\n')}</pre>
      </div>
    );

  return (
    <div className={`app ${collapsed ? 'panel-collapsed' : ''}`}>
      <SidePanel />
      <main className="stage">
        {assets === 'ok' && loaded === aircraft && <Scene key={aircraft} aircraft={aircraft} rev={rev} />}
        {assets === 'missing' && (
          <div className="scene-overlay">
            <div className="setup-card">
              <h2>{PROFILES[aircraft].title} model not found</h2>
              {import.meta.env.VITE_HOSTED && (
                <p>
                  This hosted copy includes the lessons and flight setup. For the 3D cockpit, load the models
                  from your computer.
                </p>
              )}
              <LoadModels />
              <p>No models yet? Build them from your local aircraft installation:</p>
              <pre>npm run setup-assets -- --aircraft {aircraft} --source "/path/to/installation"</pre>
              <button className="primary" onClick={() => useConfig.getState().setMenuOpen(true)}>
                Open the menu
              </button>
            </div>
          </div>
        )}
        <InstructionBar />
        <FeedbackToast />
        <InspectorPanel />
        <CduPopout />
      </main>
      {menuOpen && <SetupMenu />}
      <AudioDriver />
    </div>
  );
}
