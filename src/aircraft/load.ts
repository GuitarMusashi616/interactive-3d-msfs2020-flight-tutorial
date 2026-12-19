/** Loads everything an aircraft needs before it can be flown: its code and its lesson data (two chunks). */
import type { AircraftId } from './ids';
import { loadDefinition } from './definitions';
import { preloadData } from '../data/schema';

export async function loadAircraft(aircraft: AircraftId): Promise<void> {
  await Promise.all([loadDefinition(aircraft), preloadData(aircraft)]);
}
