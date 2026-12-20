/**
 * The simulated FMS in two layers: the shared core (flight plan, legs, direct-to, performance: see
 * plan.ts and perf.ts) and one front end per cockpit (the pages and keyboard of its CDU / MCDU / MFD,
 * under src/aircraft/). The state is the core's fields plus one section for the front end
 * (`fms.wt` for the Working Title CDU, `fms.mcdu` for the Airbus MCDU, `fms.g3x` for the King Air's G3X); an aircraft has only its own.
 */
import type { AircraftId } from '../aircraft/ids';
import type { WtFms } from '../aircraft/cj4/cdu';
import type { McduFms } from '../aircraft/airbus/mcdu';
import type { G3xFms } from '../aircraft/kingair/g3x';
import type { GtcFms } from '../aircraft/tbm930/gtc';

import type { G1000State } from '../aircraft/c172/g1000';

export interface AltConstraint {
  ft: number;
  kind: 'A' | 'B' | '@';
  /** Top of a window ("between") constraint; `ft` is its bottom. */
  max?: number;
}

export interface RouteEntry {
  via: string; // 'DIRECT' or an airway ident
  to: string; // '' while an airway is waiting for its exit fix
  /** Position of `to`, when it was chosen among fixes of the same name. */
  lat?: number;
  lon?: number;
}

export interface Plan {
  origin: string | null;
  dest: string | null;
  depRwy: string | null;
  sid: string | null;
  /** En-route transition of the SID. */
  sidTrans: string | null;
  star: string | null;
  /** En-route transition of the STAR. */
  starTrans: string | null;
  approach: string | null;
  appTrans: string | null;
  route: RouteEntry[];
  /** User-entered LEGS constraints, by waypoint ident. */
  constraints: Record<string, AltConstraint>;
}

export interface Leg {
  ident: string;
  lat: number;
  lon: number;
  alt?: AltConstraint;
  spd?: number;
  src: 'rwy' | 'sid' | 'rte' | 'star' | 'app' | 'dest';
  via: string;
  /** "(640)"-style point of a heading / course leg. */
  pseudo?: boolean;
  /** A discontinuity comes before this leg. */
  disco?: boolean;
}

/** The front ends' sections of the FMS state, by key (an aircraft has only its front end's). */
export interface FmsSections {
  wt?: WtFms;
  mcdu?: McduFms;
  g3x?: G3xFms;
  gtc?: GtcFms;
  g1000?: G1000State;
}

export interface FmsState extends FmsSections {
  /** The front end's page (its own page ids) and page number, scratchpad and message line. */
  page: string;
  pageNum: number;
  scratch: string;
  msg: string | null;
  act: Plan;
  mod: Plan | null;
  /** Direct-to waiting for EXEC / INSERT: index into the active legs (-1: `pendingDirectFix`, not in the plan). */
  pendingDirect: number | null;
  /** A pending DIRECT TO a fix that is not in the plan: it goes in front of the active waypoint when it starts. */
  pendingDirectFix?: { ident: string; lat: number; lon: number } | null;
  /** Index of the active ("TO") leg in the active legs. */
  activeLeg: number;
  /** DIRECT TO: where it was started, until its waypoint is passed. */
  direct: { lat: number; lon: number; ident: string } | null;
  /** Cruise altitude (ft). */
  crzAlt: number | null;
  nav1: string;
  com1: string;
  /** Several fixes have the typed name: the SELECT WPT page, and the entry to finish with the choice. */
  select: WptSelect | null;
}

/** An entry waiting for the pilot to pick one of several fixes of the same name. */
export interface WptSelect {
  /** Highlighted row when using a rotary cursor. */
  cursor?: number;
  ident: string;
  cands: { lat: number; lon: number; kind: string; region?: string; freq?: number; distNm: number }[];
  /** Where the entry was made: page, page number, scratchpad and the key that made it. */
  page: string;
  pageNum: number;
  scratch: string;
  key: string;
  /** The chosen fix, while the entry is replayed. */
  chosen?: { lat: number; lon: number };
}

/** What the FMS needs to know about the aircraft. */
export interface FmsContext {
  irsNav?: boolean;
  lat: number;
  lon: number;
  fuelLb: number;
  onGround: boolean;
  gsKt: number;
  powered: boolean;
  aircraft: AircraftId;
  alt?: number;
  ias?: number;
}

// ───────────────────────────── keys ─────────────────────────────

/** Every key of every front end (the controls `cdu.<key>` of the cockpits). */
export const CDU_KEYS = [
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split(''),
  'L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6',
  'IDX', 'FPLN', 'LEGS', 'DEPARR', 'PERF', 'DIR', 'TUN', 'PREV', 'NEXT', 'EXEC', 'MSG',
  'CLR', 'DIV', 'DOT', 'SP', 'PLUSMINUS', 'MFDADV', 'MFDDATA', 'DSPLMENU', 'BRTDIM',
  // Airbus MCDU
  'MFD_IRS', 'MFD_TAB0', 'MFD_TAB1', 'MFD_TAB2', 'MFD_TAB3',
  'MFD_ACTIVE', 'MFD_POSITION', 'MFD_SEC', 'MFD_DATA', 'MFD_FUEL', 'MFD_DEP', 'PERFTO', 'PERFCLB', 'PERFCRZ', 'PERFDES', 'PERFAPPR',
  'INIT', 'PROG', 'DATA', 'RADNAV', 'FUELPRED', 'SECFPLN', 'ATCCOMM', 'MENU', 'AIRPORT', 'UP', 'DOWN', 'OVFY',
  // Garmin G3X Touch (King Air)
  'PROC',
  // Garmin touch controller (GTC): on-screen ENTER / BACK / HOME, and the PFD mode key
  'ENT', 'BACK', 'HOME', 'PFDHOME',
  'CURSOR', 'INNER_UP', 'INNER_DOWN', 'OUTER_UP', 'OUTER_DOWN',
] as const;
export type CduKey = (typeof CDU_KEYS)[number];

// ───────────────────────────── screen ─────────────────────────────

export type Color = 'w' | 'g' | 'c' | 'm' | 'y' | 'a' | 'd';
export interface Seg {
  t: string;
  c?: Color;
  s?: boolean; // small font
}
export interface CduLine {
  left?: Seg[];
  center?: Seg[];
  right?: Seg[];
}
export interface CduScreen {
  title: CduLine;
  rows: { label: CduLine; data: CduLine }[]; // 6 rows
  scratch: Seg[];
  exec: boolean;
}

// ───────────────────────────── front end ─────────────────────────────

/** One cockpit's FMS front end: its state section, page logic and keyboard. */
export interface FmsFrontEnd<K extends keyof FmsSections = keyof FmsSections> {
  /** Its section of the FMS state (`fms[key]`). */
  key: K;
  init(): NonNullable<FmsSections[K]>;
  press(f: FmsState, key: CduKey, ctx: FmsContext): FmsState;
  render(f: FmsState, ctx: FmsContext): CduScreen;
  /** Physical keyboard → key (when the unit is focused). */
  keyboard(e: KeyboardEvent): CduKey | null;
  /** The pop-out's function key rows and number / symbol row ([key, label]), and its keyboard help line. */
  pad: { fn: [CduKey, string][][]; num: [CduKey, string][]; help: string };
  /** The scratchpad line has a box of its own (WT CDU). */
  scratchBox: boolean;
  /** Use a rotary cursor and ENT on the shared duplicate-identifier page. */
  rotaryCursor?: boolean;
  phosphor?: { background: string; foreground: string };
}
