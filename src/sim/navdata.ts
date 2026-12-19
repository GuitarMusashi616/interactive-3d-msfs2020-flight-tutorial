/**
 * The real navigation database, made from the MSFS 2020 navigation data by `npm run setup-navdata`
 * (scripts/setup-navdata.mjs) and served from public/navdata/:
 *
 * - fixes.bin: every airport, VOR, NDB and en-route waypoint in the world, sorted by ident. It is
 *   binary-searched where it lies (no parsing), so a lookup costs a few microseconds.
 * - airways.bin: the airways, as chains of fix indices.
 * - airports.json: the menu airports: real runways and ILS, terminal-area fixes, SIDs, STARs and
 *   approaches (simplified to points: see the script).
 *
 * loadNavData() must have finished before the FMS or the route builder use it (loadAircraft() waits for
 * it). Without the files (not built, or offline) navDataLoaded() stays false and the trainer falls back
 * to its generated example routes (src/sim/navdb.ts).
 *
 * For a trainer only: the data is frozen at the sim's AIRAC cycle. Never use it for real navigation.
 */

export type FixKind = 'airport' | 'vor' | 'ndb' | 'wpt' | 'rwy';

export interface NavFix {
  ident: string;
  lat: number;
  lon: number;
  kind: FixKind;
  /** ICAO region (two letters), when known. */
  region?: string;
  /** VOR (MHz) / NDB (kHz) frequency. */
  freq?: number;
  /** Index in fixes.bin (global fixes only). */
  index?: number;
}

export interface NavAlt {
  ft: number;
  kind: 'A' | 'B' | '@';
  /** Upper limit of a window ("between") constraint; `ft` is the lower one. */
  max?: number;
}

/** A procedure leg, simplified to a point. */
export interface NavLeg {
  ident: string;
  lat: number;
  lon: number;
  alt?: NavAlt;
  spd?: number;
  /** "(640)"-style point standing for a heading or course leg to an altitude / distance. */
  pseudo?: boolean;
  /** A discontinuity comes before this leg (after radar vectors). */
  disco?: boolean;
}

export interface NavTransition {
  name: string;
  legs: NavLeg[];
  /** Ends in radar vectors. */
  vectors?: boolean;
}

export interface NavSidStar {
  name: string;
  runways: string[];
  /** Runway transitions: runway → legs. */
  rwy: Record<string, NavLeg[]>;
  common: NavLeg[];
  trans: NavTransition[];
  vectors?: boolean;
}

export interface NavApproach {
  name: string;
  type: string;
  runway: string;
  trans: NavTransition[];
  legs: NavLeg[];
}

export interface NavRunway {
  id: string;
  hdg: number;
  lat: number;
  lon: number;
  lengthFt: number;
  elevFt: number;
  ils?: { ident: string; freq: string; course: number };
}

export interface NavAirport {
  lat: number;
  lon: number;
  elevFt: number;
  magvar: number;
  runways: NavRunway[];
  /** Terminal-area fixes: [ident, lat, lon]. */
  fixes: [string, number, number][];
  sids: NavSidStar[];
  stars: NavSidStar[];
  approaches: NavApproach[];
}

// ───────────────────────────── loading ─────────────────────────────

let fixView: DataView | null = null;
let fixCount = 0;
let airwayView: DataView | null = null;
/** Airway name → byte offsets of its chains in airways.bin. */
const chainsByName = new Map<string, number[]>();
export const NAV_AIRPORTS: Record<string, NavAirport> = {};
export let navSource = '';
let loading: Promise<boolean> | null = null;

async function readFile(name: string): Promise<ArrayBuffer> {
  if (import.meta.env.SSR) {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const b = await fs.readFile(path.resolve(process.cwd(), 'public/navdata', name));
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  }
  const res = await fetch(`${import.meta.env.BASE_URL}navdata/${name}`);
  if (!res.ok) throw new Error(`navdata/${name}: ${res.status}`);
  return res.arrayBuffer();
}

const ascii = (v: DataView, o: number, n: number) => {
  let s = '';
  for (let i = 0; i < n; i++) {
    const c = v.getUint8(o + i);
    if (!c) break;
    s += String.fromCharCode(c);
  }
  return s;
};

/** Loads the navigation database once; resolves to whether it is available. */
export function loadNavData(): Promise<boolean> {
  loading ??= (async () => {
    try {
      const [fixes, airways, airports] = await Promise.all([readFile('fixes.bin'), readFile('airways.bin'), readFile('airports.json')]);
      const fv = new DataView(fixes);
      const av = new DataView(airways);
      if (ascii(fv, 0, 4) !== 'NAVF' || ascii(av, 0, 4) !== 'NAVA') throw new Error('navdata: unknown format');
      fixView = fv;
      fixCount = fv.getUint32(8, true);
      airwayView = av;
      const n = av.getUint32(8, true);
      for (let i = 0, p = 12; i < n; i++) {
        const name = ascii(av, p, 8);
        const list = chainsByName.get(name) ?? [];
        list.push(p);
        chainsByName.set(name, list);
        p += 12 + av.getUint16(p + 10, true) * 4;
      }
      const json = JSON.parse(new TextDecoder().decode(airports)) as { source: string; airports: Record<string, NavAirport> };
      Object.assign(NAV_AIRPORTS, json.airports);
      navSource = json.source;
      return true;
    } catch (e) {
      if (!import.meta.env.SSR) console.warn('Navigation database not available, using generated example routes.', e);
      return false;
    }
  })();
  return loading;
}

export const navDataLoaded = () => fixView !== null;

// ───────────────────────────── fixes ─────────────────────────────

const REC = 20;
const KINDS: FixKind[] = ['wpt', 'airport', 'vor', 'ndb', 'wpt'];

function identAt(i: number): string {
  return ascii(fixView!, 12 + i * REC, 5);
}

export function fixAt(i: number): NavFix {
  const v = fixView!;
  const o = 12 + i * REC;
  const kind = KINDS[v.getUint8(o + 7)] ?? 'wpt';
  const freq = v.getUint32(o + 16, true) / 100;
  return {
    ident: ascii(v, o, 5),
    region: ascii(v, o + 5, 2) || undefined,
    kind,
    lat: v.getInt32(o + 8, true) / 1e7,
    lon: v.getInt32(o + 12, true) / 1e7,
    ...(freq ? { freq: kind === 'vor' ? freq / 1000 : freq } : {}),
    index: i,
  };
}

/** Every global fix with this ident (airports, VORs, NDBs, waypoints): binary search. */
export function lookupGlobal(ident: string): NavFix[] {
  if (!fixView || !ident || ident.length > 5) return [];
  let lo = 0;
  let hi = fixCount;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (identAt(mid) < ident) lo = mid + 1;
    else hi = mid;
  }
  const out: NavFix[] = [];
  for (let i = lo; i < fixCount && identAt(i) === ident; i++) out.push(fixAt(i));
  return out;
}

export const globalFixCount = () => fixCount;

// ───────────────────────────── airways ─────────────────────────────

export interface AirwayChain {
  name: string;
  /** 1 low, 2 high, 3 both. */
  level: number;
  fixes: number[];
}

function chainAt(p: number): AirwayChain {
  const v = airwayView!;
  const n = v.getUint16(p + 10, true);
  const fixes: number[] = [];
  for (let i = 0; i < n; i++) fixes.push(v.getUint32(p + 12 + i * 4, true));
  return { name: ascii(v, p, 8), level: v.getUint8(p + 8), fixes };
}

export const airwayExists = (name: string) => chainsByName.has(name);

/** The chains of an airway (a name can be several separate chains around the world). */
export function airwayChains(name: string): AirwayChain[] {
  return (chainsByName.get(name) ?? []).map(chainAt);
}

/** Every airway chain (for the route finder's graph). */
export function* allAirwayChains(): Generator<AirwayChain> {
  for (const list of chainsByName.values()) for (const p of list) yield chainAt(p);
}
