/**
 * Aircraft systems are built from modules. A module declares its own section of the state
 * (`s.sys.<key>`), the initial values, a tick, the cockpit controls it handles and a few optional hooks.
 * An aircraft lists the modules it has, each with its settings (`autobrake({ … })`), in tick order:
 * see buildSystems() and the aircraft's sim.ts.
 */
import type { RouteInfo } from '../sim/route';
import type { ControlAction, S } from '../sim/state';
import type { PresetId } from '../sim/model';

/** CJ4 style: one BATTERY switch (OFF / ON / EMER) and the AVIONICS master. */
export interface PowerState {
  battery: 'OFF' | 'ON' | 'EMER';
  avionics: boolean;
}

/** Airliner style: batteries and external power (the generators follow the engines and the APU). */
export interface ElecState {
  /** One per battery pushbutton (A320: BAT 1, BAT 2; A380: also BAT ESS and APU BAT). */
  bat: boolean[];
  /** Ground power is connected at the gate (EXT PWR AVAIL). */
  extAvail: boolean;
  extOn: boolean;
}

export interface ApuState {
  master: boolean;
  starting: boolean;
  /** Speed, %. */
  n: number;
  avail: boolean;
  bleed: boolean;
}

export interface AdirsState {
  /** Mode selectors: 0 OFF, 1 NAV, 2 ATT. */
  modes: number[];
  /** IR alignment progress 0..1 (1 = aligned). */
  align: number;
}

export interface EngStartState {
  /** ENG MODE selector: 0 CRANK, 1 NORM, 2 IGN/START. */
  mode: number;
  /** Position of a selector with more positions (settings `selector`, the A310's), whose mode is `mode`. */
  knob?: number;
  /** Start valves, one per engine, where the engines have START pushbuttons (manual start). */
  valve?: boolean[];
}

/** A thrust rating panel (A310): the thrust limit mode and the flexible takeoff temperature. */
export interface TrpState {
  mode: 'TO' | 'FLX' | 'MCT' | 'CL' | 'CR';
  /** Flexible takeoff temperature (°C); 0 = none set. */
  flex: number;
}

export interface AirState {
  packs: boolean[];
}

export interface SpoilerState {
  /** Ground spoilers armed (speed brake lever pulled up). */
  arm: boolean;
  /** Ground spoilers deployed (after touchdown with them armed). */
  up: boolean;
}

export interface AutobrakeState {
  /** Index into the module's `names` (0 = off / disarmed). */
  setting: number;
  /** RTO (rejected takeoff) armed, where the aircraft has the button. */
  rto: boolean;
}

/** Exterior lights on multi-position selectors; the module turns them into `s.lights`. */
export interface ExtLightsState {
  /** STROBE 0 OFF, 1 AUTO, 2 ON. */
  strobe: number;
  /** NOSE light 0 OFF, 1 TAXI, 2 T.O. */
  nose: number;
  /** LAND lights 0 RETRACT, 1 OFF, 2 ON. */
  land: number;
}

export type SdPage = 'DC' | 'COND' | 'PRESS' | 'ENG' | 'APU' | 'WHEEL' | 'DOOR' | 'ELEC' | 'FUEL' | 'BLEED' | 'STS' | 'CRZ' | 'FCTL' | 'HYD';

/** Airbus ECAM: lower display page and the warnings. */
export interface EcamState {
  /** Lower ECAM (system display) page. */
  page: SdPage;
  /** Page forced by a pilot press (else automatic). */
  manual: boolean;
  masterCaution: boolean;
  /** "RETARD" callout was given on this landing. */
  retarded: boolean;
}

/** The moving map (CJ4 MFD, Airbus ND). */
export interface MapState {
  /** Range in NM; 0 = automatic (where the module allows it). */
  range: number;
  /** Index into the module's `formats`. */
  format: number;
  /** Overlays (CJ4 MFD only). */
  airports?: boolean;
  data?: boolean;
}

/** Turboprop engines (src/systems/turboprop.ts), one entry per engine. */
export interface TurbopropState {
  /** Condition levers: 0 CUT OFF, 1 LOW IDLE, 2 HIGH IDLE. */
  cond: number[];
  /** Propeller levers: governor RPM selected; 0 = FEATHER. */
  prop: number[];
  /** IGNITION AND ENGINE START switches: 0 OFF, 1 ON, 2 STARTER ONLY. */
  starter: number[];
  autoIgn: boolean[];
  gen: boolean[];
  /** AUTOFEATHER switch at ARM (up). */
  autofeather: boolean;
  /** AUTOFEATHER switch held at TEST (down); neither = OFF (centre). */
  autofeatherTest: boolean;
  /** Propeller RPM and torque (%), as the gauges show them. */
  rpm: number[];
  torque: number[];
}

/** Single-engine turboprop electrics (TBM 930): crash lever, SOURCE and GENERATOR selectors. */
export interface SourceElecState {
  /** Crash lever (generator / source cut-off) up = normal. */
  crashBar: boolean;
  /** SOURCE selector: 0 OFF, 1 BATT, 2 GPU. */
  source: number;
  /** GENERATOR selector: 0 OFF, 1 MAIN, 2 ST-BY. */
  gen: number;
  /** A ground power unit is connected (at the stand, until the aircraft moves). */
  gpuAvail: boolean;
}

/** Single-engine PT6A engine controls (TBM 930, its own module `pt6` in tbm930/sim.ts): starter, ignition, fuel pumps and selector, propeller. */
export interface Pt6State {
  /** STARTER switch on (it drops out by itself once the engine is running). */
  starter: boolean;
  /** Sim time until which the STARTER switch is held in ABORT (it springs back to OFF). */
  abortUntil?: number;
  /** IGNITION selector: 0 OFF, 1 AUTO, 2 ON (in the cockpit, bottom to top: OFF, ON, AUTO). */
  ignition: number;
  /** AUX BP (auxiliary fuel boost pump) selector: 0 OFF, 1 AUTO, 2 ON (in the cockpit, bottom to top: OFF, ON, AUTO). */
  auxBp: number;
  /** FUEL SEL: automatic tank switching (else MAN). */
  fuelAuto: boolean;
  /** Inertial separator (ice protection of the engine air intake) on. */
  inertSep: boolean;
  /** AP / TRIMS master switch on. */
  apTrims: boolean;
  /** BLEED selector: 0 OFF, 1 AUTO, 2 MAX DIFF. */
  bleed: number;
  /** Propeller speed (rpm). */
  np: number;
  /** Fuel flow (US gal/h). */
  ff: number;
}

/** Cabin signs, interior lights, cockpit door and PA (cabin.ts). Selectors are 0..2, dimmers 0..1. */
export interface CabinState {
  crewOxygen?: boolean;
  /** NO SMOKING: 0 OFF, 1 AUTO, 2 ON. */
  noSmoking: number;
  /** EMER EXIT LT: 0 OFF, 1 ARM, 2 ON. */
  emerExit: number;
  /** DOME: 0 OFF, 1 DIM, 2 BRT. */
  dome: number;
  /** ANN LT: 0 DIM, 1 BRT, 2 TEST (every lamp on). */
  ann: number;
  /** Panel integral (back) lighting and flood lights. */
  integ: number;
  flood: number;
  /** Cabin lights: 0 OFF, 1 DIM, 2 BRT. */
  cabin: number;
  /** Display brightness by screen id (missing = full). */
  brt: Record<string, number>;
  /** The cockpit door is open. */
  door: boolean;
  /** Bumped by each press of the PA / crew briefing button (the sound driver plays or stops it). */
  pa: number;
}

/** One section per system module; an aircraft has only the sections of its modules. */
export interface SysState {
  power?: PowerState;
  elec?: ElecState;
  apu?: ApuState;
  adirs?: AdirsState;
  engStart?: EngStartState;
  air?: AirState;
  spoilers?: SpoilerState;
  autobrake?: AutobrakeState;
  extLights?: ExtLightsState;
  ecam?: EcamState;
  eicas?: { page: 'ENG' | 'ELEC' | 'FUEL' | 'GEAR'; reverse: boolean[] };
  map?: MapState;
  trp?: TrpState;
  srcElec?: SourceElecState;
  turboprop?: TurbopropState;
  /** The TBM 930's own engine module (tbm930/sim.ts). */
  pt6?: Pt6State;
  cabin?: CabinState;
  piston?: import('../aircraft/c172/systems').PistonState;
}
export type SysKey = keyof SysState;

/** A module's settings that other code reads (displays, UI), by module key. */
export interface SysSettings {
  autobrake: import('./autobrake').AutobrakeSettings;
  map: import('./map').MapSettings;
  turboprop: import('./turboprop').TurbopropSettings;
  cabin: import('./cabin').CabinSettings;
  engStart: import('../aircraft/airbus/systems').EngineStartSettings;
}

export interface SystemModule<K extends SysKey = SysKey> {
  /** Name, for messages and the plan; the state section when `key` is set. */
  name: string;
  /** Its section of `s.sys` (modules that only work on shared state have none). */
  key?: K;
  init?(): NonNullable<SysState[K]>;
  settings?: K extends keyof SysSettings ? SysSettings[K] : unknown;
  /** Every simulation step, in the aircraft's module order. */
  tick?(s: S, dt: number): void;
  /** Cockpit controls handled by this module, by control id. */
  actions?: Record<string, ControlAction>;
  /** After a lesson step wrote state paths (`written`): keep the section consistent. */
  patched?(s: S, written: Set<string>): void;
  /** Once on touchdown. */
  touchdown?(s: S): void;
  /** A scenario preset (before the aircraft's own preset code). */
  preset?(s: S, id: PresetId, r: RouteInfo): void;
}

/** The modules of one aircraft, put together. */
export interface Systems {
  modules: SystemModule[];
  init(): SysState;
  tick(s: S, dt: number): void;
  actions: Record<string, ControlAction>;
  patched(s: S, written: Set<string>): void;
  touchdown(s: S): void;
  preset(s: S, id: PresetId, r: RouteInfo): void;
  /** Settings of the module with this key (undefined if the aircraft has none). */
  settings<K extends keyof SysSettings>(key: K): SysSettings[K] | undefined;
}

/**
 * The few real differences that settings don't cover: actions added, replaced or (null) removed,
 * and a tick wrapped around the modules' ticks.
 */
export interface SystemsOverride {
  actions?: Record<string, ControlAction | null>;
  tick?(s: S, dt: number, modules: (s: S, dt: number) => void): void;
}
