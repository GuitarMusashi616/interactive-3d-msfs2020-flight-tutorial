#!/usr/bin/env node
/**
 * Builds the trainer's navigation database (public/navdata/) from the navigation data of a local MSFS
 * 2020 install, so the FMS knows the same waypoints, airways, SIDs, STARs and approaches as the sim.
 *
 * Sources (read-only):
 *   Updates/Official/Steam/fs-base-nav/scenery/**            NAX (airports, procedures, terminal fixes,
 *                                                             ILS), NVX (VOR / NDB), ATX (waypoints, airways)
 *   Updates/Official/Steam/fs-base-genericairports/scenery/** APX (runways)
 *
 * Output:
 *   public/navdata/fixes.bin     every airport, VOR, NDB and en-route waypoint in the world, sorted by
 *                                ident (binary-searched at runtime, see src/sim/navdata.ts)
 *   public/navdata/airways.bin   the airways, as chains of fix indices
 *   public/navdata/airports.json the trainer's menu airports (src/sim/navdb.ts): real runways and ILS,
 *                                terminal fixes, SIDs, STARs and approaches with their transitions
 *
 * Procedures are simplified to what the trainer's FMS flies (src/fms/plan.ts): every leg becomes a
 * point. Fix legs keep their fix; heading / course legs to an altitude become a "(640)"-style point
 * along the course; vector legs (VM / FM) end in a discontinuity; intercepts, procedure turns and holds
 * are left out. The missed approaches are not kept.
 *
 * Usage: npm run setup-navdata -- [--source "/path/to/MSFS 2020"] [--verbose]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as B from './navdata/bgl.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const verbose = args.includes('--verbose');
const ROOT = arg('source', process.env.SIMULATOR_ROOT || ['/mnt/d/MSFS 2020', '/mnt/d/Flight Simulator', '/mnt/c/MSFS 2020'].find((d) => fs.existsSync(d)) || '/mnt/d/MSFS 2020');
const NAV = path.join(ROOT, 'Updates/Official/Steam/fs-base-nav/scenery');
const GENERIC = path.join(ROOT, 'Updates/Official/Steam/fs-base-genericairports/scenery');
const OUT = path.join(REPO, 'public/navdata');
for (const d of [NAV, GENERIC]) if (!fs.existsSync(d)) {
  console.error(`Not found: ${d}. Pass --source with the MSFS 2020 install folder (the one with Updates/).`);
  process.exit(1);
}

/** The menu airports: every ident in src/sim/navdb.ts's AIRPORTS list. */
const MENU = [...fs.readFileSync(path.join(REPO, 'src/sim/navdb.ts'), 'utf8').matchAll(/\b(?:airport\(|ident: )'([A-Z0-9]{4})'/g)].map((m) => m[1]);
const MENU_SET = new Set(MENU);

const walk = (dir) => fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.toLowerCase().endsWith('.bgl')).map((f) => path.join(dir, f));
const navFiles = walk(NAV);
const apxFiles = walk(GENERIC).filter((f) => /APX[^/\\]*\.bgl$/i.test(f));
console.log(`MSFS nav data: ${navFiles.length} files; airport runways: ${apxFiles.length} files; ${MENU.length} menu airports.`);

// ───────────────────────────── pass 1: fixes, airways, airports ─────────────────────────────

const KIND = { airport: 1, vor: 2, ndb: 3, wpt: 4 };
/** Every fix: { ident, region, kind, lat, lon, freq, airport } */
const fixes = [];
/** `${ident}|${region}` → fix indices (to resolve procedure legs and airway references). */
const byKey = new Map();
/** ident → fix indices. */
const identIndex = new Map();
const addFix = (f) => {
  const key = `${f.ident}|${f.region}`;
  const list = byKey.get(key) ?? [];
  // The same fix is in several files (tile edges): keep one.
  for (const i of list) {
    const g = fixes[i];
    if (g.kind === f.kind && g.airport === f.airport && Math.abs(g.lat - f.lat) < 1e-4 && Math.abs(g.lon - f.lon) < 1e-4) return i;
  }
  f.index = fixes.length;
  fixes.push(f);
  list.push(f.index);
  const byIdent = identIndex.get(f.ident) ?? [];
  byIdent.push(f.index);
  identIndex.set(f.ident, byIdent);
  byKey.set(key, list);
  return fixes.length - 1;
};

const waypointRoutes = []; // [fixIndex, routes]
const ils = new Map(); // `${airport}|${ident}` → ILS record
const ilsByAirport = new Map(); // airport → ILS records
const airportRecords = new Map(); // menu airport → { file, offset }
const allAirports = new Map(); // ident → { lat, lon, elevM }

for (const file of navFiles) {
  const buf = fs.readFileSync(file);
  B.forEachRecord(buf, [B.SECTION.AIRPORT, B.SECTION.VOR_ILS, B.SECTION.NDB, B.SECTION.WAYPOINT], (id, o, size) => {
    if (id === B.RECORD.AIRPORT) {
      const h = B.readAirportHeader(buf, o);
      if (!h.ident) return;
      if (!allAirports.has(h.ident)) allAirports.set(h.ident, h);
      if (MENU_SET.has(h.ident) && !airportRecords.has(h.ident)) airportRecords.set(h.ident, { file, offset: o, size });
    } else if (id === B.RECORD.VOR_ILS) {
      const v = B.readVorIls(buf, o, size);
      if (!v.ident) return;
      if (v.type === 4) {
        ils.set(`${v.airport}|${v.ident}`, v);
        const list = ilsByAirport.get(v.airport) ?? [];
        if (!list.some((x) => x.ident === v.ident)) list.push(v);
        ilsByAirport.set(v.airport, list);
      }
      else addFix({ ident: v.ident, region: v.region, kind: KIND.vor, lat: v.lat, lon: v.lon, freq: v.freqKhz, airport: v.airport });
    } else if (id === B.RECORD.NDB) {
      const n = B.readNdb(buf, o, size);
      if (n.ident) addFix({ ident: n.ident, region: n.region, kind: KIND.ndb, lat: n.lat, lon: n.lon, freq: n.freqKhz, airport: n.airport });
    } else if (id === B.RECORD.WAYPOINT) {
      const w = B.readWaypoint(buf, o, size);
      if (!w.ident) return;
      const i = addFix({ ident: w.ident, region: w.region, kind: KIND.wpt, lat: w.lat, lon: w.lon, freq: 0, airport: w.airport });
      if (w.routes.length) waypointRoutes.push([i, w.routes]);
    }
  });
}
console.log(`Fixes: ${fixes.length}, airports: ${allAirports.size}, ILS: ${ils.size}, waypoints with airways: ${waypointRoutes.length}.`);

/** Finds the fix a reference names (ident, region, optionally the terminal area's airport). */
function resolve(ref, near) {
  if (!ref?.ident) return null;
  const list = (byKey.get(`${ref.ident}|${ref.region}`) ?? []).map((i) => fixes[i]);
  let cands = list.filter((f) => (ref.airport ? f.airport === ref.airport : !f.airport));
  if (!cands.length) cands = list;
  if (!cands.length) {
    // Region mismatch: any fix of that name, nearest first.
    cands = (identIndex.get(ref.ident) ?? []).map((i) => fixes[i]);
  }
  if (!cands.length) return null;
  const want = { 2: KIND.vor, 3: KIND.ndb, 4: KIND.ndb, 5: KIND.wpt, 6: KIND.wpt }[ref.type];
  const kindOk = cands.filter((f) => f.kind === want);
  if (kindOk.length) cands = kindOk;
  if (near && cands.length > 1) cands.sort((a, b) => dist(a, near) - dist(b, near));
  return cands[0];
}

// ───────────────────────────── geometry ─────────────────────────────

const rad = (d) => (d * Math.PI) / 180;
function dist(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function move(p, course, nm) {
  return { lat: p.lat + (nm * Math.cos(rad(course))) / 60, lon: p.lon + (nm * Math.sin(rad(course))) / (60 * Math.cos(rad(p.lat))) };
}
const angle = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);
function bearing(a, b) {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
/** Distance (NM) of p from the line through `from` along `course`. */
const crossTrack = (from, course, p) => Math.abs(dist(from, p) * Math.sin(rad(bearing(from, p) - course)));
const r6 = (v) => Math.round(v * 1e6) / 1e6;
const M2FT = 1 / 0.3048;

// ───────────────────────────── airways ─────────────────────────────

/** name → Map(fix → Set(fix)) of undirected segments, and the level (1 low, 2 high, 3 both). */
const awyAdj = new Map();
const awyLevel = new Map();
let unresolved = 0;
for (const [i, routes] of waypointRoutes) {
  const here = fixes[i];
  for (const r of routes) {
    if (!r.name) continue;
    let adj = awyAdj.get(r.name);
    if (!adj) awyAdj.set(r.name, (adj = new Map()));
    awyLevel.set(r.name, (awyLevel.get(r.name) ?? 0) | r.level);
    for (const ref of [r.next, r.prev]) {
      if (!ref) continue;
      const f = resolve({ ...ref, airport: '' }, here);
      if (!f) {
        unresolved++;
        continue;
      }
      const j = f.index;
      if (j === i) continue;
      if (!adj.has(i)) adj.set(i, new Set());
      if (!adj.has(j)) adj.set(j, new Set());
      adj.get(i).add(j);
      adj.get(j).add(i);
    }
  }
}
/** Airway chains: each a walk along unused segments, starting from the ends. */
const chains = []; // { name, level, fixes: number[] }
for (const [name, adj] of awyAdj) {
  const used = new Set();
  const key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  const free = (a) => [...adj.get(a)].filter((b) => !used.has(key(a, b)));
  const starts = [...adj.keys()].sort((a, b) => (adj.get(a).size % 2 === 1 ? 0 : 1) - (adj.get(b).size % 2 === 1 ? 0 : 1));
  for (const s of starts) {
    while (free(s).length) {
      const chain = [s];
      let cur = s;
      for (;;) {
        const nx = free(cur);
        if (!nx.length) break;
        // Keep going straight-ish: prefer the next fix away from where we came from.
        const n = nx[0];
        used.add(key(cur, n));
        chain.push(n);
        cur = n;
      }
      chains.push({ name, level: awyLevel.get(name) ?? 3, fixes: chain });
    }
  }
}
console.log(`Airways: ${awyAdj.size} names, ${chains.length} chains (${unresolved} unresolved references).`);

// ───────────────────────────── menu airports ─────────────────────────────

const runways = new Map(); // ident → runway records
for (const file of apxFiles) {
  const buf = fs.readFileSync(file);
  B.forEachRecord(buf, [B.SECTION.AIRPORT], (id, o, size) => {
    if (id !== B.RECORD.AIRPORT) return;
    const ident = B.airportIdent(buf, o);
    if (!MENU_SET.has(ident)) return;
    const rws = B.readRunways(buf, o, size);
    if (rws.length && (!runways.has(ident) || runways.get(ident).length < rws.length)) runways.set(ident, rws);
  });
}

const fmtFreq = (khz) => (khz / 1000).toFixed(2);

function airportRunways(ident, ap) {
  const out = [];
  for (const r of runways.get(ident) ?? []) {
    if (r.lengthM < 1000 || r.widthM < 18 || !r.primary || !r.secondary) continue;
    const half = r.lengthM / 1852 / 2;
    const ends = [
      [r.primary, r.heading, move(r, r.heading + 180, half), r.primaryIls],
      [r.secondary, (r.heading + 180) % 360, move(r, r.heading, half), r.secondaryIls],
    ];
    for (const [k, [id, hdg, p, ilsIdent]] of ends.entries()) {
      // The runway's ILS: named by the runway record, else the airport's localizer that is lined up with
      // this runway end and closest to its far end (where the localizer antenna is).
      const far = ends[1 - k][2];
      const aligned = (ilsByAirport.get(ident) ?? [])
        .filter((v) => v.locHeading !== null && angle(v.locHeading + ap.magvar, hdg) < 6 && dist(v, far) < 2.5 && crossTrack(far, hdg, v) < 0.12)
        .sort((a, b) => dist(a, far) - dist(b, far));
      let rec = (ilsIdent ? ils.get(`${ident}|${ilsIdent}`) : undefined) ?? aligned[0];
      if (rec && rec.locHeading !== null && angle(rec.locHeading + ap.magvar, hdg) > 30) rec = aligned[0];
      out.push({
        id,
        hdg: Math.round(hdg * 10) / 10,
        lat: r6(p.lat),
        lon: r6(p.lon),
        lengthFt: Math.round(r.lengthM * M2FT),
        elevFt: Math.round(r.elevM * M2FT),
        ...(rec ? { ils: { ident: rec.ident, freq: fmtFreq(rec.freqKhz), course: Math.round((rec.locHeading !== null ? rec.locHeading + ap.magvar : hdg) + 360) % 360 } } : {}),
      });
    }
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

const APP_NAMES = { VORDME: 'VOR', NDBDME: 'NDB', LOCBC: 'BC' };

function procedures(ident, ap, rwys, terminal) {
  const { file, offset, size } = airportRecords.get(ident);
  const buf = fs.readFileSync(file);
  const magvar = ap.magvar;
  const elevFt = ap.elevM * M2FT;
  const rwyById = new Map(rwys.map((r) => [r.id, r]));
  /** Runway keys of a transition: "06B" (both) → 06L, 06R…; "ALL" / unknown → every runway. */
  const rwyKeys = (id) => {
    if (rwyById.has(id)) return [id];
    const m = /^(\d\d)B$/.exec(id);
    if (m) return rwys.filter((r) => r.id.startsWith(m[1])).map((r) => r.id);
    if (/^\d\d$/.test(id)) return rwys.filter((r) => r.id.startsWith(id)).map((r) => r.id);
    return [];
  };
  const fixPos = (ref, near) => {
    if (!ref) return null;
    if (ref.type === 9 || /^RW\d\d[LRC]?$/.test(ref.ident)) {
      const r = rwyById.get(ref.ident.replace(/^RW/, ''));
      if (r) return { ident: `RW${r.id}`, lat: r.lat, lon: r.lon };
    }
    if (ref.type === 1) {
      const a = allAirports.get(ref.ident);
      if (a) return { ident: ref.ident, lat: a.lat, lon: a.lon };
    }
    const f = resolve(ref, near);
    if (f && f.airport && f.airport === ident) terminal.add(f.index);
    return f ? { ident: f.ident, lat: f.lat, lon: f.lon } : null;
  };
  const altOf = (l) => {
    const a1 = Math.round((l.alt1M * M2FT) / 10) * 10;
    const a2 = Math.round((l.alt2M * M2FT) / 10) * 10;
    if (!a1 && l.altDesc !== 4) return undefined;
    switch (l.altDesc) {
      case 1: return { ft: a1, kind: '@' };
      case 2: return { ft: a1, kind: 'A' };
      case 3: return { ft: a1, kind: 'B' };
      case 4: return a2 && a1 ? { ft: Math.min(a1, a2), kind: 'A', max: Math.max(a1, a2) } : undefined;
      default: return undefined;
    }
  };
  let skipped = 0;
  /** Simplified legs: points with constraints; `disco` marks a gap before a leg (after vectors). */
  const simplify = (legs, start, startAlt) => {
    const out = [];
    let prev = start;
    let prevAlt = startAlt;
    let disco = false;
    for (const l of legs) {
      const alt = altOf(l);
      const spd = l.speed > 0 ? Math.round(l.speed) : undefined;
      const course = (l.course + magvar + 360) % 360; // stored magnetic
      let pt = null;
      switch (l.type) {
        case 'IF': case 'TF': case 'CF': case 'DF': case 'AF': case 'RF': case 'FC': case 'FD': case 'FA': case 'FM':
        case 'HA': case 'HF': case 'HM':
          pt = fixPos(l.fix, prev);
          if (pt && (l.type === 'HA' || l.type === 'HF' || l.type === 'HM') && out.at(-1)?.ident === pt.ident) pt = null;
          break;
        case 'CA': case 'VA': {
          if (!prev) break;
          const climb = alt ? Math.max(0, alt.ft - (prevAlt ?? elevFt)) : 1000;
          const p = move(prev, course, Math.max(1.5, climb / 400));
          pt = { ident: `(${alt?.ft ?? 'VA'})`, lat: p.lat, lon: p.lon, pseudo: true };
          break;
        }
        case 'CD': case 'VD': case 'CR': case 'VR': {
          if (!prev) break;
          const d = l.dist > 100 ? l.dist / 1852 : l.dist > 0 ? l.dist : 5;
          const p = move(prev, course, Math.min(30, Math.max(1, d)));
          pt = { ident: `(D${Math.round(d)})`, lat: p.lat, lon: p.lon, pseudo: true };
          break;
        }
        case 'VM':
          disco = true;
          break;
        default:
          skipped++;
      }
      // A fix leg after FM / VM vectors: the gap comes before it.
      if (pt) {
        const leg = { ident: pt.ident, lat: r6(pt.lat), lon: r6(pt.lon) };
        if (alt) leg.alt = alt;
        if (spd) leg.spd = spd;
        if (pt.pseudo) leg.pseudo = true;
        if (disco && out.length) leg.disco = true;
        disco = false;
        out.push(leg);
        prev = pt;
        if (alt) prevAlt = alt.ft;
      }
      if (l.type === 'FM') disco = true;
    }
    return { legs: out, vectors: disco };
  };

  const sids = [];
  const stars = [];
  const approaches = [];
  for (const [id, c, s] of B.children(buf, offset + 0x44, offset + size)) {
    if (id === B.RECORD.DEPARTURE) {
      const p = B.readSidStar(buf, c, s);
      const rwy = {};
      let end = null;
      for (const t of p.runwayTransitions) {
        for (const key of rwyKeys(t.runway)) {
          const r = rwyById.get(key);
          const sim = simplify(t.legs, r, r.elevFt);
          rwy[key] = sim.legs;
          end = sim.legs.at(-1) ?? end;
        }
      }
      const common = simplify(p.common, end ?? ap, elevFt);
      const last = common.legs.at(-1) ?? end;
      const trans = p.enrouteTransitions.map((t) => ({ name: t.name, ...simplify(t.legs, last, undefined) }))
        .map((t) => ({ name: t.name, legs: t.legs, ...(t.vectors ? { vectors: true } : {}) }));
      const runwaysServed = p.runwayTransitions.length ? Object.keys(rwy) : rwys.map((r) => r.id);
      if (!runwaysServed.length) continue;
      sids.push({ name: p.name, runways: runwaysServed, rwy, common: common.legs, ...(common.vectors ? { vectors: true } : {}), trans });
    } else if (id === B.RECORD.ARRIVAL) {
      const p = B.readSidStar(buf, c, s);
      const trans = p.enrouteTransitions.map((t) => ({ name: t.name, legs: simplify(t.legs, null, undefined).legs }));
      const common = simplify(p.common, null, undefined);
      const rwy = {};
      for (const t of p.runwayTransitions) for (const key of rwyKeys(t.runway)) rwy[key] = simplify(t.legs, common.legs.at(-1) ?? null, undefined).legs;
      const runwaysServed = p.runwayTransitions.length ? Object.keys(rwy) : rwys.map((r) => r.id);
      if (!runwaysServed.length) continue;
      stars.push({ name: p.name, runways: runwaysServed, trans, common: common.legs, rwy });
    } else if (id === B.RECORD.APPROACH) {
      const a = B.readApproach(buf, c, s);
      if (!a.runway || !rwyById.has(a.runway)) continue;
      const type = APP_NAMES[a.type] ?? a.type;
      const name = `${type} ${a.runway}${a.suffix ? `-${a.suffix}` : ''}`;
      const final = simplify(a.legs, null, undefined).legs;
      if (!final.length) continue;
      // The final approach ends at the runway threshold.
      const rw = rwyById.get(a.runway);
      if (final.at(-1).ident !== `RW${rw.id}`) final.push({ ident: `RW${rw.id}`, lat: rw.lat, lon: rw.lon, alt: { ft: Math.round((rw.elevFt + 50) / 10) * 10, kind: '@' } });
      const trans = a.transitions.map((t) => ({ name: t.name, legs: simplify(t.legs, null, undefined).legs })).filter((t) => t.legs.length);
      approaches.push({ name, type, runway: a.runway, trans, legs: final });
    }
  }
  const order = { ILS: 0, LOC: 1, RNAV: 2, GPS: 3, LDA: 4, VOR: 5, NDB: 6, BC: 7, SDF: 8 };
  approaches.sort((a, b) => a.runway.localeCompare(b.runway) || (order[a.type] ?? 9) - (order[b.type] ?? 9) || a.name.localeCompare(b.name));
  sids.sort((a, b) => a.name.localeCompare(b.name));
  stars.sort((a, b) => a.name.localeCompare(b.name));
  if (verbose && skipped) console.log(`  ${ident}: ${skipped} legs left out (intercepts, procedure turns).`);
  return { sids, stars, approaches };
}

const airportsOut = {};
for (const ident of MENU) {
  const ap = allAirports.get(ident);
  if (!ap || !airportRecords.has(ident)) {
    if (ap) console.warn(`  ${ident}: not in the MSFS navigation data, keeps the built-in example data.`);
    continue;
  }
  const rwys = airportRunways(ident, ap);
  if (!rwys.length) {
    console.warn(`  ${ident}: no runways found, keeps the built-in example data.`);
    continue;
  }
  const terminal = new Set();
  const procs = procedures(ident, ap, rwys, terminal);
  // Terminal-area fixes of the airport (typed into the FMS while it is the origin or destination).
  for (let i = 0; i < fixes.length; i++) if (fixes[i].airport === ident && fixes[i].kind === KIND.wpt) terminal.add(i);
  airportsOut[ident] = {
    lat: r6(ap.lat),
    lon: r6(ap.lon),
    elevFt: Math.round(ap.elevM * M2FT),
    magvar: Math.round(ap.magvar * 10) / 10,
    runways: rwys,
    fixes: [...terminal].map((i) => fixes[i]).filter((f) => f.airport === ident).map((f) => [f.ident, r6(f.lat), r6(f.lon)]),
    ...procs,
  };
  console.log(`  ${ident}: ${rwys.length} runway ends, ${procs.sids.length} SIDs, ${procs.stars.length} STARs, ${procs.approaches.length} approaches, ${airportsOut[ident].fixes.length} terminal fixes`);
}

// ───────────────────────────── write ─────────────────────────────

/**
 * fixes.bin: "NAVF", u32 version, u32 count, then count × 20 bytes sorted by ident (then region):
 *   ident (5 × ASCII, zero padded), region (2 × ASCII), kind (u8: 1 airport, 2 VOR, 3 NDB, 4 waypoint),
 *   lat (i32, 1e-7°), lon (i32, 1e-7°), freq (u32: kHz × 100 for VOR / NDB, else 0).
 * Only en-route fixes: terminal-area ones are in airports.json.
 */
const global = [];
for (const [ident, a] of allAirports) if (/^[A-Z0-9]{3,5}$/.test(ident)) global.push({ ident, region: '', kind: KIND.airport, lat: a.lat, lon: a.lon, freq: 0, old: -1 });
fixes.forEach((f, i) => {
  if (f.airport && f.kind === KIND.wpt) return;
  if (f.ident.length > 5) return;
  global.push({ ...f, old: i });
});
global.sort((a, b) => (a.ident < b.ident ? -1 : a.ident > b.ident ? 1 : a.region < b.region ? -1 : a.region > b.region ? 1 : a.kind - b.kind));
const newIndex = new Int32Array(fixes.length).fill(-1);
global.forEach((f, i) => f.old >= 0 && (newIndex[f.old] = i));

const REC = 20;
const fb = Buffer.alloc(12 + global.length * REC);
fb.write('NAVF', 0, 'ascii');
fb.writeUInt32LE(1, 4);
fb.writeUInt32LE(global.length, 8);
global.forEach((f, i) => {
  const o = 12 + i * REC;
  fb.write(f.ident.padEnd(5, '\0'), o, 5, 'ascii');
  fb.write((f.region || '').padEnd(2, '\0').slice(0, 2), o + 5, 2, 'ascii');
  fb.writeUInt8(f.kind, o + 7);
  fb.writeInt32LE(Math.round(f.lat * 1e7), o + 8);
  fb.writeInt32LE(Math.round(f.lon * 1e7), o + 12);
  fb.writeUInt32LE(Math.round((f.freq || 0) * 100), o + 16);
});

/**
 * airways.bin: "NAVA", u32 version, u32 chain count, then per chain: name (8 × ASCII), level (u8: 1 low,
 * 2 high, 3 both), u8 0, u16 fix count, fix count × u32 (index into fixes.bin).
 */
const keptChains = chains.map((c) => ({ ...c, fixes: c.fixes.map((i) => newIndex[i]) })).filter((c) => c.fixes.length >= 2 && c.fixes.every((i) => i >= 0));
let ab = 12;
for (const c of keptChains) ab += 12 + c.fixes.length * 4;
const abuf = Buffer.alloc(ab);
abuf.write('NAVA', 0, 'ascii');
abuf.writeUInt32LE(1, 4);
abuf.writeUInt32LE(keptChains.length, 8);
let p = 12;
for (const c of keptChains) {
  abuf.write(c.name.padEnd(8, '\0').slice(0, 8), p, 8, 'ascii');
  abuf.writeUInt8(c.level, p + 8);
  abuf.writeUInt16LE(c.fixes.length, p + 10);
  p += 12;
  for (const i of c.fixes) {
    abuf.writeUInt32LE(i, p);
    p += 4;
  }
}

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'fixes.bin'), fb);
fs.writeFileSync(path.join(OUT, 'airways.bin'), abuf);
const cycle = (() => {
  try {
    const m = /"package_version"\s*:\s*"([^"]+)"/.exec(fs.readFileSync(path.join(NAV, '../manifest.json'), 'utf8'));
    return m ? `fs-base-nav ${m[1]}` : 'fs-base-nav';
  } catch {
    return 'fs-base-nav';
  }
})();
fs.writeFileSync(path.join(OUT, 'airports.json'), JSON.stringify({ source: `MSFS 2020 ${cycle}`, airports: airportsOut }));
const kb = (f) => `${Math.round(fs.statSync(path.join(OUT, f)).size / 1024)} KB`;
console.log(`Wrote public/navdata: fixes.bin ${kb('fixes.bin')} (${global.length} fixes), airways.bin ${kb('airways.bin')} (${keptChains.length} chains), airports.json ${kb('airports.json')}.`);
