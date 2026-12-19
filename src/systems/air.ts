/** Air conditioning packs. */
import { toggle } from '../sim/state';
import type { AirState, SystemModule } from './types';

/** `packs`: pushbutton control ids, one per pack (on at power-up). */
export function airConditioning(packs: string[]): SystemModule<'air'> {
  return {
    name: 'air conditioning',
    key: 'air',
    init: (): AirState => ({ packs: packs.map(() => true) }),
    actions: Object.fromEntries(packs.map((id, i) => [id, { click: toggle((s) => s.sys.air!.packs[i], (s, v) => (s.sys.air!.packs[i] = v)) }])),
  };
}
