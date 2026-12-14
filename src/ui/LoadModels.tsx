import { useRef, useState } from 'react';
import { addLocalModels } from '../localModels';

/** "Load my models": pick the `assets-local` folder made by setup-assets on this computer. */
export function LoadModels() {
  const input = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState(false);
  return (
    <div className="load-models">
      <button type="button" onClick={() => input.current?.click()}>
        Load my models
      </button>
      <input
        ref={(el) => {
          input.current = el;
          el?.setAttribute('webkitdirectory', '');
        }}
        type="file"
        hidden
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length) setFailed(!addLocalModels(picked).length);
        }}
      />
      <p className="muted small">
        Pick your <code>assets-local</code> folder. Your browser may call this an upload, but the files stay on your
        computer. Pick it again after reloading the page.
      </p>
      {failed && <p className="warn small">No models found in that folder. Run setup-assets first, then pick assets-local.</p>}
    </div>
  );
}
