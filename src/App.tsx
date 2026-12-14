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
  const [loaded, setLoaded] = useState<AircraftId | null>(null);

  // A new flight setup (menu "Start"): reload the procedures, route and simulator.
  useEffect(() => initTrainer(), [rev]);

  useEffect(() => {
    let cancelled = false;
    setAssets('checking');
    useTrainer.getState().setModelStatus('loading');
    fetch(`${import.meta.env.BASE_URL}assets-local/${PROFILES[aircraft].assets}/meta.json`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<Meta>) : Promise.reject(new Error(String(r.status)))))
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
  }, [aircraft]);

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
                  This hosted copy has no 3D models: they are converted from your own MSFS install and are
                  never published. The lessons in the side panel still work. For the 3D cockpit, clone the
                  repository and run it locally.
                </p>
              )}
              <p>
                Build the local assets from your MSFS install (personal use only, git-ignored):
              </p>
              <pre>npm run setup-assets -- --aircraft {aircraft} --msfs "/mnt/d/MSFS 2020"</pre>
              <p className="muted small">Then reload this page, or pick another aircraft in the menu.</p>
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
