import type { AircraftProfile } from '../types';

/** What the Airbus aircraft share (systems, FCU, MCDU logic, displays, sounds). */
export const AIRBUS = {
  family: 'airbus',
  detents: ['REV', 'IDLE', 'CL', 'FLX', 'TOGA'],
  idleDetent: 1,
  flapSteps: [0, 1, 2, 3, 4],
  flapLabel: (v: number) => (v === 4 ? 'FULL' : String(v)),
  fuelUnit: 'KG',
  managedSpeed: true,
  autothrust: true,
  altSelInit: 100,
  engineIdle: { n1: 19.5, n2: 59, itt: 420, minN2: 58 },
  mapControls: ['efis.nd_mode', 'efis.nd_range'],
  hideableYokes: false,
} satisfies Partial<AircraftProfile>;

export const AIRBUS_AUDIO = {
  whineHz: 2600,
  apuGain: 0.09,
  raCalls: [2500, 1000, 500, 400, 300, 200, 100, 50, 40, 30, 20, 10],
  airbusAlerts: true,
  parkingBrakePan: 0,
} satisfies Partial<AircraftProfile['audio']>;
