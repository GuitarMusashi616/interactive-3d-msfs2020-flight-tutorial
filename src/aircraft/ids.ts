/**
 * The trainable aircraft. This list drives the app, the asset server (vite.config.ts) and the tests:
 * adding an id here (and its folder in src/aircraft/) is how a plane is added.
 */
export const AIRCRAFT_IDS = ['cj4', 'a320', 'a380', 'a310', 'kingair', 'tbm930', 'b747'] as const;
export type AircraftId = (typeof AIRCRAFT_IDS)[number];

/** Aircraft whose models are loaded from the user's simulator conversion. */
export const LOCAL_ONLY_AIRCRAFT_IDS: readonly AircraftId[] = ['b747'];
