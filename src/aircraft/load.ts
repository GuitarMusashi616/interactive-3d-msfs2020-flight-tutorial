/**
 * Loads everything an aircraft needs before it can be flown: its code and its lesson data (two chunks),
 * and the navigation database (src/sim/navdata.ts; shared, loaded once).
 */
import type { AircraftId } from './ids';
import { loadDefinition } from './definitions';
import { preloadData } from '../data/schema';
import { loadNavData } from '../sim/navdata';
import { applyNavData } from '../sim/navdb';

export async function loadAircraft(aircraft: AircraftId): Promise<void> {
  await Promise.all([loadDefinition(aircraft), preloadData(aircraft), loadNavData().then(applyNavData)]);
}
