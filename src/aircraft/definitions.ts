/**
 * The aircraft definitions (src/aircraft/<id>/index.ts), one chunk each, loaded when an aircraft is
 * chosen. Shared code reaches an aircraft's code only through definitionOf().
 */
import type { AircraftId } from './ids';
import type { AircraftDefinition } from './types';

const chunks = import.meta.glob<{ definition: AircraftDefinition }>('./*/index.ts');
const loaded = new Map<AircraftId, AircraftDefinition>();

/** Loads an aircraft's code; definitionOf() for it works once this has resolved. */
export async function loadDefinition(aircraft: AircraftId): Promise<void> {
  if (loaded.has(aircraft)) return;
  const load = chunks[`./${aircraft}/index.ts`];
  if (!load) throw new Error(`No aircraft definition for ${aircraft}`);
  loaded.set(aircraft, (await load()).definition);
}

export const definitionLoaded = (aircraft: AircraftId) => loaded.has(aircraft);

export function definitionOf(aircraft: AircraftId): AircraftDefinition {
  const d = loaded.get(aircraft);
  if (!d) throw new Error(`${aircraft}: aircraft code not loaded (loadAircraft)`);
  return d;
}
