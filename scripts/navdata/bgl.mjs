/**
 * Minimal reader for the MSFS 2020 BGL files that hold the navigation data (fs-base-nav: NAX airports
 * with their procedures, NVX navaids, ATX en-route waypoints and airways) and the airport runways
 * (fs-base-genericairports: APX). Only the records the trainer needs are decoded.
 *
 * File layout: a 0x38-byte header, then section headers (20 bytes each: type, size flag, subsection
 * count, first subsection offset, total size). Each subsection lists records; every record (and
 * sub-record) starts with a u16 id and a u32 size that includes those 6 bytes.
 *
 * Packed idents: base-38 ("" 0, digits 2–11, letters 12–37), the fix type in the low 5 bits for most
 * ident fields. Region fields hold the ICAO region in the low 11 bits and the airport ident above.
 */

export const SECTION = { AIRPORT: 0x03, VOR_ILS: 0x13, NDB: 0x17, WAYPOINT: 0x22 };
export const RECORD = {
  AIRPORT: 0x56,
  NAME: 0x19,
  RUNWAY: 0xce,
  VOR_ILS: 0x13,
  LOCALIZER: 0x14,
  GLIDESLOPE: 0x15,
  NDB: 0x17,
  WAYPOINT: 0x22,
  DEPARTURE: 0x42,
  ARRIVAL: 0x48,
  APPROACH: 0xfa,
  RUNWAY_TRANSITION: 0x46,
  ENROUTE_TRANSITION: 0x4a,
  APPROACH_TRANSITION: 0x49,
};

/** ARINC 424 path terminators, by the number MSFS stores. */
export const LEG_TYPES = [
  '', 'AF', 'CA', 'CD', 'CF', 'CI', 'CR', 'DF', 'FA', 'FC', 'FD', 'FM', 'HA', 'HF', 'HM', 'IF', 'PI', 'RF', 'TF', 'VA', 'VD', 'VI', 'VM',
];

/** Base-38 ident (no type bits). */
export function icao(v) {
  let s = '';
  v >>>= 0;
  while (v > 0) {
    const c = v % 38;
    v = Math.floor(v / 38);
    s = (c === 0 ? ' ' : c < 12 ? String(c - 2) : String.fromCharCode(65 + c - 12)) + s;
  }
  return s.trim();
}
/** Ident with the type in the low 5 bits. */
export const identOf = (v) => icao(v >>> 5);
export const typeOf = (v) => v & 0x1f;
export const regionOf = (v) => icao(v & 0x7ff);
export const airportOf = (v) => icao((v >>> 11) & 0x1fffff);

export const lonOf = (v) => (v * 360) / (3 * 0x10000000) - 180;
export const latOf = (v) => 90 - (v * 180) / (2 * 0x10000000);
/** Stored magnetic variation (degrees, west positive, 0–360) → east positive. */
export const magvarOf = (v) => -(v > 180 ? v - 360 : v);

/** Calls fn(id, offset, size, buf) for every top-level record of sections of the wanted types. */
export function forEachRecord(buf, sectionTypes, fn) {
  if (buf.length < 0x38 || buf.readUInt32LE(0) !== 0x19920201) return;
  const n = buf.readUInt32LE(20);
  for (let i = 0; i < n; i++) {
    const h = 0x38 + i * 20;
    const type = buf.readUInt32LE(h);
    if (!sectionTypes.includes(type)) continue;
    const flag = buf.readUInt32LE(h + 4);
    const subs = buf.readUInt32LE(h + 8);
    const first = buf.readUInt32LE(h + 12);
    const subSize = ((flag & 0x10000) | 0x40000) >>> 0x0e;
    for (let j = 0; j < subs; j++) {
      const o = first + j * subSize;
      const off = buf.readUInt32LE(o + subSize - 8);
      const size = buf.readUInt32LE(o + subSize - 4);
      for (let r = off; r < off + size; ) {
        const id = buf.readUInt16LE(r);
        const rs = buf.readUInt32LE(r + 2);
        if (rs < 6) break;
        fn(id, r, rs, type);
        r += rs;
      }
    }
  }
}

/** Sub-records of a record from `start` to `end`: [id, offset, size][]. */
export function children(buf, start, end) {
  const out = [];
  for (let o = start; o + 6 <= end; ) {
    const id = buf.readUInt16LE(o);
    const size = buf.readUInt32LE(o + 2);
    if (size < 6 || o + size > end) break;
    out.push([id, o, size]);
    o += size;
  }
  return out;
}

const cstr = (buf, o, n) => {
  const s = buf.subarray(o, o + n);
  const z = s.indexOf(0);
  return (z >= 0 ? s.subarray(0, z) : s).toString('latin1').trim();
};

// ───────────────────────────── navaids and waypoints ─────────────────────────────

/** VOR / ILS record (0x13). */
export function readVorIls(buf, o, size) {
  const r = {
    type: buf.readUInt8(o + 6), // 1 terminal, 2 low, 3 high, 4 ILS, 5 VOT
    flags: buf.readUInt8(o + 7),
    lon: lonOf(buf.readUInt32LE(o + 8)),
    lat: latOf(buf.readUInt32LE(o + 12)),
    elevM: buf.readInt32LE(o + 16) / 1000,
    freqKhz: Math.round(buf.readUInt32LE(o + 20) / 1000),
    magvar: magvarOf(buf.readFloatLE(o + 28)),
    ident: identOf(buf.readUInt32LE(o + 32)),
    region: regionOf(buf.readUInt32LE(o + 36)),
    airport: airportOf(buf.readUInt32LE(o + 36)),
    name: '',
    locHeading: null,
    gsAngle: null,
  };
  for (const [id, c, s] of children(buf, o + 40, o + size)) {
    if (id === RECORD.LOCALIZER) r.locHeading = buf.readFloatLE(c + 8);
    else if (id === RECORD.GLIDESLOPE) r.gsAngle = buf.readFloatLE(c + s - 4);
    else if (id === RECORD.NAME) r.name = cstr(buf, c + 6, s - 6);
  }
  return r;
}

/** NDB record (0x17). */
export function readNdb(buf, o, size) {
  const r = {
    freqKhz: buf.readUInt32LE(o + 8) / 1000,
    lon: lonOf(buf.readUInt32LE(o + 12)),
    lat: latOf(buf.readUInt32LE(o + 16)),
    ident: identOf(buf.readUInt32LE(o + 32)),
    region: regionOf(buf.readUInt32LE(o + 36)),
    airport: airportOf(buf.readUInt32LE(o + 36)),
    name: '',
  };
  for (const [id, c, s] of children(buf, o + 40, o + size)) if (id === RECORD.NAME) r.name = cstr(buf, c + 6, s - 6);
  return r;
}

/** Waypoint record (0x22) with its airway segments. */
export function readWaypoint(buf, o, size) {
  const nRoutes = buf.readUInt8(o + 7);
  const r = {
    type: buf.readUInt8(o + 6),
    lon: lonOf(buf.readUInt32LE(o + 8)),
    lat: latOf(buf.readUInt32LE(o + 12)),
    magvar: magvarOf(buf.readFloatLE(o + 16)),
    ident: identOf(buf.readUInt32LE(o + 20)),
    region: regionOf(buf.readUInt32LE(o + 24)),
    airport: airportOf(buf.readUInt32LE(o + 24)),
    routes: [],
  };
  let p = o + 28;
  for (let i = 0; i < nRoutes && p + 33 <= o + size; i++, p += 33) {
    const ref = (q) => {
      const v = buf.readUInt32LE(q);
      if (!v) return null;
      return { ident: identOf(v), type: typeOf(v), region: regionOf(buf.readUInt32LE(q + 4)), minAltM: buf.readFloatLE(q + 8) };
    };
    r.routes.push({ level: buf.readUInt8(p), name: cstr(buf, p + 1, 8), next: ref(p + 9), prev: ref(p + 21) });
  }
  return r;
}

// ───────────────────────────── airports ─────────────────────────────

export function readAirportHeader(buf, o) {
  return {
    lon: lonOf(buf.readUInt32LE(o + 12)),
    lat: latOf(buf.readUInt32LE(o + 16)),
    elevM: buf.readInt32LE(o + 20) / 1000,
    magvar: magvarOf(buf.readFloatLE(o + 0x24)),
    ident: icao(buf.readUInt32LE(o + 0x28) >>> 5),
  };
}

/** The ident of an airport record without decoding the rest. */
export const airportIdent = (buf, o) => icao(buf.readUInt32LE(o + 0x28) >>> 5);

const DESIGNATORS = ['', 'L', 'R', 'C', 'W', 'A', 'B'];
export const runwayName = (num, des) => {
  const n = num > 36 ? '' : String(num).padStart(2, '0');
  return n + (DESIGNATORS[des] ?? '');
};

/** Runway records (0xce) of an airport record from an APX file. */
export function readRunways(buf, o, size) {
  const out = [];
  for (const [id, c] of children(buf, o + 0x44, o + size)) {
    if (id !== RECORD.RUNWAY) continue;
    out.push({
      surface: buf.readUInt16LE(c + 6),
      primary: runwayName(buf.readUInt8(c + 8), buf.readUInt8(c + 9)),
      secondary: runwayName(buf.readUInt8(c + 10), buf.readUInt8(c + 11)),
      primaryIls: icao(buf.readUInt32LE(c + 12)),
      secondaryIls: icao(buf.readUInt32LE(c + 16)),
      lon: lonOf(buf.readUInt32LE(c + 20)),
      lat: latOf(buf.readUInt32LE(c + 24)),
      elevM: buf.readInt32LE(c + 28) / 1000,
      lengthM: buf.readFloatLE(c + 32),
      widthM: buf.readFloatLE(c + 36),
      heading: buf.readFloatLE(c + 40),
    });
  }
  return out;
}

// ───────────────────────────── procedures ─────────────────────────────

/** Leg records: a u16 count, then fixed-size legs. */
function readLegs(buf, c, size) {
  const n = buf.readUInt16LE(c + 6);
  if (!n) return [];
  const len = Math.floor((size - 8) / n);
  const legs = [];
  for (let i = 0; i < n; i++) {
    const p = c + 8 + i * len;
    const fix = buf.readUInt32LE(p + 4);
    const fixReg = buf.readUInt32LE(p + 8);
    const rec = buf.readUInt32LE(p + 12);
    legs.push({
      type: LEG_TYPES[buf.readUInt8(p)] ?? '?',
      altDesc: buf.readUInt8(p + 1), // 1 at, 2 at or above, 3 at or below, 4 between
      turn: buf.readUInt8(p + 2),
      flags: buf.readUInt8(p + 3),
      fix: fix ? { ident: identOf(fix), type: typeOf(fix), region: regionOf(fixReg), airport: airportOf(fixReg) } : null,
      rec: rec ? { ident: identOf(rec), type: typeOf(rec), region: regionOf(buf.readUInt32LE(p + 16)) } : null,
      theta: buf.readFloatLE(p + 20),
      rho: buf.readFloatLE(p + 24),
      course: buf.readFloatLE(p + 28),
      dist: buf.readFloatLE(p + 32),
      alt1M: buf.readFloatLE(p + 36),
      alt2M: buf.readFloatLE(p + 40),
      speed: len >= 48 ? buf.readFloatLE(p + 44) : -1,
    });
  }
  return legs;
}

/** The first legs sub-record inside a record (ids 0xf0–0xff hold legs in MSFS). */
function legsIn(buf, start, end) {
  for (const [id, c, s] of children(buf, start, end)) if (id >= 0xf0 && id <= 0xff) return { id, legs: readLegs(buf, c, s) };
  return { id: 0, legs: [] };
}

/** SID (0x42) or STAR (0x48). */
export function readSidStar(buf, o, size) {
  const p = {
    name: cstr(buf, o + 12, 8),
    runwayTransitions: [],
    common: [],
    enrouteTransitions: [],
  };
  for (const [id, c, s] of children(buf, o + 20, o + size)) {
    if (id === RECORD.RUNWAY_TRANSITION) {
      p.runwayTransitions.push({ runway: runwayName(buf.readUInt8(c + 7), buf.readUInt8(c + 8)), legs: legsIn(buf, c + 12, c + s).legs });
    } else if (id === RECORD.ENROUTE_TRANSITION) {
      p.enrouteTransitions.push({ name: cstr(buf, c + 8, 8), legs: legsIn(buf, c + 16, c + s).legs });
    } else if (id >= 0xf0 && id <= 0xff) {
      p.common = readLegs(buf, c, s);
    }
  }
  return p;
}

const APPROACH_TYPES = ['', 'GPS', 'VOR', 'NDB', 'ILS', 'LOC', 'SDF', 'LDA', 'VORDME', 'NDBDME', 'RNAV', 'LOCBC'];

/** Approach (0xfa) with its transitions; the missed approach is left out. */
export function readApproach(buf, o, size) {
  const suffix = buf.readUInt8(o + 6);
  const typeFlags = buf.readUInt8(o + 8);
  const a = {
    suffix: suffix && suffix !== 0x30 ? String.fromCharCode(suffix) : '',
    runway: runwayName(buf.readUInt8(o + 7), (typeFlags >> 4) & 7),
    type: APPROACH_TYPES[typeFlags & 0x0f] ?? '?',
    transitions: [],
    legs: [],
    missed: [],
  };
  let first = true;
  for (const [id, c, s] of children(buf, o + 0x24, o + size)) {
    if (id === RECORD.APPROACH_TRANSITION) {
      a.transitions.push({ name: cstr(buf, c + 20, 8) || identOf(buf.readUInt32LE(c + 8)), type: buf.readUInt8(c + 6), legs: legsIn(buf, c + 28, c + s).legs });
    } else if (id >= 0xf0 && id <= 0xff) {
      if (first) a.legs = readLegs(buf, c, s);
      else a.missed = readLegs(buf, c, s);
      first = false;
    }
  }
  return a;
}
