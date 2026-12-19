/**
 * The trainer's navigation database: the menu airports, the procedures (SIDs, STARs, approaches) and
 * fix lookup.
 *
 * With the real database (src/sim/navdata.ts, built from the MSFS 2020 navigation data) the airports
 * get their real runways and ILS, and their real SIDs, STARs and approaches; fixes are looked up among
 * every waypoint, VOR, NDB and airport in the world. Where the real data has a gap (an airport without
 * an ILS approach) and when the database is not available at all, the trainer GENERATES fictional
 * example data instead (generated SID, "EX1"-style airway, approach fixes CFxx / FFxx and an ILS with a
 * made-up frequency): see src/sim/route.ts. Only KJFK → KBOS keeps a hand-made example route then.
 *
 * For a trainer only: the real data is frozen at the sim's AIRAC cycle, and the generated data is made
 * up. Never use any of this for real navigation.
 */
import { NAV_AIRPORTS, airwayChains, airwayExists, fixAt, lookupGlobal, navDataLoaded, navSource, type FixKind, type NavAlt, type NavLeg } from './navdata';

export interface Fix {
  ident: string;
  lat: number;
  lon: number;
  kind: FixKind;
  name?: string;
  region?: string;
  freq?: number;
}

export interface Runway {
  id: string; // "04L"
  hdg: number; // course used by the trainer (true; magnetic variation ignored)
  lat: number; // threshold
  lon: number;
  lengthFt: number;
  elevFt: number;
  ils?: { ident: string; freq: string; course: number };
}

export interface Airport extends Fix {
  elevFt: number;
  runways: Runway[];
  city: string;
  /** Group in the airport lists (North America, Europe, Alaska, Japan…). */
  region: string;
  /** Magnetic variation (° east), from the real database. */
  magvar?: number;
}

/** A procedure leg. Real legs carry their position; generated ones are looked up by ident. */
export interface ProcLeg {
  ident: string;
  lat?: number;
  lon?: number;
  /** Altitude constraint in ft: "A" = at or above, "B" = at or below, "@" = at; `max` = window top. */
  alt?: NavAlt;
  spd?: number;
  pseudo?: boolean;
  /** A discontinuity comes before this leg. */
  disco?: boolean;
}

export interface Transition {
  name: string;
  legs: ProcLeg[];
  vectors?: boolean;
}

export interface Sid {
  name: string;
  runways: string[];
  /** Runway transitions (runway → legs), flown before the common legs. */
  rwy?: Record<string, ProcLeg[]>;
  /** Common legs. */
  legs: ProcLeg[];
  /** En-route transitions. */
  transitions: Transition[];
  vectors?: boolean;
  /** Generated example. */
  example?: boolean;
}

export interface Star {
  name: string;
  runways: string[];
  /** En-route transitions, flown before the common legs. */
  transitions: Transition[];
  legs: ProcLeg[];
  /** Runway transitions (runway → legs), flown after the common legs. */
  rwy?: Record<string, ProcLeg[]>;
}

export interface Approach {
  name: string; // "ILS 04R", "RNAV 24R-Y"
  runway: string;
  transitions: Transition[];
  legs: ProcLeg[]; // final segment, ends at the runway
  type?: string;
  example?: boolean;
}

// ───────────────────────────── geometry ─────────────────────────────


const R_NM = 3440.065;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function distanceNm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearingDeg(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const y = Math.sin(toRad(b.lon - a.lon)) * Math.cos(toRad(b.lat));
  const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) - Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lon - a.lon));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Move from a point along a true course for a distance (flat-earth approximation, fine for a trainer). */
export function movePoint(p: { lat: number; lon: number }, courseDeg: number, nm: number): { lat: number; lon: number } {
  const dLat = (nm * Math.cos(toRad(courseDeg))) / 60;
  const dLon = (nm * Math.sin(toRad(courseDeg))) / (60 * Math.cos(toRad(p.lat)));
  return { lat: p.lat + dLat, lon: p.lon + dLon };
}

/** Point a fraction `t` of the way along the great circle from a to b. */
export function interpolate(a: { lat: number; lon: number }, b: { lat: number; lon: number }, t: number): { lat: number; lon: number } {
  const p1 = toRad(a.lat), l1 = toRad(a.lon), p2 = toRad(b.lat), l2 = toRad(b.lon);
  const d = distanceNm(a, b) / R_NM;
  if (d < 1e-9) return { ...a };
  const A = Math.sin((1 - t) * d) / Math.sin(d);
  const B = Math.sin(t * d) / Math.sin(d);
  const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
  const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
  const z = A * Math.sin(p1) + B * Math.sin(p2);
  return { lat: toDeg(Math.atan2(z, Math.hypot(x, y))), lon: toDeg(Math.atan2(y, x)) };
}

/** Local east/north metres of `p` relative to `origin`. */
export function localEN(origin: { lat: number; lon: number }, p: { lat: number; lon: number }): { e: number; n: number } {
  let dLon = p.lon - origin.lon;
  if (dLon > 180) dLon -= 360;
  if (dLon < -180) dLon += 360;
  return {
    e: dLon * 60 * 1852 * Math.cos(toRad(origin.lat)),
    n: (p.lat - origin.lat) * 60 * 1852,
  };
}

export function formatLatLon(lat: number, lon: number): string {
  const f = (v: number, pos: string, neg: string, w: number) => {
    const a = Math.abs(v);
    const d = Math.floor(a);
    const m = (a - d) * 60;
    return `${v >= 0 ? pos : neg}${String(d).padStart(w, '0')}°${m.toFixed(2).padStart(5, '0')}`;
  };
  return `${f(lat, 'N', 'S', 2)} ${f(lon, 'E', 'W', 3)}`;
}

// ───────────────────────────── airports ─────────────────────────────

/** Runway pair spec: [low end, high end], true heading of the low end, length, offset of its centre from the ARP (m east, m north). */
type RwySpec = [string, string, number, number, number?, number?];

function airport(ident: string, name: string, city: string, lat: number, lon: number, elevFt: number, specs: RwySpec[]): Airport {
  const runways: Runway[] = [];
  for (const [lo, hi, hdg, lengthFt, offE = 0, offN = 0] of specs) {
    const c = movePoint(movePoint({ lat, lon }, 90, offE / 1852), 0, offN / 1852);
    const half = (lengthFt * 0.3048) / 1852 / 2;
    const a = movePoint(c, hdg + 180, half);
    const b = movePoint(c, hdg, half);
    runways.push({ id: lo, hdg, lat: a.lat, lon: a.lon, lengthFt, elevFt });
    runways.push({ id: hi, hdg: (hdg + 180) % 360, lat: b.lat, lon: b.lon, lengthFt, elevFt });
  }
  return { ident, name, city, lat, lon, kind: 'airport', elevFt, runways, region: '' };
}

/** Puts airports in a group of the airport lists. */
const region = (name: string, list: Airport[]) => list.map((a) => ({ ...a, region: name }));

export const AIRPORTS: Airport[] = [
  ...region('North America', [
  {
    ident: 'KJFK',
    name: 'NEW YORK KENNEDY',
    city: 'New York',
    region: '',
    lat: 40.6398,
    lon: -73.7789,
    kind: 'airport',
    elevFt: 13,
    runways: [
      { id: '04L', hdg: 44, lat: 40.6222, lon: -73.7856, lengthFt: 12079, elevFt: 12 },
      { id: '22R', hdg: 224, lat: 40.6455, lon: -73.7598, lengthFt: 12079, elevFt: 13 },
      { id: '31L', hdg: 314, lat: 40.6305, lon: -73.7621, lengthFt: 11351, elevFt: 13 },
      { id: '13R', hdg: 134, lat: 40.6481, lon: -73.816, lengthFt: 14511, elevFt: 13 },
    ],
  },
  {
    ident: 'KBOS',
    name: 'BOSTON LOGAN',
    city: 'Boston',
    region: '',
    lat: 42.3656,
    lon: -71.0096,
    kind: 'airport',
    elevFt: 20,
    runways: [
      { id: '04R', hdg: 35, lat: 42.3536, lon: -71.0138, lengthFt: 10005, elevFt: 15 },
      { id: '22L', hdg: 215, lat: 42.377, lon: -70.9943, lengthFt: 10005, elevFt: 19 },
      { id: '33L', hdg: 315, lat: 42.3554, lon: -71.006, lengthFt: 10083, elevFt: 17 },
      { id: '27', hdg: 265, lat: 42.3606, lon: -70.9926, lengthFt: 7001, elevFt: 17 },
    ],
  },
  airport('KLAX', 'LOS ANGELES INTL', 'Los Angeles', 33.9425, -118.4081, 128, [
    ['07R', '25L', 83, 11095, 0, -650],
    ['06L', '24R', 83, 8926, -300, 700],
  ]),
  airport('KSFO', 'SAN FRANCISCO INTL', 'San Francisco', 37.6188, -122.375, 13, [
    ['10L', '28R', 298, 11381, 0, 120],
    ['10R', '28L', 298, 11870, 120, -120],
  ]),
  airport('KORD', "CHICAGO O'HARE", 'Chicago', 41.9786, -87.9048, 672, [
    ['10C', '28C', 90, 10801, 0, -200],
    ['09R', '27L', 90, 7967, -600, 900],
  ]),
  airport('KATL', 'ATLANTA HARTSFIELD', 'Atlanta', 33.6407, -84.4277, 1026, [
    ['08R', '26L', 90, 9000, 0, 1100],
    ['09L', '27R', 90, 9000, 0, -1300],
  ]),
  airport('KDEN', 'DENVER INTL', 'Denver', 39.8561, -104.6737, 5434, [
    ['16R', '34L', 180, 16000, 2400, -1200],
    ['07', '25', 82, 12000, -1800, 1600],
  ]),
  airport('KSEA', 'SEATTLE TACOMA', 'Seattle', 47.4502, -122.3088, 433, [
    ['16L', '34R', 180, 11901, 250, 0],
    ['16C', '34C', 180, 9426, 0, 0],
  ]),
  airport('KMIA', 'MIAMI INTL', 'Miami', 25.7959, -80.287, 8, [
    ['09', '27', 90, 13016, 0, 600],
    ['08R', '26L', 85, 10506, 0, -700],
  ]),
  airport('CYYZ', 'TORONTO PEARSON', 'Toronto', 43.6777, -79.6248, 569, [
    ['05', '23', 47, 11120, 600, -400],
    ['06L', '24R', 47, 9697, -900, 900],
  ]),
  ]),
  ...region('Europe', [
  airport('EGLL', 'LONDON HEATHROW', 'London', 51.47, -0.4543, 83, [
    ['09L', '27R', 90, 12802, 0, 830],
    ['09R', '27L', 90, 12008, 0, -590],
  ]),
  airport('LFPG', 'PARIS CHARLES DE GAULLE', 'Paris', 49.0097, 2.5479, 392, [
    ['08L', '26R', 87, 13829, 0, 1700],
    ['09R', '27L', 87, 13829, 0, -1600],
  ]),
  airport('EHAM', 'AMSTERDAM SCHIPHOL', 'Amsterdam', 52.3105, 4.7683, -11, [
    ['18R', '36L', 183, 12467, -3800, 1500],
    ['06', '24', 58, 11483, 400, -500],
  ]),
  airport('EDDM', 'MUNICH', 'Munich', 48.3533, 11.785, 1487, [
    ['08L', '26R', 82, 13123, 0, 1100],
    ['08R', '26L', 82, 13123, 0, -1100],
  ]),
  airport('EDDH', 'HAMBURG', 'Hamburg', 53.63, 9.988, 53, [
    ['05', '23', 49, 10663],
    ['15', '33', 151, 12028],
  ]),
  airport('EDDF', 'FRANKFURT MAIN', 'Frankfurt', 50.0379, 8.5622, 364, [
    ['07L', '25R', 70, 13123, 0, -500],
    ['07C', '25C', 70, 13123, 0, 300],
  ]),
  airport('LEMD', 'MADRID BARAJAS', 'Madrid', 40.4983, -3.5676, 2000, [
    ['14R', '32L', 142, 11483, -1200, -500],
    ['18R', '36L', 180, 13711, 300, 300],
  ]),
  ]),
  // The runways here are the fallback without the navigation database (two per airport); with it, every
  // airport gets its real runways and ILS (applyNavData). Runway headings are true (local magnetic variation applied: about 7–9° W in Japan and Korea, 10° E
  // in Hawaii).
  ...region('Alaska', [
  airport('PANC', 'ANCHORAGE INTL', 'Anchorage', 61.1741, -149.9982, 152, [
    ['07R', '25L', 90, 12400, -500, -700],
    ['15', '33', 165, 10960, -650, 1150],
  ]),
  airport('PAFA', 'FAIRBANKS INTL', 'Fairbanks', 64.8151, -147.8564, 439, [
    ['02L', '20R', 38, 11800, 0, 0],
    ['02R', '20L', 38, 6501, 700, -500],
  ]),
  airport('PAJN', 'JUNEAU INTL', 'Juneau', 58.355, -134.5763, 25, [['08', '26', 104, 8857]]),
  airport('PAKT', 'KETCHIKAN INTL', 'Ketchikan', 55.3556, -131.7137, 92, [['11', '29', 130, 7497]]),
  airport('PABE', 'BETHEL', 'Bethel', 60.7798, -161.838, 131, [['01L', '19R', 21, 6400]]),
  airport('PADQ', 'KODIAK', 'Kodiak', 57.7497, -152.494, 35, [
    ['08', '26', 92, 7523],
    ['01', '19', 22, 4980, 0, -600],
  ]),
  airport('PAOM', 'NOME', 'Nome', 64.5122, -165.4453, 38, [
    ['10', '28', 112, 6175, 0, -300],
    ['03', '21', 39, 6176, 200, 300],
  ]),
  airport('PABR', 'WILEY POST UTQIAGVIK', 'Utqiagvik', 71.2854, -156.766, 49, [['08', '26', 90, 7100]]),
  ]),
  ...region('Hawaii', [
    airport('PHNL', 'HONOLULU INTL', 'Honolulu', 21.3187, -157.9224, 13, [
      ['08L', '26R', 88, 12312, -600, 450],
      ['08R', '26L', 88, 12000, 700, -900],
    ]),
    airport('PHOG', 'KAHULUI', 'Kahului (Maui)', 20.8986, -156.4305, 54, [
      ['02', '20', 30, 6995, 0, 0],
      ['05', '23', 60, 4990, -350, -250],
    ]),
    airport('PHKO', 'ELLISON ONIZUKA KONA', 'Kona', 19.7388, -156.0456, 47, [['17', '35', 176, 11000]]),
    airport('PHTO', 'HILO INTL', 'Hilo', 19.7214, -155.0485, 38, [
      ['08', '26', 87, 9800, 0, 0],
      ['03', '21', 37, 5600, -500, -350],
    ]),
    airport('PHLI', 'LIHUE', 'Lihue (Kauai)', 21.976, -159.339, 153, [
      ['03', '21', 35, 6500, 0, 0],
      ['17', '35', 170, 6500, 350, -250],
    ]),
  ]),
  ...region('Japan', [
    airport('RJTT', 'TOKYO HANEDA', 'Tokyo', 35.5533, 139.7811, 21, [
      ['16L', '34R', 150, 11024, 700, 0],
      ['05', '23', 43, 8202, 900, -1600],
    ]),
    airport('RJAA', 'TOKYO NARITA', 'Narita', 35.7647, 140.3864, 141, [
      ['16R', '34L', 150, 13123, -500, -300],
      ['16L', '34R', 150, 8202, 1300, 800],
    ]),
    airport('RJBB', 'OSAKA KANSAI', 'Osaka (Kansai)', 34.4273, 135.244, 26, [
      ['06R', '24L', 51, 11483, 700, -600],
      ['06L', '24R', 51, 13123, -800, 700],
    ]),
    airport('RJOO', 'OSAKA ITAMI', 'Osaka (Itami)', 34.7855, 135.4382, 50, [
      ['14R', '32L', 136, 9843, -150, -150],
      ['14L', '32R', 136, 5997, 200, 200],
    ]),
    airport('RJGG', 'NAGOYA CHUBU CENTRAIR', 'Nagoya', 34.8584, 136.8054, 15, [['18', '36', 177, 11483]]),
    airport('RJCC', 'SAPPORO NEW CHITOSE', 'Sapporo', 42.7752, 141.6923, 82, [
      ['01R', '19L', 358, 9843, 200, 0],
      ['01L', '19R', 358, 9843, -100, 0],
    ]),
    airport('RJFF', 'FUKUOKA', 'Fukuoka', 33.5859, 130.4511, 32, [['16', '34', 151, 9186]]),
    airport('ROAH', 'OKINAWA NAHA', 'Naha (Okinawa)', 26.1958, 127.6459, 12, [
      ['18L', '36R', 177, 9843, 400, 0],
      ['18R', '36L', 177, 8858, -900, -300],
    ]),
    // Oki Airport on Dōgo, the largest of the Oki Islands (Okinoshima, Shimane). Flights go to Osaka Itami.
    airport('RJNO', 'OKI', 'Okinoshima (Oki Islands)', 36.1811, 133.325, 311, [['08', '26', 77, 6562]]),
  ]),
  ...region('Korea', [
    airport('RKSI', 'SEOUL INCHEON', 'Seoul (Incheon)', 37.4691, 126.451, 23, [
      ['15L', '33R', 146, 12303, 200, 130],
      ['15R', '33L', 146, 12303, -250, -170],
    ]),
    airport('RKSS', 'SEOUL GIMPO', 'Seoul (Gimpo)', 37.5583, 126.7906, 59, [
      ['14R', '32L', 135, 11811, -200, -200],
      ['14L', '32R', 135, 10499, 150, 150],
    ]),
    airport('RKPK', 'BUSAN GIMHAE', 'Busan', 35.1795, 128.9382, 6, [
      ['18R', '36L', 175, 10499, -150, 0],
      ['18L', '36R', 175, 9000, 50, 0],
    ]),
    airport('RKPC', 'JEJU INTL', 'Jeju', 33.5113, 126.4929, 118, [
      ['07', '25', 61, 10433, 0, 0],
      ['13', '31', 126, 6234, 300, 300],
    ]),
  ]),
  ...region('Thailand', [
    airport('VTBS', 'BANGKOK SUVARNABHUMI', 'Bangkok', 13.69, 100.7501, 5, [
      ['01L', '19R', 15, 12139, -1100, 0],
      ['01R', '19L', 15, 13123, 1100, 0],
    ]),
    airport('VTBD', 'BANGKOK DON MUEANG', 'Bangkok (Don Mueang)', 13.9126, 100.6067, 9, [
      ['03L', '21R', 33, 12139, -200, 0],
      ['03R', '21L', 33, 11483, 200, 0],
    ]),
    airport('VTSP', 'PHUKET INTL', 'Phuket', 8.1132, 98.3169, 82, [['09', '27', 88, 9843]]),
    airport('VTCC', 'CHIANG MAI INTL', 'Chiang Mai', 18.7668, 98.9626, 1036, [['18', '36', 181, 10171]]),
  ]),
  ...region('Vietnam', [
    airport('VVTS', 'HO CHI MINH TAN SON NHAT', 'Ho Chi Minh City', 10.8188, 106.6519, 33, [
      ['07L', '25R', 73, 10000, 0, 200],
      ['07R', '25L', 73, 12467, 0, -200],
    ]),
    airport('VVNB', 'HANOI NOI BAI', 'Hanoi', 21.2212, 105.8072, 39, [
      ['11L', '29R', 112, 12467, 100, 250],
      ['11R', '29L', 112, 10499, -100, -250],
    ]),
    airport('VVDN', 'DA NANG INTL', 'Da Nang', 16.0439, 108.1993, 33, [
      ['17L', '35R', 168, 10000, 100, 0],
      ['17R', '35L', 168, 10000, -100, 0],
    ]),
  ]),
];

/** The airport list groups, in menu order. */
export const AIRPORT_REGIONS = [...new Set(AIRPORTS.map((a) => a.region))];

export function findAirport(ident: string): Airport | undefined {
  return AIRPORTS.find((a) => a.ident === ident);
}


// ───────────────────────────── procedures ─────────────────────────────

/** Departures, arrivals and approaches by airport: the real ones, plus generated examples. */
export const SIDS: Record<string, Sid[]> = {};
export const STARS: Record<string, Star[]> = {};
export const APPROACHES: Record<string, Approach[]> = {};
/** Example airways (generated, only without the real database): name → fix idents. */
export const AIRWAYS: Record<string, string[]> = {};
/** Fixes of the generated example data. */
let generated: Fix[] = [];

const legOf = (l: NavLeg): ProcLeg => l;
const VECTORS: Transition = { name: 'VECTORS', legs: [] };

let applied = false;
/** Puts the real database into the airports and procedure lists (once, after loadNavData()). */
export function applyNavData() {
  if (applied || !navDataLoaded()) return;
  applied = true;
  epoch++;
  for (const ap of AIRPORTS) {
    const n = NAV_AIRPORTS[ap.ident];
    if (!n) continue;
    ap.lat = n.lat;
    ap.lon = n.lon;
    ap.elevFt = n.elevFt;
    ap.magvar = n.magvar;
    ap.runways = n.runways.map((r) => ({ ...r, ...(r.ils ? { ils: { ...r.ils } } : {}) }));
    SIDS[ap.ident] = n.sids.map((s) => ({ name: s.name, runways: s.runways, rwy: s.rwy, legs: s.common.map(legOf), transitions: s.trans, ...(s.vectors ? { vectors: true } : {}) }));
    STARS[ap.ident] = n.stars.map((s) => ({ name: s.name, runways: s.runways, transitions: s.trans, legs: s.common.map(legOf), rwy: s.rwy }));
    APPROACHES[ap.ident] = n.approaches.map((a) => ({ name: a.name, type: a.type, runway: a.runway, transitions: [VECTORS, ...a.trans], legs: a.legs.map(legOf) }));
  }
}

/** Whether an airport has the real database's procedures. */
/** Changes whenever the procedures or generated fixes change (caches of plan legs key on it). */
let epoch = 0;
export const navEpoch = () => epoch;
export const bumpNavEpoch = () => void epoch++;

/** The nav database's name for the STATUS pages. */
export const navSourceText = () => (applied && navSource ? 'MSFS 2020 NAVDATA' : 'TRAINER EXAMPLE');
/** The corner label of the map displays. */
export const navDataLabel = () => (applied && navSource ? 'MSFS 2020 NAV DATA' : 'EXAMPLE NAV DATA');

export const hasRealData = (ident: string) => applied && !!NAV_AIRPORTS[ident];

/** Removes the generated examples of the last route (procedures, airways, fixes, ILS). */
export function clearGenerated() {
  epoch++;
  generated = [];
  for (const k of Object.keys(SIDS)) {
    SIDS[k] = SIDS[k].filter((s) => !s.example);
    if (!SIDS[k].length && !hasRealData(k)) delete SIDS[k];
  }
  for (const k of Object.keys(APPROACHES)) {
    APPROACHES[k] = APPROACHES[k].filter((a) => !a.example);
    if (!APPROACHES[k].length && !hasRealData(k)) delete APPROACHES[k];
  }
  for (const k of Object.keys(AIRWAYS)) delete AIRWAYS[k];
  for (const ap of AIRPORTS) for (const r of ap.runways) if (r.ils && (r.ils as { example?: boolean }).example) delete r.ils;
}

export function addGeneratedFix(f: Fix) {
  epoch++;
  generated.push(f);
}

/** Fixes of the generated example data (for the map). */
export function routeFixes(): readonly Fix[] {
  return generated;
}

// ───────────────────────────── fix lookup ─────────────────────────────

/** Runway end `RWxxx` of one of the airports. */
function runwayFix(ident: string, airports: string[]): Fix | undefined {
  const m = /^RW(\d\d[LRC]?)$/.exec(ident);
  if (!m) return undefined;
  for (const icao of airports) {
    const rw = findAirport(icao)?.runways.find((r) => r.id === m[1]);
    if (rw) return { ident, lat: rw.lat, lon: rw.lon, kind: 'rwy' };
  }
  return undefined;
}

/**
 * Every fix with this ident: the airport, a runway end of the context airports, their terminal-area
 * fixes, generated example fixes, then every waypoint / VOR / NDB / airport in the world.
 */
export function findFixes(ident: string, airportCtx?: string[]): Fix[] {
  const out: Fix[] = [];
  const ap = findAirport(ident);
  if (ap) out.push(ap);
  const ctx = airportCtx ?? AIRPORTS.map((a) => a.ident);
  const rw = runwayFix(ident, ctx);
  if (rw) return [rw];
  if (applied)
    for (const icao of airportCtx ?? [])
      for (const [id, lat, lon] of NAV_AIRPORTS[icao]?.fixes ?? []) if (id === ident) out.push({ ident, lat, lon, kind: 'wpt' });
  for (const f of generated) if (f.ident === ident) out.push(f);
  for (const f of lookupGlobal(ident)) {
    if (f.kind === 'airport' && ap) continue;
    out.push({ ident: f.ident, lat: f.lat, lon: f.lon, kind: f.kind, region: f.region, freq: f.freq });
  }
  return out;
}

/**
 * The fix with this ident: the nearest to `near` when there are several, else the first (airport,
 * runway, terminal fix, …).
 */
export function findFix(ident: string, airportCtx?: string[], near?: { lat: number; lon: number }): Fix | undefined {
  const all = findFixes(ident, airportCtx);
  if (all.length < 2 || !near) return all[0];
  return all.reduce((a, b) => (distanceNm(a, near) <= distanceNm(b, near) ? a : b));
}

// ───────────────────────────── airways ─────────────────────────────

/** Is this an airway (real, or a generated example)? */
export const isAirway = (name: string) => !!AIRWAYS[name] || airwayExists(name);

/**
 * The fixes along an airway from `from` (excluded) to the fix `to` (included), or null when the airway
 * does not join them. Real airways may be flown either way.
 */
export function airwaySegment(name: string, from: { ident: string; lat: number; lon: number }, to: string): Fix[] | null {
  const ex = AIRWAYS[name];
  if (ex) {
    const i = ex.indexOf(from.ident);
    const j = ex.indexOf(to);
    if (i < 0 || j <= i) return null;
    const out = ex.slice(i + 1, j + 1).map((id) => findFix(id));
    return out.every(Boolean) ? (out as Fix[]) : null;
  }
  const chains = airwayChains(name);
  if (!chains.length) return null;
  // The airway's graph (its chains can branch or come in pieces).
  const adj = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    const l = adj.get(a);
    if (l) l.push(b);
    else adj.set(a, [b]);
  };
  for (const c of chains) for (let k = 1; k < c.fixes.length; k++) link(c.fixes[k - 1], c.fixes[k]), link(c.fixes[k], c.fixes[k - 1]);
  // Start: the airway's fix of that name nearest to `from` (within 3 NM).
  let start = -1;
  let best = 3;
  for (const i of adj.keys()) {
    const f = fixAt(i);
    if (f.ident !== from.ident) continue;
    const d = distanceNm(f, from);
    if (d <= best) (best = d), (start = i);
  }
  if (start < 0) return null;
  const prev = new Map<number, number>([[start, -1]]);
  const queue = [start];
  let goal = -1;
  while (queue.length) {
    const i = queue.shift()!;
    if (i !== start && fixAt(i).ident === to) {
      goal = i;
      break;
    }
    for (const j of adj.get(i) ?? []) if (!prev.has(j)) prev.set(j, i), queue.push(j);
  }
  if (goal < 0) return null;
  const path: Fix[] = [];
  for (let i = goal; i !== start; i = prev.get(i)!) {
    const f = fixAt(i);
    path.unshift({ ident: f.ident, lat: f.lat, lon: f.lon, kind: f.kind, region: f.region });
  }
  return path;
}

/** Does the airway pass the fix `at`? */
export function airwayHas(name: string, at: { ident: string; lat: number; lon: number }): boolean {
  const ex = AIRWAYS[name];
  if (ex) return ex.includes(at.ident);
  for (const c of airwayChains(name)) for (const i of c.fixes) {
    const f = fixAt(i);
    if (f.ident === at.ident && distanceNm(f, at) < 3) return true;
  }
  return false;
}
