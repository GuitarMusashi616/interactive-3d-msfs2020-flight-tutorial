import { useEffect, useState } from 'react';
import { initTrainer, useTrainer } from './store';
import { CduPopout, useCduKeyboard } from './ui/CduPopout';
import { DATA } from './data/schema';
import { registry } from './scene/registry';
import { Scene } from './scene/Scene';
import { SidePanel } from './ui/SidePanel';
import { FeedbackToast, InspectorPanel, InstructionBar } from './ui/Overlays';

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
  useEffect(() => initTrainer(), []);

  useEffect(() => {
    fetch('/assets-local/cj4/meta.json', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<Meta>) : Promise.reject(new Error(String(r.status)))))
      .then((meta) => {
        registry.eye.fromArray(meta.pilotCamera.eye);
        registry.pitchDeg = meta.pilotCamera.pitchDeg;
        registry.version = meta.generatedAt;
        useTrainer.getState().setExteriorAvailable(!!meta.exterior);
        setAssets('ok');
      })
      .catch(() => setAssets('missing'));
  }, []);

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
        {assets === 'ok' && <Scene />}
        {assets === 'missing' && (
          <div className="scene-overlay">
            <div className="setup-card">
              <h2>Cockpit model not found</h2>
              <p>
                Build the local assets from your MSFS install (personal use only, git-ignored):
              </p>
              <pre>npm run setup-assets -- --msfs "/mnt/d/MSFS 2020"</pre>
              <p className="muted small">Then reload this page.</p>
            </div>
          </div>
        )}
        <InstructionBar />
        <FeedbackToast />
        <InspectorPanel />
        <CduPopout />
      </main>
    </div>
  );
}
