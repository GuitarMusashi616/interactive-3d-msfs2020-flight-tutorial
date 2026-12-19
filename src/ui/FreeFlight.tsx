import { FREE_STARTS, useTrainer } from '../store';
import { useKeyLabel, type BindingId } from '../keybindings';

/** An action's key, as set on the Controls page. */
function Key({ id }: { id: BindingId }) {
  const label = useKeyLabel(id);
  return label ? <kbd>{label}</kbd> : null;
}

/** Free flight: where to start, and the keys. */
export function FreeFlightCard({ onPick, mobile = false }: { onPick?: () => void; mobile?: boolean }) {
  const startFree = useTrainer((s) => s.startFree);
  return (
    <section className="card free-card">
      <div className="card-title">Free flight</div>
      <p className="small">No steps and no help: every control works and the aircraft goes where you steer it. Start from:</p>
      <div className="free-starts">
        {FREE_STARTS.map((f) => (
          <button key={f.id} title={f.hint} onClick={() => { startFree(f.id); onPick?.(); }}>
            <b>{f.label}</b>
            <small>{f.hint}</small>
          </button>
        ))}
      </div>
      {!mobile && (
        <dl className="key-help">
          <div><dt><Key id="pitchDown" /> <Key id="pitchUp" /></dt><dd>push / pull the stick, 10° at a time</dd></div>
          <div><dt><Key id="rollLeft" /> <Key id="rollRight" /></dt><dd>bank left / right 10°</dd></div>
          <div><dt><Key id="yawLeft" /> <Key id="yawRight" /></dt><dd>rudder, and steering on the ground</dd></div>
          <div><dt><Key id="center" /></dt><dd>centre everything (flies level)</dd></div>
          <div><dt><Key id="thrustUp" /> <Key id="thrustDown" /></dt><dd>thrust up / down (Shift: next detent)</dd></div>
          <div><dt><Key id="brakes" /></dt><dd>brakes, while held</dd></div>
        </dl>
      )}
      <p className="small muted">Shift makes the stick steps 2° instead of 10°. The stick stays where you put it. Change the keys in the menu (☰ → Controls).</p>
    </section>
  );
}
