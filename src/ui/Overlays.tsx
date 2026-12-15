import { useEffect, useState } from 'react';
import { DATA } from '../data/schema';
import { currentStep, highlightActive, useTrainer } from '../store';
import { touchText, useMobile } from '../mobile';
import { hasCheckCallout } from '../scene/StepLabel';

/** Toast for click feedback (correct / wrong / info). */
export function FeedbackToast() {
  const fb = useTrainer((s) => s.feedback);
  const mobile = useMobile();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!fb) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), fb.kind === 'ok' ? 1800 : 6000);
    return () => clearTimeout(t);
  }, [fb]);
  if (!fb || !visible) return null;
  return (
    <div className={`toast toast-${fb.kind}`} role="status" aria-live="polite">
      {mobile ? touchText(fb.text) : fb.text}
    </div>
  );
}

/** In practice mode (no highlight) the instruction is shown on top of the 3D view. */
export function InstructionBar() {
  const step = useTrainer(currentStep);
  const active = useTrainer(highlightActive);
  const mode = useTrainer((s) => s.mode);
  const cameraMode = useTrainer((s) => s.cameraMode);
  if (!step) return null;
  // Check steps that point at a display carry their instruction in the 3D callout instead.
  const checkCallout = hasCheckCallout(step);
  const showBar = mode === 'practice' && (!active || step.kind === 'check') && !checkCallout;
  const showCheckBar = mode === 'learn' && step.kind === 'check' && !checkCallout;
  return (
    <>
      {(showBar || showCheckBar) && (
        <div className="instruction-bar">
          <b>{step.title}:</b> {step.instruction}
        </div>
      )}
      <div className="hud-hint small">
        {cameraMode === 'look'
          ? 'Seat view: right-drag to look around · arrow keys walk (Shift = faster) · Ctrl+Space back to the seat · scroll to zoom · left-click presses controls'
          : 'Orbit view: right-drag to orbit · middle-drag to pan · scroll to dolly · arrow keys walk · Ctrl+Space back to the seat'}
      </div>
    </>
  );
}

/** Dev tool: shows the glTF node name under the mouse / last clicked, and a JSON snippet to map it. */
export function InspectorPanel() {
  const inspector = useTrainer((s) => s.inspector);
  const hovered = useTrainer((s) => s.hovered);
  const inspected = useTrainer((s) => s.inspected);
  const missing = useTrainer((s) => s.missingNodes);
  if (!inspector) return null;
  const sel = inspected ?? hovered;
  const snippet = inspected
    ? JSON.stringify(
        {
          'my.control_id': {
            label: '…',
            panel: '…',
            location: '…',
            nodes: [inspected.nodeName],
            instructions: 'Click to push.',
          },
        },
        null,
        2,
      )
    : '';
  return (
    <div className="inspector">
      <div className="inspector-title">Control inspector</div>
      <div className="small muted">Hover = orange, click = select (yellow). Clicks don't advance steps while the inspector is on.</div>
      <div className="kv">
        <span>hover</span>
        <code>{hovered?.nodeName ?? '…'}</code>
      </div>
      {sel && (
        <>
          <div className="kv">
            <span>selected</span>
            <code>{inspected?.nodeName ?? '…'}</code>
          </div>
          <div className="kv">
            <span>mapped as</span>
            <code>{sel.controlId ? `${sel.controlId} (${DATA.controls[sel.controlId].label})` : 'not mapped'}</code>
          </div>
          <div className="kv">
            <span>node path</span>
            <code className="path">{sel.path.join(' ← ')}</code>
          </div>
        </>
      )}
      {inspected && !inspected.controlId && (
        <>
          <div className="small muted">Add to src/data/controls.json:</div>
          <pre>{snippet}</pre>
          <button onClick={() => navigator.clipboard?.writeText(snippet)}>Copy snippet</button>
        </>
      )}
      {missing.length > 0 && <div className="small warn">Mapped nodes missing from the model: {missing.join(', ')}</div>}
    </div>
  );
}
