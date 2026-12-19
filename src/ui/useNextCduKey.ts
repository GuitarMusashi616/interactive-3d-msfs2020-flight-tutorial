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
  const key = useSim((s) => (at > 0 && step?.expect && checkExpect(s, step.expect).ok ? null : nextCduKey(step, at, s.fms.scratch)));
  return shown ? key : null;
}

export const cduControl = (key: CduKey) => `cdu.${key.toLowerCase()}`;
