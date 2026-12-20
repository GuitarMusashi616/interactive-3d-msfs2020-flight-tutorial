import type { AircraftId } from './ids';
import type { LessonVars } from '../fms/lessons';
import type { AircraftModel } from '../sim/model';
import type { FmsFrontEnd } from '../fms/types';
import type { PerfTables } from '../fms/perf';
import type { RouteInfo } from '../sim/route';
import type { DisplaySet } from '../displays/types';
import type { CockpitConfig } from '../scene/cockpitConfig';
import type { ExteriorConfig } from '../scene/exteriorConfig';
import type { AirbusSpec } from './airbus/spec';

/**
 * Static facts about one aircraft, and the traits that shared code reads instead of checking aircraft
 * ids (`npm run check-controls` fails if an id check appears in shared code).
 */
export interface AircraftProfile {
  id: AircraftId;
  title: string;
  short: string;
  subtitle: string;
  /**
   * The flight ID (flight number / call sign) used when the menu leaves it empty: an airline-style flight
   * number for the airliners, a registration for the business and general-aviation types. Made-up examples.
   */
  flightId: string;
  /** Folder under /assets-local/. */
  assets: string;
  /** Systems family: which panels and display styles it uses (its system modules are in its sim.ts). */
  family: 'citation' | 'airbus' | 'turboprop' | 'piston';
  /** Name of the flight-management keyboard unit. */
  fieldEntry?: boolean;
  cduName: 'CDU' | 'MCDU' | 'MFD' | 'GTC';
  fms: {
    /**
     * Page logic and keyboard: the Working Title CDU, the Airbus MCDU (the A380 MFD shares it) or the
     * Garmin G3X Touch flight plan pages (King Air MFD) or the Garmin touch controller (GTC, TBM 930); the
     * front end itself is the definition's `fms`.
     */
    kind: 'wt' | 'airbus' | 'g3x' | 'gtc' | 'g1000';
    /** The page shown at power-up. */
    startPage: string;
    /** A DIRECT TO engages NAV by itself (otherwise the pilot presses NAV). */
    directEngagesNav: boolean;
    /** Why the unit is dark when unpowered ("AVIONICS off"). */
    unpowered: string;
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
  /** Average climb gradient to the cruise level (ft per NM) the trip planning allows for (default 300, an airliner). */
  climbFtPerNm?: number;
  rangeNm: number;
  /** Arrow-key walking limits inside the cockpit (glTF metres; +X = left, +Z = forward). */
  walk: { min: [number, number, number]; max: [number, number, number] };
  /**
   * The passenger cabin (optional model part `cabin.gltf`, made by setup-assets for aircraft whose interior
   * model has one), shown behind the cockpit door when the menu's cabin option is on.
   */
  cabin?: {
    /** Walking limits in the cabin (glTF metres), joined to `walk` while the cockpit door is open. */
    walk: { min: [number, number, number]; max: [number, number, number] };
    /** Aft of this (z) the camera is in the cabin. */
    doorZ: number;
    /** Mesh name patterns (regular expressions) of the cabin lights and the passenger signs. */
    lights?: string;
    seatbelt?: string;
    noSmoking?: string;
    exit?: string;
  };
  /** Approximate wingspan (m): ground shadow size. */
  span: number;
  /** No pop-out CDU button on the desktop panel (the A380: its MFD is worked on the screen and the KCCU). */
  noCduPopout?: boolean;
  /** Controls whose union is the pilot's CDU/MCDU unit (framing for CDU steps). */
  cduFrame: string[];
  /** Paired CDU bindings list the captain first. Frame and highlight that unit alone. */
  guideFirstCduNode?: boolean;
  /**
   * The CDU is a screen on the main panel (the King Air's MFD), not a unit on the pedestal: CDU steps
   * frame it from the pilot's eye instead of from above the pedestal.
   */
  cduOnPanel?: boolean;
  /** The yoke / sidestick can be hidden. */
  hideableYokes: boolean;
  /** Controls on the pilot's yoke besides the trim switch: a step that uses one shows a hidden yoke. */
  yokeControls?: string[];
  /** Number of engines. */
  engines: 1 | 2 | 4;
  /**
   * The thrust lever (index into `s.levers`) of each engine. The A380's four thrust levers move in
   * pairs, so it has two levers: [0, 0, 1, 1].
   */
  engineLever: number[];
  audio: {
    /** Fan rotation (Hz) at 100 % N1, and the fan tone's loudness. */
    fanHz: number;
    fanGain: number;
    /** Fixed-pitch blade tone follows engine speed (N2 stores normalized RPM). */
    propellerTone?: boolean;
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
}

/**
 * Everything code-side about one aircraft: its own chunk (src/aircraft/<id>/index.ts), loaded with
 * loadAircraft() before the aircraft is used. The profile above stays in the main bundle.
 */
export interface AircraftDefinition {
  /** Systems, controls, speeds and flight-model settings for the simulation. */
  model: AircraftModel;
  /** The FMS front end: page logic, state section and keyboard of its CDU / MCDU / MFD. */
  fms: FmsFrontEnd;
  /** Speed and fuel tables the FMS core's performance formulas read (src/fms/perf.ts). */
  perf: PerfTables;
  displays: DisplaySet;
  cockpit: CockpitConfig;
  exterior: ExteriorConfig;
  /** Template variables only this aircraft's lessons use (added to the route's). */
  lessonVars?(r: RouteInfo): LessonVars;
  /** Airbus family settings (weights, speeds, climb) read by the family code. */
  airbus?: AirbusSpec;
}
