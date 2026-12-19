/**
 * Flight setup and preferences chosen in the menu: aircraft, route (origin / destination / runways /
 * cruise level) and sound. Persisted in localStorage (per browser), so a reload keeps your setup.
 */
import { create } from 'zustand';

export type AircraftId = 'cj4' | 'a320' | 'a380';

/** The Airbus aircraft share their systems, FCU, MCDU / MFD logic and displays (see sim/a320.ts). */
export const isAirbus = (id: AircraftId) => id === 'a320' || id === 'a380';

export interface FlightSettings {
  aircraft: AircraftId;
  origin: string;
  dest: string;
  /** Departure / arrival runway ids ("04L"); empty = the trainer picks the best aligned one. */
  depRwy: string;
  arrRwy: string;
  /** Cruise altitude in feet (e.g. 24000 = FL240). */
  cruiseAlt: number;
}

export interface SoundSettings {
  enabled: boolean;
  /** 0..1 */
  master: number;
  engines: number;
  cockpit: number;
  alerts: number;
  /** Synthetic voice callouts (radio altitude, "minimums", "retard"). */
  callouts: boolean;
  /** Trainer feedback sounds (correct / wrong / complete). */
  ui: number;
}

/**
 * What the trainer does for you when you jump to another step or lesson (pick it in the list, Skip,
 * next lesson): set the cockpit up as that step expects, and / or move the aircraft to where it begins.
 */
export interface LessonHelp {
  /** Switches, levers, engines, autopilot and FMS as the step expects. */
  configure: boolean;
  /** Position, altitude and speed (and the flight controls are centred). */
  teleport: boolean;
}
export type HelpMode = 'learn' | 'practice';

export interface Config {
  flight: FlightSettings;
  sound: SoundSettings;
  help: Record<HelpMode, LessonHelp>;
  /** Bumped whenever a new flight setup is applied: the trainer reloads its data and sim. */
  rev: number;
  menuOpen: boolean;
  /** The visitor has not entered a cockpit this session. */
  firstRun: boolean;
  applyFlight: (f: FlightSettings) => void;
  setSound: (p: Partial<SoundSettings>) => void;
  setHelp: (mode: HelpMode, p: Partial<LessonHelp>) => void;
  setMenuOpen: (v: boolean) => void;
}

export const DEFAULT_FLIGHT: FlightSettings = {
  aircraft: 'cj4',
  origin: 'KJFK',
  dest: 'KBOS',
  depRwy: '04L',
  arrRwy: '04R',
  cruiseAlt: 24000,
};

export const DEFAULT_SOUND: SoundSettings = {
  enabled: true,
  master: 0.7,
  engines: 0.8,
  cockpit: 0.8,
  alerts: 0.8,
  callouts: true,
  ui: 0.5,
};

/** Learn mode does everything for you; practice mode leaves the aircraft exactly as you flew it. */
export const DEFAULT_HELP: Record<HelpMode, LessonHelp> = {
  learn: { configure: true, teleport: true },
  practice: { configure: false, teleport: false },
};

const KEY = 'cockpit-trainer-config-v1';

type Saved = Pick<Config, 'flight' | 'sound' | 'help'>;

function load(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {
      flight?: Partial<FlightSettings>;
      sound?: Partial<SoundSettings>;
      help?: Partial<Record<HelpMode, Partial<LessonHelp>>>;
    } | null;
    if (raw)
      return {
        flight: { ...DEFAULT_FLIGHT, ...raw.flight },
        sound: { ...DEFAULT_SOUND, ...raw.sound },
        help: {
          learn: { ...DEFAULT_HELP.learn, ...raw.help?.learn },
          practice: { ...DEFAULT_HELP.practice, ...raw.help?.practice },
        },
      };
  } catch {
    /* storage blocked or corrupt: defaults */
  }
  return { flight: { ...DEFAULT_FLIGHT }, sound: { ...DEFAULT_SOUND }, help: structuredClone(DEFAULT_HELP) };
}

function save(c: Saved) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ flight: c.flight, sound: c.sound, help: c.help }));
  } catch {
    /* ignore */
  }
}

const initial = load();

export const useConfig = create<Config>((set, get) => ({
  flight: initial.flight,
  sound: initial.sound,
  help: initial.help,
  rev: 0,
  menuOpen: true,
  firstRun: true,
  applyFlight: (flight) => {
    set((s) => ({ flight: { ...flight }, rev: s.rev + 1, menuOpen: false, firstRun: false }));
    save(get());
  },
  setSound: (p) => {
    set((s) => ({ sound: { ...s.sound, ...p } }));
    save(get());
  },
  setHelp: (mode, p) => {
    set((s) => ({ help: { ...s.help, [mode]: { ...s.help[mode], ...p } } }));
    save(get());
  },
  setMenuOpen: (menuOpen) => {
    set({ menuOpen });
    if (!menuOpen) save(get());
  },
}));

export const getFlight = () => useConfig.getState().flight;
export const currentAircraft = (): AircraftId => useConfig.getState().flight.aircraft;
