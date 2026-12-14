/**
 * Tiny built-in navigation database for the trainer.
 *
 * EXAMPLE DATA ONLY: positions are approximate, and the SID ("TRNG1"), the airway ("EX1") and the
 * approach fixes ("CF04R", "FF04R") are fictional, made up so a KJFK → KBOS lesson flight can be
 * programmed end to end. Never use any of this for real navigation. The real sim has its own
 * navigation data, and the real procedures differ.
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
  hdg: number; // magnetic course used by the trainer (variation ignored)
  lat: number; // threshold
  lon: number;
  lengthFt: number;
  elevFt: number;
  ils?: { ident: string; freq: string; course: number };
}

export interface Airport extends Fix {
  elevFt: number;
  runways: Runway[];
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

const fixes: Fix[] = [
  { ident: 'MERIT', lat: 41.3817, lon: -73.1372, kind: 'wpt' },
  { ident: 'HFD', lat: 41.6408, lon: -72.5478, kind: 'vor', name: 'HARTFORD' },
  { ident: 'PUT', lat: 41.9571, lon: -71.8442, kind: 'vor', name: 'PUTNAM' },
  { ident: 'BOS', lat: 42.3574, lon: -70.9895, kind: 'vor', name: 'BOSTON' },
  { ident: 'CCC', lat: 40.9293, lon: -72.7986, kind: 'vor', name: 'CALVERTON' },
  // Fictional approach fixes on the KBOS RW04R final approach course (example data).
  { ident: 'CF04R', lat: 42.2063, lon: -71.1606, kind: 'wpt' },
  { ident: 'FF04R', lat: 42.2730, lon: -71.0995, kind: 'wpt' },
];

export const AIRPORTS: Airport[] = [
  {
    ident: 'KJFK',
    name: 'NEW YORK KENNEDY',
    lat: 40.6398,
    lon: -73.7789,
    kind: 'airport',
    elevFt: 13,
    runways: [
      { id: '04L', hdg: 44, lat: 40.6222, lon: -73.7856, lengthFt: 12079, elevFt: 12 },
      { id: '22R', hdg: 224, lat: 40.6455, lon: -73.7598, lengthFt: 12079, elevFt: 13 },
      { id: '31L', hdg: 314, lat: 40.6305, lon: -73.7621, lengthFt: 11351, elevFt: 13 },
      { id: '13R', hdg: 134, lat: 40.6481, lon: -73.8160, lengthFt: 14511, elevFt: 13 },
    ],
  },
  {
    ident: 'KBOS',
    name: 'BOSTON LOGAN',
    lat: 42.3656,
    lon: -71.0096,
    kind: 'airport',
    elevFt: 20,
    runways: [
      { id: '04R', hdg: 35, lat: 42.3536, lon: -71.0138, lengthFt: 10005, elevFt: 15, ils: { ident: 'IBOS', freq: '110.30', course: 35 } },
      { id: '22L', hdg: 215, lat: 42.3770, lon: -70.9943, lengthFt: 10005, elevFt: 19 },
      { id: '33L', hdg: 315, lat: 42.3554, lon: -71.0060, lengthFt: 10083, elevFt: 17 },
      { id: '27', hdg: 265, lat: 42.3606, lon: -70.9926, lengthFt: 7001, elevFt: 17 },
    ],
  },
];

export const SIDS: Record<string, Sid[]> = {
  KJFK: [
    {
      name: 'TRNG1',
      runways: ['04L', '22R', '31L', '13R'],
      legs: [{ ident: 'CCC', alt: { ft: 5000, kind: 'A' } }, { ident: 'MERIT', alt: { ft: 10000, kind: 'A' } }],
    },
  ],
  KBOS: [],
};

export const APPROACHES: Record<string, Approach[]> = {
  KBOS: [
    {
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
    },
    {
      name: 'RNAV 22L',
      runway: '22L',
      transitions: [{ name: 'VECTORS', legs: [] }],
      legs: [{ ident: 'RW22L', alt: { ft: 70, kind: '@' } }],
    },
  ],
  KJFK: [],
};

/** Example airway: fictional, for teaching VIA/TO entry only. */
export const AIRWAYS: Record<string, string[]> = {
  EX1: ['MERIT', 'HFD', 'PUT'],
};

export function findAirport(ident: string): Airport | undefined {
  return AIRPORTS.find((a) => a.ident === ident);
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

/** Local east/north metres of `p` relative to `origin`. */
export function localEN(origin: { lat: number; lon: number }, p: { lat: number; lon: number }): { e: number; n: number } {
  return {
    e: (p.lon - origin.lon) * 60 * 1852 * Math.cos(toRad(origin.lat)),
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
