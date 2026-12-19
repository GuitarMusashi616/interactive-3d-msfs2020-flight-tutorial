import { DATA } from '../data/schema';
import { PROFILES } from '../aircraft';
import { currentStep, highlightActive, useTrainer } from '../store';
import { nextCduKey } from '../sim/flow';
import { checkExpect, useSim } from '../sim/sim';
import type { CduKey } from '../fms/types';

/** The key to press next in the current CDU step (null: no such step, or not revealed in practice mode). */
export function useNextCduKey(): CduKey | null {
  const step = useTrainer(currentStep);
  const at = useTrainer((s) => s.cduAt);
  const shown = useTrainer(highlightActive);
  // Nothing more to press once the entry is in.
  const key = useSim((s) => {
    if (at > 0 && step?.expect && checkExpect(s, step.expect).ok) return null;
    if (PROFILES[s.aircraft].fieldEntry && step?.keys?.at(-1) === 'ENT') {
      const edit = s.fms.mcdu?.mfdEdit;
      return edit?.key === step.keys[0] ? nextCduKey(step, 1, edit.text) : (step.keys[0] as CduKey);
    }
    return nextCduKey(step, at, s.fms.scratch);
  });
  return shown ? key : null;
}

export function cduControl(key: CduKey) {
  const id = 'cdu.' + key.toLowerCase();
  // Menu commands have no physical key. Keep the lesson callout on the screen.
  return DATA.controls[id] ? id : 'cdu.screen';
}
