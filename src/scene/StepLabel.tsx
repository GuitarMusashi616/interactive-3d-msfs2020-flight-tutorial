import { useMemo } from 'react';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { DATA } from '../data/schema';
import { currentStep, highlightActive, highlightTargets, useTrainer } from '../store';
import { entryHint } from '../sim/flow';
import { useSim } from '../sim/sim';
import { progressLines } from '../ui/progress';
import { controlBox } from './registry';

/**
 * Callout anchored on the target control: a leader line from the control to a card holding the
 * instruction and the MSFS "how to" text (or, for CDU steps, the key sequence).
 */
export function StepLabel() {
  const step = useTrainer(currentStep);
  const active = useTrainer(highlightActive);
  const clicked = useTrainer((s) => s.clickedTargets);
  const ready = useTrainer((s) => s.modelStatus === 'ready');
  // Re-render on sim changes only for the progress line (cheap: a few strings).
  const progress = useSim((s) => progressLines(step, s).join(' · '));

  const anchors = useMemo(() => {
    if (!ready || !step || !active) return [];
    const ids = step.kind === 'cdu' ? ['cdu.screen'] : highlightTargets(step, clicked);
    return ids
      .map((t) => ({ id: t, box: controlBox(t) }))
      .filter((a): a is { id: string; box: THREE.Box3 } => !!a.box)
      .map((a) => ({ id: a.id, pos: a.box.getCenter(new THREE.Vector3()) }));
  }, [ready, step, active, clicked]);

  if (!step || !anchors.length) return null;
  const [main, ...others] = anchors;
  const control = DATA.controls[main.id];
  const isCdu = step.kind === 'cdu';

  return (
    <>
      <Html position={main.pos} zIndexRange={[20, 10]} style={{ pointerEvents: 'none' }}>
        <div className="callout">
          <svg className="callout-line" width="90" height="70" viewBox="0 0 90 70">
            <circle cx="4" cy="66" r="4" />
            <line x1="4" y1="66" x2="88" y2="2" />
          </svg>
          <div className="callout-card">
            <div className="callout-target">{isCdu ? 'CDU entry' : control.label}</div>
            <div className="callout-instr">{step.instruction}</div>
            {isCdu && step.keys ? (
              <div className="callout-keys">{entryHint(step.keys)}</div>
            ) : (
              <div className="callout-msfs">
                <span>In MSFS:</span> {step.msfs ?? control.msfs}
              </div>
            )}
            {progress && <div className="callout-progress">{progress}</div>}
          </div>
        </div>
      </Html>
      {!isCdu &&
        others.map((o) => (
          <Html key={o.id} position={o.pos} zIndexRange={[20, 10]} style={{ pointerEvents: 'none' }}>
            <div className="callout-tag">{DATA.controls[o.id].label}</div>
          </Html>
        ))}
    </>
  );
}
