import { useMemo } from 'react';
import { useTrainer } from '../store';

/** "✓ Already set": the current step was done before it started. The bar runs until it checks itself off. */
export function AlreadySet() {
  const on = useTrainer((s) => s.entrySatisfied && !s.completed);
  const ms = useTrainer((s) => s.autoMs);
  const since = useTrainer((s) => s.autoSince);
  // Every copy (panel, callout, bar on top) shows the same countdown, whenever it appeared.
  const delay = useMemo(() => since - performance.now(), [since]);
  if (!on) return null;
  return (
    <div className="already" role="status">
      <span>✓ Already set{ms ? ': moving on…' : ''}</span>
      {ms > 0 && since > 0 && <i key={since} style={{ animationDuration: `${ms}ms`, animationDelay: `${delay}ms` }} />}
    </div>
  );
}

/** Its buttons: go on now, or stay here. */
export function AlreadySetButtons() {
  const ms = useTrainer((s) => s.autoMs);
  const { advance, holdStep } = useTrainer.getState();
  return (
    <>
      <button className="primary" onClick={advance}>
        Next step →
      </button>
      {ms > 0 && (
        <button onClick={holdStep} title="Don't move on by itself: stay on this step">
          Stay here
        </button>
      )}
    </>
  );
}
