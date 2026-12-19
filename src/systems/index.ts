/** Shared system modules (see types.ts) and the helpers to read an aircraft's settings for them. */
import type { AircraftId } from '../aircraft/ids';
import { definitionLoaded, definitionOf } from '../aircraft/definitions';
import type { SysSettings } from './types';

export * from './types';
export { buildSystems, withSystemActions } from './compose';

/** Settings of one of the aircraft's modules (undefined if it has none, or its code isn't loaded yet). */
export function settingsOf<K extends keyof SysSettings>(s: { aircraft: AircraftId }, key: K): SysSettings[K] | undefined {
  return definitionLoaded(s.aircraft) ? definitionOf(s.aircraft).model.sys.settings(key) : undefined;
}
