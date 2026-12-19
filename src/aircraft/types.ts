import type { AircraftId } from './ids';

/**
 * Static facts about one aircraft, and the traits that shared code reads instead of checking aircraft
 * ids (`npm run check-controls` fails if an id check appears in shared code).
 */
export interface AircraftProfile {
  id: AircraftId;
  title: string;
  short: string;
  subtitle: string;
  /** Folder under /assets-local/. */
  assets: string;
  /** Systems family: which state sections, panels and display styles it uses (see sim/a320.ts, sim/cj4.ts). */
  family: 'citation' | 'airbus';
  /** Name of the flight-management keyboard unit. */
  cduName: 'CDU' | 'MCDU' | 'MFD';
  fms: {
    /** Page logic and keyboard: the Working Title CDU or the Airbus MCDU (the A380 MFD shares it). */
    kind: 'wt' | 'airbus';
    /** The page shown at power-up. */
    startPage: string;
    /** A DIRECT TO engages NAV by itself (otherwise the pilot presses NAV). */
    directEngagesNav: boolean;
  };
  /** Throttle detent names, index = state value. */
  detents: string[];
  /** Index of the idle detent (the A320 has REV below it). Levers start there; in flight they stop there. */
  idleDetent: number;
  /** Flap lever positions (state values) and their labels. */
  flapSteps: number[];
  flapLabel: (v: number) => string;
  fuelUnit: 'LB' | 'KG';
  /** The FCU speed can be managed by the FMS (and is at power-up). */
  managedSpeed: boolean;
  /** Autothrust holds the selected speed while active. */
  autothrust: boolean;
  /** Altitude selector at power-up (ft). */
  altSelInit: number;
  /** Engine values when a lesson starts with an engine already running (and N2 is below `minN2`). */
  engineIdle: { n1: number; n2: number; itt: number; minN2: number };
  /** Speeds (kt) of the airborne scenario presets. */
  presetSpeeds: { climb: number; cruise: number; final: number };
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
  /** Map display knobs (range / format): they work in any step and get their own buttons. */
  mapControls: string[];
  /** The yoke / sidestick can be hidden. */
  hideableYokes: boolean;
  /** Number of engines. The A380's four thrust levers move in pairs (levers 1+2 and 3+4). */
  engines: 2 | 4;
  audio: {
    /** Fan rotation (Hz) at 100 % N1, and the fan tone's loudness. */
    fanHz: number;
    fanGain: number;
    /** Compressor whine rise (Hz) from 0 to 100 % N2. */
    whineHz: number;
    /** APU loudness. */
    apuGain: number;
    /** Radio-altitude callouts (ft). */
    raCalls: number[];
    /** Airbus alert sounds (cavalry charge, single chime, C-chord) and the RETARD callout. */
    airbusAlerts: boolean;
    /** Stereo position of the parking brake handle. */
    parkingBrakePan: number;
  };
  /** Largest texture sizes on phones (colour / data maps): decoded memory. */
  phoneTextures: { color: number; data: number };
}
