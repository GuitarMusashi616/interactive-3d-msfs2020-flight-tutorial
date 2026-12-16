import { FREE_STARTS, useTrainer } from '../store';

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
          <div><dt><kbd>W</kbd> <kbd>S</kbd></dt><dd>push / pull the stick, 10° at a time</dd></div>
          <div><dt><kbd>A</kbd> <kbd>D</kbd></dt><dd>bank left / right 10°</dd></div>
          <div><dt><kbd>Q</kbd> <kbd>E</kbd></dt><dd>rudder, and steering on the ground</dd></div>
          <div><dt><kbd>X</kbd></dt><dd>centre everything (flies level)</dd></div>
          <div><dt><kbd>R</kbd> <kbd>F</kbd></dt><dd>thrust up / down (Shift: next detent)</dd></div>
          <div><dt><kbd>B</kbd></dt><dd>brakes, while held</dd></div>
        </dl>
      )}
      <p className="small muted">Shift makes the stick steps 2° instead of 10°. The stick stays where you put it.</p>
    </section>
  );
}
