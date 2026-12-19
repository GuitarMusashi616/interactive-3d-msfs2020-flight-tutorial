/**
 * Built-in navigation database for the trainer.
 *
 * EXAMPLE DATA ONLY. Airport reference points are approximate and the runways are simplified
 * (straight lines from the airport reference point, headings rounded). For every flight the trainer
 * GENERATES a fictional route between the two airports: a SID, an airway ("EX1"), an approach
 * transition fix, approach fixes (CFxx / FFxx) and an ILS with a made-up frequency, so any lesson
 * flight can be programmed end to end. Only KJFK → KBOS keeps the original hand-made example route
 * (TRNG1, EX1 MERIT–HFD–PUT, ILS 04R). Never use any of this for real navigation. The real sim has
 * its own navigation data, and the real procedures differ.
 */

export interface Fix {
  ident: string;
  lat: number;
  lon: number;
  kind: 'airport' | 'vor' | 'wpt' | 'rwy';
  name?: string;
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
}

export interface ProcLeg {
  ident: string;
  /** Altitude constraint in ft: "A" = at or above, "B" = at or below, "@" = at. */
  alt?: { ft: number; kind: 'A' | 'B' | '@' };
  spd?: number;
}

export interface Sid {
  name: string;
  runways: string[];
  legs: ProcLeg[];
}

export interface Approach {
  name: string; // "ILS 04R"
  runway: string;
  transitions: { name: string; legs: ProcLeg[] }[];
  legs: ProcLeg[]; // final segment, ends at the runway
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
  // Two runways (four ends) per airport at most: the FMS departure pages list no more than that.
  // Runway headings are true (local magnetic variation applied: about 7–9° W in Japan and Korea, 10° E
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

// ───────────────────────────── generated route data ─────────────────────────────

/** Fixes of the current route (fictional waypoints + the original example VORs). */
let fixes: Fix[] = [];
export const SIDS: Record<string, Sid[]> = {};
export const APPROACHES: Record<string, Approach[]> = {};
/** Example airways: fictional, for teaching VIA/TO entry only. */
export const AIRWAYS: Record<string, string[]> = {};

export interface RouteInfo {
  origin: Airport;
  dest: Airport;
  depRwy: Runway;
  arrRwy: Runway;
  /** Index of the departure runway in the origin's runway list (CDU DEPART page order). */
  depRwyIndex: number;
  sid: Sid;
  airway: string;
  /** Airway fixes, from the SID's last fix to the approach transition fix. */
  awyFixes: string[];
  iaf: string;
  iafAlt: number;
  cf: string;
  cfAlt: number;
  ff: string;
  ffAlt: number;
  approach: Approach;
  ils: { ident: string; freq: string; course: number };
  cruiseAlt: number;
  /** Plan distance along the route (NM). */
  distanceNm: number;
  /** Great-circle distance (NM). */
  directNm: number;
  handmade: boolean;
}

let current: RouteInfo | null = null;
let currentKey = '';

/** Deterministic pseudo-random generator from a string seed. */
function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CONS = 'BDFGKLMNPRSTVZ';
const VOW = 'AEIOU';
function makeNamer(seed: string) {
  const r = rng(seed);
  const used = new Set<string>(AIRPORTS.map((a) => a.ident));
  const pick = (s: string) => s[Math.floor(r() * s.length)];
  return () => {
    for (;;) {
      const n = pick(CONS) + pick(VOW) + pick(CONS) + pick(VOW) + pick(CONS);
      if (!used.has(n)) {
        used.add(n);
        return n;
      }
    }
  };
}

const round100 = (v: number) => Math.round(v / 100) * 100;
const ILS_FREQS = ['108.10', '108.30', '108.50', '108.70', '108.90', '109.10', '109.30', '109.50', '109.70', '109.90', '110.10', '110.50', '110.70', '110.90', '111.10', '111.50', '111.70', '111.90'];

/** Runway whose heading is closest to a course. */
export function bestRunway(ap: Airport, course: number): Runway {
  const diff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
  return [...ap.runways].sort((a, b) => diff(a.hdg, course) - diff(b.hdg, course))[0];
}

export interface RouteRequest {
  origin: string;
  dest: string;
  depRwy?: string;
  arrRwy?: string;
  cruiseAlt: number;
}

/** Highest sensible cruise altitude for a trip (room to climb at ~380 ft/NM and descend at ~318 ft/NM). */
export function maxCruiseFor(distNm: number, ceiling: number): number {
  const fit = Math.floor(((distNm - 20) / (1 / 380 + 1 / 318)) / 1000) * 1000;
  return Math.max(6000, Math.min(ceiling, fit));
}

/**
 * (Re)builds the route database for a flight and returns its description. Idempotent for the same
 * request. Everything except the airports is generated (fictional).
 */
export function setRoute(req: RouteRequest): RouteInfo {
  const key = JSON.stringify(req);
  if (current && key === currentKey) return current;
  const origin = findAirport(req.origin) ?? findAirport('KJFK')!;
  const dest = findAirport(req.dest) ?? findAirport('KBOS')!;
  const directNm = distanceNm(origin, dest);
  const course = bearingDeg(origin, dest);
  const depRwy = origin.runways.find((r) => r.id === req.depRwy) ?? bestRunway(origin, course);
  const arrRwy = dest.runways.find((r) => r.id === req.arrRwy) ?? bestRunway(dest, bearingDeg(origin, dest));

  fixes = [];
  for (const k of Object.keys(SIDS)) delete SIDS[k];
  for (const k of Object.keys(APPROACHES)) delete APPROACHES[k];
  for (const k of Object.keys(AIRWAYS)) delete AIRWAYS[k];
  for (const ap of AIRPORTS) for (const r of ap.runways) delete r.ils;

  const handmade = origin.ident === 'KJFK' && dest.ident === 'KBOS' && depRwy.id === '04L' && arrRwy.id === '04R';
  const elev = dest.elevFt;
  let info: RouteInfo;
  if (handmade) {
    fixes.push(
      { ident: 'MERIT', lat: 41.3817, lon: -73.1372, kind: 'wpt' },
      { ident: 'HFD', lat: 41.6408, lon: -72.5478, kind: 'vor', name: 'HARTFORD' },
      { ident: 'PUT', lat: 41.9571, lon: -71.8442, kind: 'vor', name: 'PUTNAM' },
      { ident: 'BOS', lat: 42.3574, lon: -70.9895, kind: 'vor', name: 'BOSTON' },
      { ident: 'CCC', lat: 40.9293, lon: -72.7986, kind: 'vor', name: 'CALVERTON' },
      // Fictional approach fixes on the KBOS RW04R final approach course (example data).
      { ident: 'CF04R', lat: 42.2063, lon: -71.1606, kind: 'wpt' },
      { ident: 'FF04R', lat: 42.273, lon: -71.0995, kind: 'wpt' },
    );
    const sid: Sid = {
      name: 'TRNG1',
      runways: origin.runways.map((r) => r.id),
      legs: [{ ident: 'CCC', alt: { ft: 5000, kind: 'A' } }, { ident: 'MERIT', alt: { ft: 10000, kind: 'A' } }],
    };
    SIDS.KJFK = [sid];
    AIRWAYS.EX1 = ['MERIT', 'HFD', 'PUT'];
    const ils = { ident: 'IBOS', freq: '110.30', course: 35 };
    arrRwy.ils = ils;
    const approach: Approach = {
      name: 'ILS 04R',
      runway: '04R',
      transitions: [
        { name: 'VECTORS', legs: [] },
        { name: 'PUT', legs: [{ ident: 'PUT', alt: { ft: 11000, kind: 'A' } }] },
      ],
      legs: [
        { ident: 'CF04R', alt: { ft: 3000, kind: 'A' }, spd: 200 },
        { ident: 'FF04R', alt: { ft: 1900, kind: '@' } },
        { ident: 'RW04R', alt: { ft: 65, kind: '@' } },
      ],
    };
    APPROACHES.KBOS = [approach, { name: 'RNAV 22L', runway: '22L', transitions: [{ name: 'VECTORS', legs: [] }], legs: [{ ident: 'RW22L', alt: { ft: 70, kind: '@' } }] }];
    info = {
      origin, dest, depRwy, arrRwy, depRwyIndex: 0, sid, airway: 'EX1', awyFixes: ['MERIT', 'HFD', 'PUT'],
      iaf: 'PUT', iafAlt: 11000, cf: 'CF04R', cfAlt: 3000, ff: 'FF04R', ffAlt: 1900, approach, ils,
      cruiseAlt: req.cruiseAlt, distanceNm: 0, directNm, handmade,
    };
  } else {
    const name = makeNamer(`${origin.ident}-${dest.ident}-${depRwy.id}-${arrRwy.id}`);
    const r = rng(`${origin.ident}/${dest.ident}`);
    const wpt = (p: { lat: number; lon: number }, ident = name()): string => {
      fixes.push({ ident, lat: p.lat, lon: p.lon, kind: 'wpt' });
      return ident;
    };
    // Approach geometry: CF 12 NM and FF 6 NM out on the extended centreline.
    const inbound = arrRwy.hdg;
    const cfP = movePoint(arrRwy, inbound + 180, 12);
    const ffP = movePoint(arrRwy, inbound + 180, 6);
    const cf = wpt(cfP, `CF${arrRwy.id}`);
    const ff = wpt(ffP, `FF${arrRwy.id}`);
    const cfAlt = round100(elev + 3000);
    const ffAlt = round100(elev + 1900);
    // Departure: straight out to 12 NM, then a turn toward the destination, ending ~35 NM out.
    const short = Math.min(1, directNm / 160);
    const d1 = movePoint(depRwy, depRwy.hdg, 12 * Math.max(0.6, short));
    const sidEndP = movePoint(d1, bearingDeg(d1, dest), 22 * Math.max(0.5, short));
    const s1 = name();
    fixes.push({ ident: s1, lat: d1.lat, lon: d1.lon, kind: 'wpt' });
    const sidEnd = wpt(sidEndP);
    const sid: Sid = {
      name: `${s1.slice(0, 4)}${1 + Math.floor(r() * 8)}`,
      runways: origin.runways.map((x) => x.id),
      legs: [
        { ident: s1, alt: { ft: round100(origin.elevFt + 5000), kind: 'A' } },
        { ident: sidEnd, alt: { ft: Math.max(10000, round100(origin.elevFt + 7000)), kind: 'A' } },
      ],
    };
    SIDS[origin.ident] = [sid];
    // Approach transition fix ~25 NM before CF, toward the origin side.
    const iafP = movePoint(cfP, bearingDeg(cfP, sidEndP), 25);
    const iaf = wpt(iafP);
    const iafAlt = Math.ceil((cfAlt + 7000) / 1000) * 1000;
    // Airway: evenly spaced fixes between the SID end and the transition fix.
    const legNm = distanceNm(sidEndP, iafP);
    const n = Math.max(1, Math.min(6, Math.round(legNm / 180)));
    const awy = [sidEnd];
    for (let i = 1; i <= n; i++) awy.push(wpt(interpolate(sidEndP, iafP, i / (n + 1))));
    awy.push(iaf);
    const airway = `EX${1 + Math.floor(r() * 9)}`;
    AIRWAYS[airway] = awy;
    const ils = {
      ident: `I${dest.ident.slice(1, 4)}`,
      freq: ILS_FREQS[Math.floor(r() * ILS_FREQS.length)],
      course: arrRwy.hdg,
    };
    arrRwy.ils = ils;
    const approach: Approach = {
      name: `ILS ${arrRwy.id}`,
      runway: arrRwy.id,
      transitions: [
        { name: 'VECTORS', legs: [] },
        { name: iaf, legs: [{ ident: iaf, alt: { ft: iafAlt, kind: 'A' } }] },
      ],
      legs: [
        { ident: cf, alt: { ft: cfAlt, kind: 'A' }, spd: 200 },
        { ident: ff, alt: { ft: ffAlt, kind: '@' } },
        { ident: `RW${arrRwy.id}`, alt: { ft: round100(arrRwy.elevFt + 50), kind: '@' } },
      ],
    };
    const other = dest.runways.find((x) => x.id !== arrRwy.id && Math.abs(((x.hdg - arrRwy.hdg + 540) % 360) - 180) > 20);
    APPROACHES[dest.ident] = [approach];
    if (other)
      APPROACHES[dest.ident].push({
        name: `RNAV ${other.id}`,
        runway: other.id,
        transitions: [{ name: 'VECTORS', legs: [] }],
        legs: [{ ident: `RW${other.id}`, alt: { ft: round100(other.elevFt + 50), kind: '@' } }],
      });
    info = {
      origin, dest, depRwy, arrRwy, depRwyIndex: origin.runways.indexOf(depRwy), sid, airway, awyFixes: awy,
      iaf, iafAlt, cf, cfAlt, ff, ffAlt, approach, ils, cruiseAlt: req.cruiseAlt, distanceNm: 0, directNm, handmade,
    };
  }
  info.depRwyIndex = origin.runways.indexOf(depRwy);
  // Route distance: runway → SID → airway → transition → approach.
  const pts = [depRwy, ...info.sid.legs.map((l) => findFix(l.ident)!), ...info.awyFixes.slice(1).map((i) => findFix(i)!), findFix(info.cf)!, findFix(info.ff)!, arrRwy];
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += distanceNm(pts[i - 1], pts[i]);
  info.distanceNm = d;
  current = info;
  currentKey = key;
  return info;
}

export function currentRoute(): RouteInfo {
  return current ?? setRoute({ origin: 'KJFK', dest: 'KBOS', depRwy: '04L', arrRwy: '04R', cruiseAlt: 24000 });
}

/** Any fix, airport or "RWxxx" of a given airport. */
export function findFix(ident: string, airportCtx?: string[]): Fix | undefined {
  const ap = findAirport(ident);
  if (ap) return ap;
  const f = fixes.find((x) => x.ident === ident);
  if (f) return f;
  const m = /^RW(\d\d[LRC]?)$/.exec(ident);
  if (m)
    for (const icao of airportCtx ?? AIRPORTS.map((a) => a.ident)) {
      const rw = findAirport(icao)?.runways.find((r) => r.id === m[1]);
      if (rw) return { ident, lat: rw.lat, lon: rw.lon, kind: 'rwy' };
    }
  return undefined;
}

/** Fixes of the current route (for the map). */
export function routeFixes(): readonly Fix[] {
  return fixes;
}
