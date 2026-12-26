import { useRef, useState } from 'react';
import { addLocalModels, useModels } from '../localModels';

/** "Load my models": pick the `assets-local` folder made by setup-assets on this computer. */
export function LoadModels() {
  const models = useModels();
  const busy = Object.values(models).some(m => m.status === 'downloading');
  const input = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState(false);
  return (
    <div className="load-models">
      <button disabled={busy} type="button" onClick={() => input.current?.click()}>
        Open assets-local folder
      </button>
      <input
        ref={(el) => {
          input.current = el;
          el?.setAttribute('webkitdirectory', '');
        }}
        type="file"
        hidden
        onChange={async (e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length) setFailed(!(await addLocalModels(picked)).length);
        }}
      />
      <p className="muted small">
        Already have the files? Choose your folder to use them for this visit. Files stay on your computer.
      </p>
      {failed && <p role="alert" className="warn small">Choose an assets-local folder containing a complete cj4, a320, a380, a310, kingair, tbm930, c172 or b747 folder.</p>}
    </div>
  );
}
