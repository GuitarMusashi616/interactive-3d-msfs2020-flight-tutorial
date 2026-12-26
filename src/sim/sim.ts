/**
 * Minimal aircraft simulation for the trainer: the store, a very simple "flight director is always
 * followed" flight model, flight-guidance logic shared by both aircraft, scenario presets and the
 * step expectations. Aircraft specifics (controls, engines, power, speeds) live in cj4.ts / a320.ts.
 * It exists to make the cockpit react believably, not to fly like the real aircraft. EXAMPLE values.
 */
import { create } from 'zustand';
import { produce } from 'immer';
import { currentAircraft, getFlight, type AircraftId, type FlightSettings } from '../config';
import { PROFILES, profileOf } from '../aircraft';
import { bearingDeg, distanceNm, findAirport, movePoint } from './navdb';
import { autoCruiseFor, setRoute, type RouteInfo } from './route';
import { planLegs, workingPlan } from '../fms/plan';
import { CDU_KEYS, type CduKey, type FmsContext, type FmsState } from '../fms/types';
import { initialFms, pressFms } from '../fms/unit';
import { definitionLoaded, definitionOf } from '../aircraft/definitions';
import { ilsGeometry, nearestAirport } from './geo';
import { acceleration, byHand, FLY_ACTIONS, handFly, heldPitch, roll, speedOnPitch, trackArrival } from './flying';
import { activeLeg, activeLegs, navHeading, sequence, trackOf } from './lnav';
import { runwayM, taxiDerived } from './taxi';
import { cruiseStart, descentStart, gatePosition, standardLegs } from './routeplan';
import type { AircraftModel, PresetId } from './model';
import {
  angleDiff,
  approach,
  baseState,
  clamp,
  meanN1,
  setVert,
  type ActionInput,
  type S,
  type SimState,
} from './state';

export type { SimState, BattPos, Engine, Fgc, Flight, LatMode, VertMode, ActionInput, ControlAction } from './state';
export type { PresetId } from './model';
export { ilsGeometry, nearestAirport } from './geo';

/** CJ4 throttle detents and lever animation fractions (kept for the CJ4 displays / cockpit). */
export const DETENTS = ['IDLE', 'CRU', 'CLB', 'TO'] as const;
export const DETENT_ANIM = [0, 0.67, 0.86, 1];

/** The simulation model of the aircraft a state belongs to (its code must be loaded: loadAircraft). */
export const modelOf = (s: { aircraft: AircraftId }): AircraftModel => definitionOf(s.aircraft).model;

/** The cruise altitude of the menu settings: the chosen one, or (0 = Auto) the sensible one for the trip. */
export function cruiseAltOf(f: FlightSettings): number {
  if (f.cruiseAlt > 0) return f.cruiseAlt;
  const a = findAirport(f.origin);
  const b = findAirport(f.dest);
  const ceiling = PROFILES[f.aircraft]?.maxCruiseAlt ?? 35000;
  return a && b ? autoCruiseFor(distanceNm(a, b), ceiling, bearingDeg(a, b), PROFILES[f.aircraft]?.climbFtPerNm) : Math.min(24000, ceiling);
}

/** Rebuilds the route database from the menu settings (idempotent). */
export function syncRoute(): RouteInfo {
  const f = getFlight();
  return setRoute({ origin: f.origin, dest: f.dest, depRwy: f.depRwy || undefined, arrRwy: f.arrRwy || undefined, cruiseAlt: cruiseAltOf(f), route: f.route || undefined });
}

/** Cold & dark at the gate of the chosen origin. */
export function initialSim(aircraft: AircraftId = currentAircraft()): SimState {
  const r = syncRoute();
  const model = definitionOf(aircraft).model;
  const s = baseState(aircraft, initialFms(aircraft), model.sys.init());
  const g = gatePosition(r);
  s.flight = { ...s.flight, lat: g.lat, lon: g.lon, hdg: g.hdg, alt: r.origin.elevFt, airport: r.origin.ident, fuelLb: model.tripFuelLb(r) };
  return produce(s, (d) => {
    model.sys.preset(d, 'gate', r);
    model.preset(d, 'gate', r);
  });
}

// ───────────────────────────── power ─────────────────────────────

export const MAX_TIME_SCALE = 1000;

export const power = {
  batt: (s: SimState) => modelOf(s).powerLamps(s),
  /** Pilot-side displays (+ standby). */
  left: (s: SimState) => modelOf(s).powerLeft(s),
  /** Other displays and the CDU / MCDU. */
  avionics: (s: SimState) => modelOf(s).powerAvionics(s),
  lamps: (s: SimState) => modelOf(s).powerLamps(s),
};

export function fmsContext(s: SimState): FmsContext {
  return {
    irsNav: s.sys.adirs?.modes.every(m => m === 1),
    lat: s.flight.lat,
    lon: s.flight.lon,
    fuelLb: s.flight.fuelLb,
    onGround: s.flight.onGround,
    gsKt: s.flight.gs,
    powered: power.avionics(s),
    aircraft: s.aircraft,
    alt: s.flight.alt,
    ias: s.flight.ias,
  };
}

export const vspeeds = (s: SimState) => modelOf(s).vspeeds(s);

/** Control ids with a right-click / wheel action for the current aircraft. */
export const RCLICK_CONTROLS = { has: (id: string) => !!modelOf(getSimState()).actions[id]?.rclick };
export const WHEEL_CONTROLS = { has: (id: string) => !!modelOf(getSimState()).actions[id]?.wheel };

// ───────────────────────────── store ─────────────────────────────

interface SimStore extends SimState {
  timeScale: number;
  paused: boolean;
  apply: (controlId: string, kind: 'click' | 'rclick' | 'wheel', input: ActionInput) => string | void;
  cdu: (key: CduKey) => string | void;
  replace: (s: SimState) => void;
  tick: (dt: number) => void;
  setTimeScale: (n: number) => void;
}

function stateOf(st: SimStore): SimState {
  const { timeScale: _t, paused: _p, apply: _a, cdu: _c, replace: _r, tick: _k, setTimeScale: _s, ...rest } = st;
  return rest;
}

export const cduKeyOf = (controlId: string) => controlId.slice(4).toUpperCase() as CduKey;

/** LOC* / G/S* stay on the FMA at least this long (sim seconds). */
const CAPTURE_MIN_S = 4;

export const useSim = create<SimStore>((set, get) => ({
  // Until the aircraft's code has loaded (main.tsx waits for it before rendering): a bare placeholder.
  ...(definitionLoaded(currentAircraft()) ? initialSim() : baseState(currentAircraft())),
  timeScale: 1,
  paused: false,
  apply: (controlId, kind, input) => {
    if (controlId.startsWith('cdu.')) {
      if (kind === 'click' && CDU_KEYS.includes(cduKeyOf(controlId))) return get().cdu(cduKeyOf(controlId));
      return;
    }
    const cur = stateOf(get());
    const act = (modelOf(cur).actions[controlId] ?? FLY_ACTIONS[controlId])?.[kind];
    if (!act) return;
    let msg: string | void = undefined;
    const next = produce(cur, (d) => {
      msg = act(d, input);
      d.userRev++;
    });
    set(next);
    return msg;
  },
  cdu: (key) => {
    const s = stateOf(get());
    const fms = pressFms(s.fms, key, fmsContext(s));
    set({ fms, userRev: s.userRev + 1 });
    if (!fms.direct || fms.direct === s.fms.direct || s.flight.onGround) return;
    // DIRECT TO: the Airbus goes there by itself; in the CJ4 it is up to the NAV mode.
    const to = fms.direct.ident;
    if (s.fgc.lat === 'NAV') return `Direct to ${to}.`;
    if (!profileOf(s).fms.directEngagesNav) return `Direct to ${to}: press NAV on the autopilot panel to fly there.`;
    set({ fgc: { ...s.fgc, fd: true, lat: 'NAV', latArmed: s.fgc.latArmed === 'NAV' ? null : s.fgc.latArmed } });
    return `Direct to ${to}: NAV is engaged.`;
  },
  replace: (s) => set({ ...s }),
  tick: (dt) => {
    if (get().paused) return;
    const total = dt * get().timeScale;
    // Fast time is flown in short steps, or the turns and level-offs would overshoot.
    const n = Math.ceil(total / Math.max(0.1, Math.min(0.5, total / 100)) - 1e-6);
    set(produce(stateOf(get()), (d) => {
      for (let i = 0; i < n; i++) step(d, total / n);
    }));
  },
  setTimeScale: (n) => set({ timeScale: clamp(Math.round(n) || 1, 1, MAX_TIME_SCALE) }),
}));

export const getSimState = () => stateOf(useSim.getState());

// ───────────────────────────── tick ─────────────────────────────

function step(s: S, dt: number) {
  const f = s.flight;
  const model = modelOf(s);
  s.t += dt;
  model.sys.tick(s, dt);
  const runningEngines = s.eng.filter((e) => e.running);
  const running = runningEngines.length;
  const n1 = meanN1(s);
  f.fuelLb = Math.max(0, f.fuelLb - running * (0.05 + (n1 / 94) * 0.12) * model.burnScale * dt);

  // FD default modes.
  const g = s.fgc;
  if (!g.fd && !g.ap) {
    g.lat = 'ROL';
    g.vert = 'PIT';
    g.latArmed = null;
    g.vertArmed = [];
  }

  const legs = activeLegs(s.fms as FmsState);
  const ils = ilsGeometry(s as SimState);

  if (f.onGround) {
    const { drive, brake } = model.groundForces(s, n1);
    roll(model, s, dt, drive, brake);
    trackArrival(s);
  } else {
    if (g.ap) {
      s.manual = false;
      Object.assign(s.input, { pitch: 0, roll: 0 });
    }
    const hand = byHand(s);
    // Lateral.
    const bank = g.bank ? 15 : 25;
    let targetHdg = f.hdg;
    sequence(s, legs, bank);
    if (g.lat === 'HDG') targetHdg = g.hdgBug;
    if (g.lat === 'NAV') targetHdg = navHeading(s, legs) ?? f.hdg;
    // LOC capture: in front of the runway, flying towards it (not away or across from behind), and as close
    // to the centreline as the turn onto it needs: the steeper the intercept, the earlier the turn starts.
    // Armed while NAV still flies the arrival, it waits for the leg that heads onto the final course: an
    // arrival that runs out along the centreline and loops back (EGLL BIG09) crosses the beam on the way out.
    const navLeg = g.lat === 'NAV' ? activeLeg(s.fms as FmsState, legs) : null;
    const ontoFinal = !navLeg || !ils || Math.abs(angleDiff(trackOf(f, navLeg).course, ils.course)) < 80;
    if (g.latArmed === 'LOC' && ils?.front && ontoFinal) {
      const cut = Math.abs(angleDiff(f.hdg, ils.course));
      const turnNm = (Math.max(f.gs, 120) ** 2 / (11.26 * Math.tan((bank * Math.PI) / 180)) / 6076) * (1 - Math.cos((Math.min(cut, 90) * Math.PI) / 180));
      if (cut < 110 && Math.abs(ils.xtkNm) < Math.min(2.5, turnNm + 0.3)) {
        g.lat = 'LOC';
        g.latArmed = null;
        g.locCapAt = s.t;
      }
    }
    // Past the runway (a missed approach flown on): LOC lets go and holds the heading.
    if (g.lat === 'LOC' && ils && ils.along < -1) {
      g.lat = 'HDG';
      g.hdgBug = Math.round(f.hdg) % 360 || 360;
    }
    // LOC* (capture) until the aircraft is on the beam and lined up with it, shown for a few seconds at least.
    if (g.lat !== 'LOC' || !ils) g.locCapAt = -1;
    else if (g.locCapAt >= 0 && s.t - g.locCapAt > CAPTURE_MIN_S && Math.abs(ils.locDev) < 0.2 && Math.abs(angleDiff(f.hdg, ils.course)) < 6)
      g.locCapAt = -1;
    if (g.lat === 'LOC' && ils) targetHdg = ils.course + clamp(ils.xtkNm * 35, -30, 30);
    if (g.lat === 'TO') targetHdg = f.hdg;
    if (!hand) {
      // Bank for the heading, and the bank turns the aircraft.
      const want = clamp(angleDiff(f.hdg, targetHdg) * clamp(f.gs / 130, 1, 3.5), -bank, bank);
      f.roll = approach(f.roll, want, 10 * dt);
      f.hdg = (f.hdg + ((1091 * Math.tan((f.roll * Math.PI) / 180)) / Math.max(80, f.gs)) * dt + 360) % 360;
    }

    // Vertical.
    let vsTarget = f.vs;
    let vnavTarget: number | null = null;
    let pathAlt: number | null = null;
    if (g.vnav) {
      // Next altitude constraint ahead, the along-track distance to it, and a 3° path down to it.
      const idx = legs.findIndex((l, i) => i >= s.fms.activeLeg && !!l.alt && l.src !== 'sid');
      const to = legs[s.fms.activeLeg];
      if (idx >= 0 && to) {
        let dist = distanceNm(f, to);
        for (let i = s.fms.activeLeg + 1; i <= idx; i++) dist += distanceNm(legs[i - 1], legs[i]);
        vnavTarget = Math.max(g.altSel, legs[idx].alt!.ft);
        pathAlt = vnavTarget + Math.max(0, dist - 2) * 318; // reach the constraint 2 NM before the fix
      } else vnavTarget = g.altSel;
      // Top of descent: start down when the 3° path from the constraint reaches the aircraft.
      if (g.vert === 'ALT' && f.alt - vnavTarget > 300 && g.altSel < f.alt - 300 && pathAlt != null && pathAlt <= f.alt + 100)
        g.vert = 'VPTH';
    }
    // G/S captures as the beam comes down onto the aircraft (from just below, or on it), only in front of the
    // runway. Far below it (or above it), it stays armed.
    if (g.vertArmed.includes('GS') && ils?.front && g.lat === 'LOC' && ils.gsDev < 0.15 && ils.gsDev > -0.6 && ils.along < 15) {
      g.vert = 'GS';
      g.vertArmed = g.vertArmed.filter((m) => m !== 'GS');
      g.gsCapAt = s.t;
    }
    // G/S* until the aircraft is on the glideslope.
    if (g.vert !== 'GS' || !ils) g.gsCapAt = -1;
    else if (g.gsCapAt >= 0 && s.t - g.gsCapAt > CAPTURE_MIN_S && Math.abs(ils.gsDev) < 0.1) g.gsCapAt = -1;
    switch (g.vert) {
      case 'TO':
        vsTarget = clamp(speedOnPitch(model, s, n1, model.pitchSpeed(s), true), 0, 3600);
        break;
      case 'PIT':
        vsTarget = f.vs;
        break;
      case 'ALT':
        vsTarget = clamp((g.holdAlt - f.alt) * 4, -1500, 1500);
        break;
      case 'ALTS':
        vsTarget = clamp((g.altSel - f.alt) * 4, -2000, 2000);
        if (Math.abs(f.alt - g.altSel) < 30) setVert(s, 'ALT');
        break;
      case 'FLC':
        if (Math.abs(g.altSel - f.alt) > 50) vsTarget = speedOnPitch(model, s, n1, model.pitchSpeed(s), g.altSel > f.alt);
        else if (g.altSel > 0) {
          // Already at the selected altitude: capture it (ALTS, then ALT) rather than hold FLC level for ever.
          g.vert = 'ALTS';
          vsTarget = clamp((g.altSel - f.alt) * 4, -2000, 2000);
        } else vsTarget = 0;
        break;
      case 'VS':
        vsTarget = g.vsTarget;
        break;
      case 'VPTH':
        vsTarget = -f.gs * 5.3 + (pathAlt != null ? clamp((pathAlt - f.alt) * 2, -800, 800) : 0);
        break;
      case 'GS':
        if (ils) vsTarget = -f.gs * 5.3 + clamp((ils.gsAlt - f.alt) * 3, -600, 900);
        if (f.agl < 45) vsTarget = -Math.max(160, f.agl * 14); // flare
        break;
    }
    // Altitude capture (selected, or the VNAV constraint).
    const capAlt = g.vert === 'VPTH' && vnavTarget != null ? vnavTarget : g.altSel;
    if (['FLC', 'VS', 'VPTH', 'PIT', 'TO'].includes(g.vert) && Math.abs(f.vs) > 100 && g.altSel > 0) {
      const toGo = capAlt - f.alt;
      if (Math.sign(toGo) === Math.sign(f.vs) && Math.abs(toGo) < Math.abs(f.vs) / 8 + 50) {
        if (g.vert === 'VPTH') {
          g.vert = 'ALT';
          g.holdAlt = capAlt;
        } else if (g.vert !== 'TO' && g.vert !== 'PIT') g.vert = 'ALTS';
      }
    }
    g.vertArmed = g.vertArmed.filter((m) => m === 'GS');
    if (['FLC', 'VS', 'TO'].includes(g.vert) && g.altSel > 0 && Math.sign(g.altSel - f.alt) === Math.sign(f.vs || 1))
      g.vertArmed.unshift('ALTS');
    if (g.vnav && g.vert === 'ALT' && vnavTarget != null && vnavTarget < f.alt - 300) g.vertArmed.unshift('VPTH');

    if (hand) handFly(model, s, dt, n1);
    else {
      // Too slow: the nose drops, whatever the mode asks for.
      const slow = model.performance.minSpeed(s) - f.ias;
      if (slow > 0 && f.agl > 50) vsTarget = Math.min(vsTarget, -slow * 80);
      f.vs = approach(f.vs, vsTarget, 1200 * dt);
      const was = f.ias;
      f.ias = clamp(was + acceleration(model, s, n1) * dt, model.performance.airspeedFloor ?? 60, model.performance.maxSpeed);
      if (s.assist) {
        const [min, max] = model.speedLimits(s);
        if (f.ias > max) f.ias = Math.max(max, Math.min(f.ias, was - 2 * dt));
        if (f.ias < min) f.ias = Math.min(min, Math.max(f.ias, was + 1.5 * dt));
      }
    }
    // The trainer follows the flight director (a lesson, no AP): the stick shows what holds that path,
    // so after the rotation it stays back through the climb instead of jumping to neutral.
    if (!hand && !g.ap) s.input.pitch = heldPitch(f);
    f.alt += (f.vs / 60) * dt;
    f.gs = f.ias * (1 + (f.alt / 1000) * 0.017);
    f.pitch = approach(f.pitch, (Math.atan2(f.vs / 60, f.gs * 1.6878) * 180) / Math.PI + 2.5, 6 * dt);

    // Touchdown.
    const field = nearestAirport(f.lat, f.lon);
    if (f.alt <= field.elevFt + 2 && f.vs <= 0) {
      f.onGround = true;
      f.alt = field.elevFt;
      s.landing = { vs: Math.round(f.vs), gear: s.gear === 'DOWN' };
      s.taxi = { arrived: true, slow: false, from: 0 };
      s.manual = false;
      Object.assign(s.input, { pitch: 0, roll: 0, yaw: 0 });
      f.vs = 0;
      if (g.ap) g.apDiscAt = s.t;
      g.ap = false;
      g.lat = 'ROL';
      g.vert = 'PIT';
      g.latArmed = null;
      g.vertArmed = [];
      g.appr = false;
      model.sys.touchdown(s);
      model.touchdown(s);
    }
  }

  // Move.
  if (f.gs > 0.5) {
    const p = movePoint(f, f.hdg, (f.gs * dt) / 3600);
    f.lat = p.lat;
    f.lon = p.lon;
  }
  const near = nearestAirport(f.lat, f.lon);
  f.airport = near.ident;
  if (f.onGround) f.alt = near.elevFt;
  f.agl = Math.max(0, f.alt - near.elevFt);
}

// ───────────────────────────── paths & expectations ─────────────────────────────

/** State plus derived values that steps can test (e.g. `fmsWork.origin`). */
export function derived(s: SimState) {
  const v = vspeeds(s);
  return {
    ...s,
    fmsWork: workingPlan(s.fms),
    fmsMod: !!s.fms.mod,
    legs: planLegs(s.fms.act).map((l) => l.ident),
    vr: v.vr,
    v2: v.v2,
    vapp: v.vapp,
    powered: { left: power.left(s), avionics: power.avionics(s) },
    running: s.eng.filter((e) => e.running).length,
    taxi: { ...s.taxi, ...taxiDerived(s) },
  };
}

export function getPath(obj: unknown, path: string): unknown {
  let o: unknown = obj;
  for (const k of path.split('.')) {
    if (o == null) return undefined;
    o = (o as Record<string, unknown>)[k];
  }
  return o;
}

function setPath(obj: Record<string, unknown>, path: string, value: unknown) {
  const ks = path.split('.');
  let o = obj as Record<string, unknown>;
  for (const k of ks.slice(0, -1)) o = o[k] as Record<string, unknown>;
  o[ks[ks.length - 1]] = value;
}

export type Expectation =
  | string
  | number
  | boolean
  | null
  | { min?: number | string; max?: number | string; in?: unknown[]; includes?: unknown; not?: unknown };

function resolveRef(v: number | string | undefined, d: Record<string, unknown>): number | undefined {
  if (typeof v === 'string') {
    // "vr", "v2+20" style references to derived numbers.
    const m = /^([a-z0-9_.]+)([+-]\d+)?$/i.exec(v);
    if (!m) return undefined;
    const base = getPath(d, m[1]);
    return typeof base === 'number' ? base + Number(m[2] ?? 0) : undefined;
  }
  return v;
}

export function checkExpect(s: SimState, expect: Record<string, Expectation> | undefined): { ok: boolean; failing: string[] } {
  if (!expect) return { ok: true, failing: [] };
  const d = derived(s) as unknown as Record<string, unknown>;
  const failing: string[] = [];
  for (const [path, exp] of Object.entries(expect)) {
    const v = getPath(d, path);
    let ok: boolean;
    if (exp === null || typeof exp !== 'object') ok = v === exp;
    else {
      ok = true;
      const min = resolveRef(exp.min, d);
      const max = resolveRef(exp.max, d);
      if (min !== undefined) ok &&= typeof v === 'number' && v >= min;
      if (max !== undefined) ok &&= typeof v === 'number' && v <= max;
      if (exp.in) ok &&= exp.in.includes(v);
      if (exp.includes !== undefined) ok &&= Array.isArray(v) && v.includes(exp.includes);
      if (exp.not !== undefined) ok &&= v !== exp.not;
    }
    if (!ok) failing.push(path);
  }
  return { ok: !failing.length, failing };
}

/** Apply a step's end state (used by Skip and when jumping ahead). */
export function applyPatch(s: SimState, expect: Record<string, Expectation> | undefined, setPatch?: Record<string, unknown>): SimState {
  // "=vr+1" style values in `set` are computed from the derived state (speeds depend on weights).
  const ref = derived(s) as unknown as Record<string, unknown>;
  const value = (v: unknown) => (typeof v === 'string' && v.startsWith('=') ? (resolveRef(v.slice(1), ref) ?? v) : v);
  return produce(s, (d) => {
    const root = d as unknown as Record<string, unknown>;
    for (const [path, exp] of Object.entries(expect ?? {})) {
      if (setPatch && path in setPatch) continue;
      if (!isWritable(path)) continue;
      if (exp === null || typeof exp !== 'object') setPath(root, path, exp);
      else if (exp.in?.length) setPath(root, path, exp.in[0]);
      else if (exp.includes !== undefined) {
        const arr = getPath(root, path);
        if (Array.isArray(arr) && !arr.includes(exp.includes)) arr.push(exp.includes);
      }
    }
    for (const [path, v] of Object.entries(setPatch ?? {})) setPath(root, path, value(v));
    // Keep engines consistent when a patch says "running" (or switches a running engine off).
    const idle = profileOf(d).engineIdle;
    const written = new Set([...Object.keys(expect ?? {}), ...Object.keys(setPatch ?? {})]);
    d.eng.forEach((e, i) => {
      if (e.running && !e.runStop && written.has(`eng.${i}.runStop`)) e.running = false;
      if (e.running) {
        e.starting = false;
        e.runStop = true;
        e.ign = false;
        if (e.n2 < idle.minN2) Object.assign(e, { n1: idle.n1, n2: idle.n2, itt: idle.itt });
      }
    });
    if (written.has('flight.alt')) d.flight.agl = Math.max(0, d.flight.alt - nearestAirport(d.flight.lat, d.flight.lon).elevFt);
    modelOf(d).sys.patched(d, written);
  });
}

/** Derived / read-only paths that a patch must not write. */
function isWritable(path: string) {
  return !/^(fmsWork|fmsMod|legs|vr|v2|vapp|powered|running|taxi)\b/.test(path) && !/^flight\.(agl)$/.test(path);
}

export function replayCdu(s: SimState, keys: CduKey[]): SimState {
  let fms = s.fms;
  const ctx = { ...fmsContext(s), powered: true };
  for (const k of keys) fms = pressFms(fms, k, ctx);
  return { ...s, fms };
}

// ───────────────────────────── scenario presets ─────────────────────────────

export function applyPreset(s: SimState, id: PresetId): SimState {
  const r = syncRoute();
  const model = modelOf(s);
  return produce(s, (d) => {
    const f = d.flight;
    const dep = r.depRwy;
    const arr = r.arrRwy;
    const legIndex = (ident: string) => Math.max(0, planLegs(d.fms.act as FmsState['act']).findIndex((l) => l.ident === ident));
    const airborne = (alt: number, ias: number, hdg: number) => {
      Object.assign(f, { alt, ias, hdg, onGround: false, vs: 0, pitch: 2.5, roll: 0 });
      d.gear = 'UP';
      d.parkBrake = false;
    };
    const g = d.fgc;
    d.manual = false;
    d.fms.direct = null;
    d.input = { pitch: 0, roll: 0, yaw: 0, brake: 0 };
    d.taxi = { arrived: id === 'rollout', slow: false, from: 0 };
    switch (id) {
      case 'gate': {
        const p = gatePosition(r);
        Object.assign(f, { lat: p.lat, lon: p.lon, hdg: p.hdg, alt: r.origin.elevFt, ias: 0, vs: 0, onGround: true, pitch: 0, roll: 0 });
        break;
      }
      case 'runway': {
        const p = movePoint(dep, dep.hdg, 0.08);
        Object.assign(f, { lat: p.lat, lon: p.lon, hdg: dep.hdg, alt: r.origin.elevFt, ias: 0, onGround: true, vs: 0 });
        d.parkBrake = false;
        break;
      }
      case 'climb': {
        Object.assign(f, movePoint(dep, dep.hdg, 4.5));
        airborne(r.origin.elevFt + 1500, profileOf(d).presetSpeeds.climb, dep.hdg);
        Object.assign(g, { vert: 'TO', lat: 'TO', fd: true, ap: false });
        break;
      }
      case 'cruise': {
        const p = cruiseStart(r);
        Object.assign(f, { lat: p.lat, lon: p.lon });
        airborne(r.cruiseAlt - 600, 250, p.hdg);
        f.vs = 1000;
        Object.assign(g, { fd: true, ap: true, lat: 'NAV', vert: 'FLC', altSel: r.cruiseAlt, latArmed: null, vnav: false });
        d.fms.activeLeg = legIndex(r.cruiseFix);
        break;
      }
      case 'descent':
      case 'tod': {
        // Level at cruise, some way before the top of descent for the IAF constraint.
        const p = descentStart(r, id === 'tod' ? 8 : 22);
        Object.assign(f, { lat: p.lat, lon: p.lon });
        airborne(r.cruiseAlt, profileOf(d).presetSpeeds.cruise, p.hdg);
        Object.assign(g, { fd: true, ap: true, lat: 'NAV', vert: 'ALT', holdAlt: r.cruiseAlt, altSel: r.cruiseAlt, latArmed: null });
        d.fms.activeLeg = Math.max(1, legIndex(standardLegs(r)[p.legIndex]?.ident ?? r.iaf));
        break;
      }
      case 'approach': {
        // Radar vectors onto the localizer: 3 NM left of the inbound course on a standard 30° intercept, level
        // at the CF altitude. Far enough out to be established on the localizer 2 NM before the final approach
        // fix and before the glideslope comes down to that altitude (it is then captured from below).
        const crs = r.ils.course;
        const ff = [...standardLegs(r)].reverse().find((l) => l.ident === r.ff);
        const ffNm = ff ? distanceNm(arr, ff) : 5;
        const gsMeets = (r.cfAlt - arr.elevFt - 50) / 318;
        const established = Math.max(ffNm, gsMeets) + 2;
        const offset = 3;
        const out = established + offset / Math.tan((30 * Math.PI) / 180) + 1.5;
        Object.assign(f, movePoint(movePoint(arr, crs + 180, out), crs - 90, offset));
        airborne(r.cfAlt, 190, (crs + 30) % 360);
        Object.assign(g, { fd: true, ap: true, lat: 'HDG', hdgBug: Math.round(crs + 30) % 360 || 360, vert: 'ALT', holdAlt: r.cfAlt, altSel: r.cfAlt, vnav: false, appr: false, latArmed: null, vertArmed: [] });
        d.fms.activeLeg = legIndex(r.ff);
        break;
      }
      case 'final': {
        const p = movePoint(arr, (arr.hdg + 180) % 360, 3.0);
        Object.assign(f, p);
        airborne(arr.elevFt + 50 + 3.0 * 318, profileOf(d).presetSpeeds.final, arr.hdg);
        f.vs = -640;
        d.gear = 'DOWN';
        d.fms.nav1 = r.ils.freq;
        Object.assign(g, { fd: true, ap: true, lat: 'LOC', vert: 'GS', altSel: r.cfAlt, appr: true, latArmed: null, vertArmed: [] });
        d.fms.activeLeg = legIndex(`RW${arr.id}`);
        break;
      }
      case 'rollout': {
        const p = movePoint(arr, arr.hdg, Math.min(1.1, (runwayM(arr) * 0.6) / 1852));
        Object.assign(f, p, { alt: r.dest.elevFt, ias: 25, hdg: arr.hdg, onGround: true, vs: 0, pitch: 0, roll: 0 });
        d.gear = 'DOWN';
        Object.assign(g, { ap: false, lat: 'ROL', vert: 'PIT', appr: false, latArmed: null, vertArmed: [] });
        break;
      }
    }
    model.sys.preset(d, id, r);
    model.preset(d, id, r);
    const near = nearestAirport(f.lat, f.lon);
    f.airport = near.ident;
    f.agl = Math.max(0, f.alt - near.elevFt);
    f.gs = f.ias * (1 + (f.alt / 1000) * 0.017);
  });
}
