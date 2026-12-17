/** Static facts about each trainable aircraft (names, assets, cockpit geometry, limits). */
import type { AircraftId } from './config';

export interface AircraftProfile {
  id: AircraftId;
  title: string;
  short: string;
  subtitle: string;
  /** Folder under /assets-local/. */
  assets: string;
  /** Name of the flight-management keyboard unit. */
  cduName: 'CDU' | 'MCDU';
  /** Throttle detent names, index = state value. */
  detents: string[];
  /** Index of the idle detent (the A320 has REV below it). */
  idleDetent: number;
  /** Flap lever positions (state values) and their labels. */
  flapSteps: number[];
  flapLabel: (v: number) => string;
  fuelUnit: 'LB' | 'KG';
  /** Eye height above the ground when parked (m), for the outside world. */
  eyeHeight: number;
  maxCruiseAlt: number;
  rangeNm: number;
  /** Arrow-key walking limits inside the cockpit (glTF metres; +X = left, +Z = forward). */
  walk: { min: [number, number, number]; max: [number, number, number] };
  /** Approximate wingspan (m): ground shadow size. */
  span: number;
  /** Controls whose union is the pilot's CDU/MCDU unit (framing for CDU steps). */
  cduFrame: string[];
  /** The yoke / sidestick can be hidden. */
  hideableYokes: boolean;
}

export const PROFILES: Record<AircraftId, AircraftProfile> = {
  cj4: {
    id: 'cj4',
    title: 'Cessna Citation CJ4',
    short: 'CJ4',
    subtitle: 'Working Title CJ4 · light jet',
    assets: 'cj4',
    cduName: 'CDU',
    detents: ['IDLE', 'CRU', 'CLB', 'TO'],
    idleDetent: 0,
    flapSteps: [0, 15, 35],
    flapLabel: (v) => String(v),
    fuelUnit: 'LB',
    eyeHeight: 2.4,
    maxCruiseAlt: 45000,
    rangeNm: 2000,
    walk: { min: [-0.5, 0.5, -1.85], max: [0.5, 1.55, 3.8] },
    span: 15.5,
    cduFrame: ['cdu.screen', 'cdu.l1', 'cdu.r1', 'cdu.l6', 'cdu.r6', 'cdu.z', 'cdu.exec', 'cdu.idx'],
    hideableYokes: true,
  },
  a320: {
    id: 'a320',
    title: 'Airbus A320neo V2',
    short: 'A320neo',
    subtitle: 'iniBuilds A320neo V2 · airliner',
    assets: 'a320',
    cduName: 'MCDU',
    detents: ['REV', 'IDLE', 'CL', 'FLX', 'TOGA'],
    idleDetent: 1,
    flapSteps: [0, 1, 2, 3, 4],
    flapLabel: (v) => (v === 4 ? 'FULL' : String(v)),
    fuelUnit: 'KG',
    eyeHeight: 5.0,
    maxCruiseAlt: 39000,
    rangeNm: 3400,
    walk: { min: [-0.75, 0.55, 10.75], max: [0.75, 1.55, 13.0] },
    span: 35.8,
    cduFrame: ['cdu.screen', 'cdu.l1', 'cdu.r1', 'cdu.l6', 'cdu.r6', 'cdu.z', 'cdu.dir', 'cdu.clr'],
    hideableYokes: false,
  },
};

export const AIRCRAFT_IDS = Object.keys(PROFILES) as AircraftId[];

/** "CLB", or "CRU +40 %" between two detents. */
export function leverLabel(s: { aircraft: AircraftId }, v: number): string {
  const names = PROFILES[s.aircraft].detents;
  const i = Math.floor(v + 0.001);
  const part = Math.round((v - i) * 100);
  return part > 0 ? `${names[i]} +${part} %` : names[i];
}
