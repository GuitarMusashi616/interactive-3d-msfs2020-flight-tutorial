/**
 * En-route routing over the real airways (src/sim/navdata.ts): an A* search from the end of the
 * departure to the start of the arrival. The cost is the distance flown, plus a penalty for every
 * change of airway and for direct legs to join or leave the airways, so the result looks like a filed
 * route ("J146 PRETY J60 ORNAI") rather than the shortest zig-zag. Airways are flown either way (the
 * database has no one-way information), and high or low airways are chosen by the cruise altitude.
 *
 * The graph is built on first use (a few tens of milliseconds) and kept.
 */
import { allAirwayChains, fixAt, globalFixCount } from './navdata';
import type { RouteEntry } from '../fms/types';

const R_NM = 3440.065;
const RAD = Math.PI / 180;

interface Graph {
  lat: Float64Array;
  lon: Float64Array;
  /** CSR adjacency: edges of node i are start[i] .. start[i + 1]. */
  start: Int32Array;
  to: Int32Array;
  awy: Int32Array;
  level: Uint8Array;
  names: string[];
  /** 1° cells → airway nodes. */
  grid: Map<number, number[]>;
}

let graph: Graph | null = null;

const cell = (lat: number, lon: number) => Math.floor(lat + 90) * 400 + Math.floor(lon + 180);

function build(): Graph {
  const n = globalFixCount();
  const names: string[] = [];
  const nameIndex = new Map<string, number>();
  const edges: number[] = []; // a, b, awy, level
  const deg = new Int32Array(n + 1);
  for (const c of allAirwayChains()) {
    let k = nameIndex.get(c.name);
    if (k === undefined) nameIndex.set(c.name, (k = names.push(c.name) - 1));
    for (let i = 1; i < c.fixes.length; i++) {
      const a = c.fixes[i - 1];
      const b = c.fixes[i];
      edges.push(a, b, k, c.level, b, a, k, c.level);
      deg[a]++;
      deg[b]++;
    }
  }
  const start = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i] + deg[i];
  const fill = start.slice(0, n);
  const m = edges.length / 4;
  const to = new Int32Array(m);
  const awy = new Int32Array(m);
  const level = new Uint8Array(m);
  for (let e = 0; e < edges.length; e += 4) {
    const p = fill[edges[e]]++;
    to[p] = edges[e + 1];
    awy[p] = edges[e + 2];
    level[p] = edges[e + 3];
  }
  const lat = new Float64Array(n);
  const lon = new Float64Array(n);
  const grid = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    if (start[i + 1] === start[i]) continue;
    const f = fixAt(i);
    lat[i] = f.lat;
    lon[i] = f.lon;
    const c = cell(f.lat, f.lon);
    const list = grid.get(c);
    if (list) list.push(i);
    else grid.set(c, [i]);
  }
  return { lat, lon, start, to, awy, level, names, grid };
}

function dist(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * RAD;
  const dLon = (lon2 - lon1) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Airway nodes within `nm` of a point. */
function near(g: Graph, lat: number, lon: number, nm: number): number[] {
  const out: number[] = [];
  const dLat = Math.ceil(nm / 60);
  const dLon = Math.ceil(nm / (60 * Math.max(0.1, Math.cos(lat * RAD))));
  for (let a = -dLat; a <= dLat; a++)
    for (let b = -dLon; b <= dLon; b++) {
      for (const i of g.grid.get(cell(lat + a, lon + b)) ?? []) if (dist(lat, lon, g.lat[i], g.lon[i]) <= nm) out.push(i);
    }
  return out;
}

/** Binary min-heap of node ids keyed by f. */
class Heap {
  ids: number[] = [];
  keys: number[] = [];
  push(id: number, key: number) {
    const { ids, keys } = this;
    let i = ids.length;
    ids.push(id);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      ids[i] = ids[p];
      keys[i] = keys[p];
      i = p;
    }
    ids[i] = id;
    keys[i] = key;
  }
  pop(): number {
    const { ids, keys } = this;
    const top = ids[0];
    const id = ids.pop()!;
    const key = keys.pop()!;
    if (ids.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= ids.length) break;
        if (c + 1 < ids.length && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= key) break;
        ids[i] = ids[c];
        keys[i] = keys[c];
        i = c;
      }
      ids[i] = id;
      keys[i] = key;
    }
    return top;
  }
  get size() {
    return this.ids.length;
  }
  minKey() {
    return this.keys[0];
  }
}

export interface RoutePoint {
  ident: string;
  lat: number;
  lon: number;
}

const AIRWAY_CHANGE_NM = 12;
const DCT_FACTOR = 1.25;
const DCT_EXTRA_NM = 15;
const JOIN_RADIUS_NM = 80;

/**
 * Airway route from `from` to `to`, as FMS route entries (airway + exit fix, or DIRECT + fix). The
 * entries end at `to` (a DIRECT entry to it when the airways do not reach it). Returns a single DIRECT
 * entry when there is no sensible airway route (oceanic, or the airways would be a long detour).
 */
export function findAirwayRoute(from: RoutePoint, to: RoutePoint, cruiseAlt: number): RouteEntry[] {
  const direct = dist(from.lat, from.lon, to.lat, to.lon);
  const dct: RouteEntry[] = [{ via: 'DIRECT', to: to.ident, lat: to.lat, lon: to.lon }];
  if (direct < 40 || !globalFixCount()) return direct < 0.5 ? [] : dct;
  graph ??= build();
  const g = graph;
  // High (jet) airways at and above FL180, low ones below; "both" airways always.
  const preferred = cruiseAlt >= 18000 ? 2 : 1;
  for (const mask of [preferred, 3]) {
    const route = search(g, from, to, mask);
    if (route && route.cost <= direct * 1.35 + 40) return route.entries;
  }
  return dct;
}

function search(g: Graph, from: RoutePoint, to: RoutePoint, levelMask: number): { entries: RouteEntry[]; cost: number } | null {
  const gScore = new Map<number, number>();
  const prev = new Map<number, number>(); // node → previous node (-1: joined direct from `from`)
  const via = new Map<number, number>(); // node → airway index used to reach it (-1: direct)
  const open = new Heap();
  const h = (i: number) => dist(g.lat[i], g.lon[i], to.lat, to.lon);
  const exits = new Set(near(g, to.lat, to.lon, JOIN_RADIUS_NM));
  for (const i of near(g, from.lat, from.lon, JOIN_RADIUS_NM)) {
    const d = dist(from.lat, from.lon, g.lat[i], g.lon[i]);
    const same = d < 0.5;
    const cost = same ? 0 : d * DCT_FACTOR + DCT_EXTRA_NM;
    gScore.set(i, cost);
    prev.set(i, -1);
    via.set(i, -1);
    open.push(i, cost + h(i));
  }
  let best = Infinity;
  let bestNode = -1;
  const closed = new Set<number>();
  let expanded = 0;
  while (open.size && open.minKey() < best && expanded < 200000) {
    const i = open.pop();
    if (closed.has(i)) continue;
    closed.add(i);
    expanded++;
    const gi = gScore.get(i)!;
    if (exits.has(i)) {
      const d = dist(g.lat[i], g.lon[i], to.lat, to.lon);
      const finish = gi + (d < 0.5 ? 0 : d * DCT_FACTOR + DCT_EXTRA_NM);
      if (finish < best) (best = finish), (bestNode = i);
    }
    const awyIn = via.get(i)!;
    for (let e = g.start[i]; e < g.start[i + 1]; e++) {
      if (!(g.level[e] & levelMask)) continue;
      const j = g.to[e];
      if (closed.has(j)) continue;
      const step = dist(g.lat[i], g.lon[i], g.lat[j], g.lon[j]) + (awyIn >= 0 && awyIn !== g.awy[e] ? AIRWAY_CHANGE_NM : 0);
      const gj = gi + step;
      if (gj < (gScore.get(j) ?? Infinity)) {
        gScore.set(j, gj);
        prev.set(j, i);
        via.set(j, g.awy[e]);
        open.push(j, gj + h(j));
      }
    }
  }
  if (bestNode < 0) return null;
  // Walk back: nodes and the airway into each.
  const nodes: number[] = [];
  for (let i = bestNode; i >= 0; i = prev.get(i)!) nodes.unshift(i);
  const entries: RouteEntry[] = [];
  const point = (i: number) => {
    const f = fixAt(i);
    return { ident: f.ident, lat: f.lat, lon: f.lon };
  };
  const first = nodes[0];
  // An airway can only start at a fix of the name the plan is at: else first direct to its first fix.
  if (fixAt(first).ident !== from.ident) {
    const p = point(first);
    entries.push({ via: 'DIRECT', to: p.ident, lat: p.lat, lon: p.lon });
  }
  for (let k = 1; k < nodes.length; k++) {
    const name = g.names[via.get(nodes[k])!];
    const p = point(nodes[k]);
    const last = entries[entries.length - 1];
    if (last && last.via === name) {
      last.to = p.ident;
      last.lat = p.lat;
      last.lon = p.lon;
    } else entries.push({ via: name, to: p.ident, lat: p.lat, lon: p.lon });
  }
  const end = nodes[nodes.length - 1];
  // Then direct to `to`, unless the airway ends on it (a fix of the same name, or the same place: then
  // the arrival joins at once).
  if (fixAt(end).ident !== to.ident && dist(g.lat[end], g.lon[end], to.lat, to.lon) >= 0.05) entries.push({ via: 'DIRECT', to: to.ident, lat: to.lat, lon: to.lon });
  return { entries, cost: best };
}
