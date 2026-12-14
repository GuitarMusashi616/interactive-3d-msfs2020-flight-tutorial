/**
 * Minimal aircraft simulation for the trainer: electrics, lights, engines, flight controls,
 * flight guidance (autopilot modes) and a very simple "flight director is always followed" flight
 * model. It exists to make the cockpit react believably (PFD annunciations, engine gauges, a moving
 * sky), not to fly like the real CJ4. All numbers are approximate EXAMPLE values.
 */
import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import { bearingDeg, distanceNm, findAirport, findFix, movePoint, type Airport } from './navdb';
import {
  approachOf,
  approachSpeeds,
  CDU_KEYS,
  initialFms,
  planLegs,
  pressKey,
  takeoffSpeeds,
  weights,
  workingPlan,
  type CduKey,
  type FmsContext,
  type FmsState,
} from './fms';

export type BattPos = 'OFF' | 'ON' | 'EMER';
export const DETENTS = ['IDLE', 'CRU', 'CLB', 'TO'] as const;
/** Throttle animation fraction per detent (the anim is 0–100 % lever travel). Approximate. */
export const DETENT_ANIM = [0, 0.67, 0.86, 1];
const DETENT_N1 = [24, 85, 90, 95];

export type LatMode = 'ROL' | 'HDG' | 'NAV' | 'LOC' | 'TO';
export type VertMode = 'PIT' | 'FLC' | 'VS' | 'ALT' | 'ALTS' | 'VPTH' | 'GS' | 'TO';

export interface Engine {
  runStop: boolean;
  starting: boolean;
  running: boolean;
  ign: boolean;
  n1: number;
  n2: number;
  itt: number;
}

export interface Fgc {
  fd: boolean;
  ap: boolean;
  yd: boolean;
  hdgBug: number;
  altSel: number;
  spd: number;
  vsTarget: number;
  crs1: number;
  baro: number; // inHg
  baroStd: boolean;
  lat: LatMode;
  latArmed: 'NAV' | 'LOC' | null;
  vert: VertMode;
  vertArmed: string[];
  holdAlt: number;
  vnav: boolean;
  appr: boolean;
  bank: boolean;
  navSource: 'FMS' | 'LOC1';
}

export interface Flight {
  lat: number;
  lon: number;
  alt: number; // ft MSL
  agl: number;
  ias: number;
  gs: number;
  hdg: number;
  pitch: number;
  roll: number;
  vs: number;
  onGround: boolean;
  fuelLb: number;
  /** Ident of the airport whose scenery is drawn (nearest). */
  airport: string;
}

export interface SimState {
  elec: { battery: BattPos; avionics: boolean };
  lights: { beacon: boolean; nav: boolean; taxi: boolean; logo: boolean; strobe: boolean; landing: boolean; seatbelt: boolean };
  eng: [Engine, Engine];
  throttle: [number, number];
  flaps: 0 | 15 | 35;
  gear: 'UP' | 'DOWN';
  parkBrake: boolean;
  speedbrake: boolean;
  pitot: [boolean, boolean];
  trim: 'TO' | 'OUT';
  fgc: Fgc;
  flight: Flight;
  fms: FmsState;
  yokeHidden: [boolean, boolean];
  /** Bumped on every user-caused change, so the trainer can tell user changes from ticks. */
  userRev: number;
}

const engine = (): Engine => ({ runStop: false, starting: false, running: false, ign: false, n1: 0, n2: 0, itt: 15 });

export function initialSim(): SimState {
  const jfk = findAirport('KJFK')!;
  return {
    elec: { battery: 'OFF', avionics: false },
    lights: { beacon: false, nav: false, taxi: false, logo: false, strobe: false, landing: false, seatbelt: false },
    eng: [engine(), engine()],
    throttle: [0, 0],
    flaps: 0,
    gear: 'DOWN',
    parkBrake: true,
    speedbrake: false,
    pitot: [false, false],
    trim: 'OUT',
    fgc: {
      fd: false,
      ap: false,
      yd: false,
      hdgBug: 0,
      altSel: 0,
      spd: 200,
      vsTarget: 0,
      crs1: 0,
      baro: 29.92,
      baroStd: false,
      lat: 'ROL',
      latArmed: null,
      vert: 'PIT',
      vertArmed: [],
      holdAlt: 0,
      vnav: false,
      appr: false,
      bank: false,
      navSource: 'FMS',
    },
    flight: {
      // Parked on the apron east of RW04L (example position).
      lat: 40.6290,
      lon: -73.7735,
      alt: jfk.elevFt,
      agl: 0,
      ias: 0,
      gs: 0,
      hdg: 44,
      pitch: 0,
      roll: 0,
      vs: 0,
      onGround: true,
      fuelLb: 3400,
      airport: 'KJFK',
    },
    fms: initialFms(),
    yokeHidden: [false, false],
    userRev: 0,
  };
}

// ───────────────────────────── power ─────────────────────────────

export const power = {
  batt: (s: SimState) => s.elec.battery !== 'OFF',
  /** Pilot-side displays + standby: battery bus. */
  left: (s: SimState) => s.elec.battery !== 'OFF',
  /** Right displays and the CDUs: avionics switch (simplified). */
  avionics: (s: SimState) => s.elec.battery !== 'OFF' && s.elec.avionics,
};

export function fmsContext(s: SimState): FmsContext {
  return {
    lat: s.flight.lat,
    lon: s.flight.lon,
    fuelLb: s.flight.fuelLb,
    onGround: s.flight.onGround,
    gsKt: s.flight.gs,
    powered: power.avionics(s),
  };
}

export function vspeeds(s: SimState) {
  const w = weights(s.fms, s.flight.fuelLb);
  return {
    to: s.fms.perf.toSent ? takeoffSpeeds(w.gwt) : null,
    app: s.fms.perf.appSent ? approachSpeeds(w.lw) : null,
    vrRaw: takeoffSpeeds(w.gwt).vr,
  };
}

// ───────────────────────────── actions (cockpit controls) ─────────────────────────────

type S = Draft<SimState>;
export interface ActionInput {
  node: string;
  dir?: 1 | -1;
  fast?: boolean;
}
export interface ControlAction {
  click?: (s: S, a: ActionInput) => string | void;
  /** Right-click (no drag): the "move back" direction on levers, like MSFS's legacy interaction. */
  rclick?: (s: S, a: ActionInput) => string | void;
  wheel?: (s: S, a: ActionInput) => string | void;
}

const wrap360 = (v: number) => ((Math.round(v) % 360) + 360) % 360 || 360;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function fdOn(s: S) {
  if (!s.fgc.fd) s.fgc.fd = true;
}
function setLat(s: S, m: LatMode) {
  fdOn(s);
  s.fgc.lat = m;
}
function setVert(s: S, m: VertMode) {
  fdOn(s);
  s.fgc.vert = m;
  if (m === 'ALT') s.fgc.holdAlt = Math.round(s.flight.alt / 10) * 10;
  if (m === 'VS') s.fgc.vsTarget = Math.round(s.flight.vs / 100) * 100;
  if (m === 'FLC' && !s.flight.onGround) s.fgc.spd = Math.round(s.flight.ias);
}
const toggle =
  (get: (s: S) => boolean, put: (s: S, v: boolean) => void): ControlAction['click'] =>
  (s) =>
    put(s, !get(s));

const throttle = (i: 0 | 1): ControlAction => ({
  click: (s) => {
    s.throttle[i] = Math.min(s.throttle[i] + 1, DETENTS.length - 1);
  },
  rclick: (s) => {
    s.throttle[i] = Math.max(s.throttle[i] - 1, 0);
  },
  wheel: (s, a) => {
    s.throttle[i] = clamp(s.throttle[i] + (a.dir ?? 1), 0, DETENTS.length - 1);
  },
});

const FLAP_STEPS = [0, 15, 35] as const;

export const ACTIONS: Record<string, ControlAction> = {
  'elec.battery': {
    click: (s) => {
      s.elec.battery = s.elec.battery === 'ON' ? 'OFF' : 'ON';
    },
    wheel: (s, a) => {
      const order: BattPos[] = ['ON', 'OFF', 'EMER'];
      s.elec.battery = order[clamp(order.indexOf(s.elec.battery) - (a.dir ?? 1), 0, 2)];
    },
  },
  'elec.avionics': { click: toggle((s) => s.elec.avionics, (s, v) => (s.elec.avionics = v)) },
  'lights.beacon': { click: toggle((s) => s.lights.beacon, (s, v) => (s.lights.beacon = v)) },
  'lights.nav': { click: toggle((s) => s.lights.nav, (s, v) => (s.lights.nav = v)) },
  'lights.taxi': { click: toggle((s) => s.lights.taxi, (s, v) => (s.lights.taxi = v)) },
  'lights.logo': { click: toggle((s) => s.lights.logo, (s, v) => (s.lights.logo = v)) },
  strobe_lights: { click: toggle((s) => s.lights.strobe, (s, v) => (s.lights.strobe = v)) },
  landing_lights: { click: toggle((s) => s.lights.landing, (s, v) => (s.lights.landing = v)) },
  'lights.seatbelt': { click: toggle((s) => s.lights.seatbelt, (s, v) => (s.lights.seatbelt = v)) },
  'eng.run_l': { click: toggle((s) => s.eng[0].runStop, (s, v) => (s.eng[0].runStop = v)) },
  'eng.run_r': { click: toggle((s) => s.eng[1].runStop, (s, v) => (s.eng[1].runStop = v)) },
  'eng.start_l': { click: (s) => startEngine(s, 0) },
  'eng.start_r': { click: (s) => startEngine(s, 1) },
  'eng.ign_l': { click: toggle((s) => s.eng[0].ign, (s, v) => (s.eng[0].ign = v)) },
  'eng.ign_r': { click: toggle((s) => s.eng[1].ign, (s, v) => (s.eng[1].ign = v)) },
  'ice.pitot_l': { click: toggle((s) => s.pitot[0], (s, v) => (s.pitot[0] = v)) },
  'ice.pitot_r': { click: toggle((s) => s.pitot[1], (s, v) => (s.pitot[1] = v)) },
  throttle_l: throttle(0),
  throttle_r: throttle(1),
  flaps_lever: {
    click: (s) => {
      s.flaps = FLAP_STEPS[Math.min(FLAP_STEPS.indexOf(s.flaps) + 1, 2)];
    },
    rclick: (s) => {
      s.flaps = FLAP_STEPS[Math.max(FLAP_STEPS.indexOf(s.flaps) - 1, 0)];
    },
    wheel: (s, a) => {
      s.flaps = FLAP_STEPS[clamp(FLAP_STEPS.indexOf(s.flaps) - (a.dir ?? 1), 0, 2)];
    },
  },
  gear_lever: {
    click: (s) => {
      if (s.gear === 'DOWN' && s.flight.onGround) return 'The gear lever is locked down on the ground (squat switch).';
      s.gear = s.gear === 'UP' ? 'DOWN' : 'UP';
    },
  },
  parking_brake: { click: toggle((s) => s.parkBrake, (s, v) => (s.parkBrake = v)) },
  speedbrake: { click: toggle((s) => s.speedbrake, (s, v) => (s.speedbrake = v)) },
  trim_switch: {
    click: (s) => {
      s.trim = 'TO';
    },
  },
  yoke: {
    click: (s) => {
      const f = s.flight;
      if (!f.onGround) return;
      const vr = vspeeds(s as SimState).to?.vr ?? vspeeds(s as SimState).vrRaw;
      if (f.ias < vr - 5) return `Too slow to rotate (${Math.round(f.ias)} kt, VR ${vr}).`;
      f.onGround = false;
      f.vs = 1500;
      f.pitch = 10;
    },
  },
  yoke_hider_l: { click: (s) => void (s.yokeHidden[0] = !s.yokeHidden[0]) },
  yoke_hider_r: { click: (s) => void (s.yokeHidden[1] = !s.yokeHidden[1]) },
  'ap.fd1': {
    click: (s) => {
      s.fgc.fd = !s.fgc.fd;
      if (!s.fgc.fd) s.fgc.ap = false;
      else if (s.flight.onGround) {
        s.fgc.lat = 'TO';
        s.fgc.vert = 'TO';
      }
    },
  },
  'ap.hdg': { click: (s) => setLat(s, s.fgc.lat === 'HDG' ? 'ROL' : 'HDG') },
  hdg_knob: {
    click: (s) => {
      s.fgc.hdgBug = wrap360(s.flight.hdg);
    },
    wheel: (s, a) => {
      s.fgc.hdgBug = wrap360(s.fgc.hdgBug + (a.dir ?? 1) * (a.fast ? 10 : 1));
    },
  },
  'ap.nav': {
    click: (s) => {
      if (s.fgc.lat === 'NAV' || s.fgc.latArmed === 'NAV') {
        s.fgc.latArmed = null;
        return setLat(s, 'ROL');
      }
      if (s.fgc.navSource === 'LOC1') {
        fdOn(s);
        s.fgc.latArmed = 'LOC';
        return;
      }
      if (planLegs(s.fms.act as FmsState['act']).length < 2) return 'No active flight plan: NAV has nothing to follow.';
      setLat(s, 'NAV');
    },
  },
  'ap.alt_knob': {
    wheel: (s, a) => {
      s.fgc.altSel = clamp(s.fgc.altSel + (a.dir ?? 1) * (a.fast ? 1000 : 100), 0, 45000);
    },
  },
  'ap.alt': { click: (s) => setVert(s, 'ALT') },
  'ap.flc': { click: (s) => setVert(s, s.fgc.vert === 'FLC' ? 'PIT' : 'FLC') },
  'ap.speed_knob': {
    wheel: (s, a) => {
      s.fgc.spd = clamp(s.fgc.spd + (a.dir ?? 1) * (a.fast ? 10 : 1), 100, 305);
    },
  },
  'ap.vs': { click: (s) => setVert(s, s.fgc.vert === 'VS' ? 'PIT' : 'VS') },
  'ap.vs_wheel': {
    click: (s, a) => {
      s.fgc.vsTarget = clamp(s.fgc.vsTarget + (/_DN$/.test(a.node) ? -100 : 100), -6000, 6000);
    },
    wheel: (s, a) => {
      s.fgc.vsTarget = clamp(s.fgc.vsTarget + (a.dir ?? 1) * 100, -6000, 6000);
    },
  },
  'ap.vnav': {
    click: (s) => {
      s.fgc.vnav = !s.fgc.vnav;
      fdOn(s);
    },
  },
  'ap.ap_engage': {
    click: (s) => {
      if (s.flight.onGround) return 'The autopilot cannot be engaged on the ground.';
      s.fgc.ap = !s.fgc.ap;
      if (s.fgc.ap) {
        fdOn(s);
        s.fgc.yd = true;
        if (s.fgc.lat === 'TO') s.fgc.lat = 'ROL';
        if (s.fgc.vert === 'TO') setVert(s, 'PIT');
      }
    },
  },
  'ap.yd': {
    click: (s) => {
      s.fgc.yd = !s.fgc.yd;
      if (!s.fgc.yd) s.fgc.ap = false;
    },
  },
  'ap.ap_disc': {
    click: (s) => {
      s.fgc.ap = false;
      s.fgc.yd = false;
    },
  },
  'ap.appr': {
    click: (s) => {
      if (s.fgc.appr) {
        s.fgc.appr = false;
        s.fgc.latArmed = null;
        s.fgc.vertArmed = s.fgc.vertArmed.filter((m) => m !== 'GS');
        if (s.fgc.lat === 'LOC') s.fgc.lat = 'ROL';
        if (s.fgc.vert === 'GS') setVert(s, 'ALT');
        return;
      }
      if (s.fgc.navSource !== 'LOC1') return 'APPR (ILS) needs the NAV source on LOC1 (FMS approaches are not simulated in this trainer).';
      fdOn(s);
      s.fgc.appr = true;
      if (s.fgc.lat !== 'LOC') s.fgc.latArmed = 'LOC';
      if (!s.fgc.vertArmed.includes('GS')) s.fgc.vertArmed.push('GS');
    },
  },
  'ap.bank': { click: toggle((s) => s.fgc.bank, (s, v) => (s.fgc.bank = v)) },
  'ap.baro_knob': {
    click: (s) => {
      s.fgc.baroStd = !s.fgc.baroStd;
    },
    wheel: (s, a) => {
      s.fgc.baroStd = false;
      s.fgc.baro = Math.round((s.fgc.baro + (a.dir ?? 1) * 0.01) * 100) / 100;
    },
  },
  'ap.crs1_knob': {
    click: (s) => {
      const legs = planLegs(s.fms.act as FmsState['act']);
      const to = legs[s.fms.activeLeg];
      if (to) s.fgc.crs1 = wrap360(bearingDeg(s.flight, to));
    },
    wheel: (s, a) => {
      s.fgc.crs1 = wrap360(s.fgc.crs1 + (a.dir ?? 1) * (a.fast ? 10 : 1));
    },
  },
  'dcp.nav': {
    click: (s) => {
      s.fgc.navSource = s.fgc.navSource === 'FMS' ? 'LOC1' : 'FMS';
      if (s.fgc.navSource === 'LOC1') {
        const app = approachOf(s.fms.act as FmsState['act']);
        const rw = app && findAirport(s.fms.act.dest!)?.runways.find((r) => r.id === app.runway);
        if (rw?.ils) s.fgc.crs1 = rw.ils.course;
        if (s.fgc.lat === 'NAV') {
          s.fgc.lat = 'ROL';
          s.fgc.latArmed = 'LOC';
        }
      } else if (s.fgc.lat === 'LOC' || s.fgc.latArmed === 'LOC') {
        s.fgc.latArmed = null;
        if (s.fgc.lat === 'LOC') s.fgc.lat = 'ROL';
      }
    },
  },
};

function startEngine(s: S, i: 0 | 1): string | void {
  if (s.elec.battery === 'OFF') return 'No electrical power: turn the BATTERY on first.';
  const e = s.eng[i];
  if (e.running) return 'That engine is already running.';
  e.starting = true;
}

export const RCLICK_CONTROLS = new Set(Object.entries(ACTIONS).filter(([, a]) => a.rclick).map(([id]) => id));
export const WHEEL_CONTROLS = new Set(Object.entries(ACTIONS).filter(([, a]) => a.wheel).map(([id]) => id));

// ───────────────────────────── store ─────────────────────────────

interface SimStore extends SimState {
  timeScale: number;
  paused: boolean;
  apply: (controlId: string, kind: 'click' | 'rclick' | 'wheel', input: ActionInput) => string | void;
  cdu: (key: CduKey) => void;
  replace: (s: SimState) => void;
  tick: (dt: number) => void;
  setTimeScale: (n: number) => void;
}

function stateOf(st: SimStore): SimState {
  const { timeScale: _t, paused: _p, apply: _a, cdu: _c, replace: _r, tick: _k, setTimeScale: _s, ...rest } = st;
  return rest;
}

export const useSim = create<SimStore>((set, get) => ({
  ...initialSim(),
  timeScale: 1,
  paused: false,
  apply: (controlId, kind, input) => {
    if (controlId.startsWith('cdu.')) {
      if (kind === 'click' && CDU_KEYS.includes(cduKeyOf(controlId))) get().cdu(cduKeyOf(controlId));
      return;
    }
    const act = ACTIONS[controlId]?.[kind];
    if (!act) return;
    let msg: string | void = undefined;
    const next = produce(stateOf(get()), (d) => {
      msg = act(d, input);
      d.userRev++;
    });
    set(next);
    return msg;
  },
  cdu: (key) => {
    const s = stateOf(get());
    set({ fms: pressKey(s.fms, key, fmsContext(s)), userRev: s.userRev + 1 });
  },
  replace: (s) => set({ ...s }),
  tick: (dt) => {
    if (get().paused) return;
    const next = produce(stateOf(get()), (d) => step(d, dt * get().timeScale));
    set(next);
  },
  setTimeScale: (timeScale) => set({ timeScale }),
}));

export const cduKeyOf = (controlId: string) => controlId.slice(4).toUpperCase() as CduKey;
export const getSimState = () => stateOf(useSim.getState());

// ───────────────────────────── tick ─────────────────────────────

const approach = (v: number, target: number, rate: number) => (v < target ? Math.min(target, v + rate) : Math.max(target, v - rate));
const angleDiff = (a: number, b: number) => ((b - a + 540) % 360) - 180;

export function nearestAirport(lat: number, lon: number): Airport {
  return ['KJFK', 'KBOS'].map((i) => findAirport(i)!).sort((a, b) => distanceNm({ lat, lon }, a) - distanceNm({ lat, lon }, b))[0];
}

/** Localizer / glideslope geometry for the loaded ILS approach. */
export function ilsGeometry(s: SimState) {
  const app = approachOf(s.fms.act);
  const apt = s.fms.act.dest ? findAirport(s.fms.act.dest) : undefined;
  const rw = app && apt?.runways.find((r) => r.id === app.runway);
  if (!rw?.ils) return null;
  const f = s.flight;
  const d = distanceNm(rw, f);
  const brgFromThr = bearingDeg(rw, f); // runway → aircraft
  const back = (rw.ils.course + 180) % 360;
  // + = aircraft LEFT of the inbound course (so the needle sits to the right: fly right).
  const xtkNm = d * Math.sin((angleDiff(back, brgFromThr) * Math.PI) / 180);
  const locDev = clamp(angleDiff(back, brgFromThr) / 2.5, -2.5, 2.5); // dots (±2.5° full scale)
  const gsAlt = rw.elevFt + 50 + d * 318;
  const gsDev = clamp((f.alt - gsAlt) / Math.max(150, d * 60), -2.5, 2.5); // + = above
  return { rw, apt: apt!, d, xtkNm, locDev, gsAlt, gsDev, course: rw.ils.course, freqOk: s.fms.nav1 === rw.ils.freq };
}

function step(s: S, dt: number) {
  const f = s.flight;
  // Engines.
  s.eng.forEach((e, i) => {
    const thrN1 = DETENT_N1[s.throttle[i]];
    if (e.starting) {
      e.n2 = Math.min(e.n2 + (e.n2 < 20 ? 3 : 2.2) * dt, 52);
      if (e.runStop && e.n2 > 9) e.itt = approach(e.itt, 620, 90 * dt);
      else if (e.n2 >= 20) e.n2 = 20;
      if (e.runStop && e.n2 >= 50) {
        e.running = true;
        e.starting = false;
      }
      e.n1 = e.n2 * 0.46;
    } else if (e.running) {
      if (!e.runStop) {
        e.running = false;
      } else {
        e.n1 = approach(e.n1, thrN1, 8 * dt);
        e.n2 = approach(e.n2, 50 + (e.n1 - 24) * 0.68, 8 * dt);
        e.itt = approach(e.itt, 470 + (e.n1 - 24) * 3.6, 40 * dt);
      }
    }
    if (!e.running && !e.starting) {
      e.n1 = approach(e.n1, 0, 3 * dt);
      e.n2 = approach(e.n2, 0, 3 * dt);
      e.itt = approach(e.itt, 15, 12 * dt);
    }
  });
  const running = s.eng.filter((e) => e.running).length;
  const n1 = (s.eng[0].running ? s.eng[0].n1 : 0) / 2 + (s.eng[1].running ? s.eng[1].n1 : 0) / 2;
  f.fuelLb = Math.max(0, f.fuelLb - running * (0.05 + (n1 / 94) * 0.12) * dt);

  // FD default modes.
  const g = s.fgc;
  if (!g.fd && !g.ap) {
    g.lat = f.onGround ? 'ROL' : 'ROL';
    g.vert = 'PIT';
    g.latArmed = null;
    g.vertArmed = [];
  }

  const legs = planLegs(s.fms.act as FmsState['act']);
  const ils = ilsGeometry(s as SimState);
  const vr = vspeeds(s as SimState);

  if (f.onGround) {
    const brake = s.parkBrake ? 6 : s.speedbrake ? 3 : 0;
    const acc = running ? (n1 - 40) * 0.075 : -2;
    f.ias = clamp(f.ias + (acc > 0 && !s.parkBrake ? acc : Math.min(acc, 0) - brake) * dt, 0, 200);
    if (f.ias < 1 && !s.parkBrake && n1 < 30) f.ias = 0;
    f.vs = 0;
    f.pitch = 0;
    f.roll = 0;
    f.gs = f.ias;
  } else {
    // Lateral.
    let targetHdg = f.hdg;
    if (g.lat === 'HDG') targetHdg = g.hdgBug;
    if (g.lat === 'NAV') {
      if (s.fms.activeLeg < 1 && legs.length > 1) s.fms.activeLeg = 1;
      const to = legs[s.fms.activeLeg];
      if (to) {
        targetHdg = bearingDeg(f, to);
        if (distanceNm(f, to) < Math.max(0.6, f.gs / 300) && s.fms.activeLeg < legs.length - 1) s.fms.activeLeg++;
      }
    }
    if (g.latArmed === 'LOC' && ils && Math.abs(ils.xtkNm) < 1.2 && ils.d < 25) {
      g.lat = 'LOC';
      g.latArmed = null;
    }
    if (g.lat === 'LOC' && ils) targetHdg = ils.course + clamp(ils.xtkNm * 35, -30, 30);
    if (g.lat === 'TO') targetHdg = f.hdg;
    const turnRate = g.bank ? 1.5 : 3;
    const dh = angleDiff(f.hdg, targetHdg);
    f.hdg = (f.hdg + clamp(dh, -turnRate * dt, turnRate * dt) + 360) % 360;
    f.roll = approach(f.roll, clamp(dh * 2.5, g.bank ? -15 : -27, g.bank ? 15 : 27), 10 * dt);

    // Vertical.
    let vsTarget = f.vs;
    const climbVs = clamp((n1 - 60) * 90, 300, 3500) - (f.alt > 25000 ? 1200 : 0);
    let vnavTarget: number | null = null;
    let pathAlt: number | null = null;
    if (g.vnav) {
      // Next altitude constraint ahead, the along-track distance to it, and a 3° path down to it.
      const idx = legs.findIndex((l, i) => i >= s.fms.activeLeg && !!l.alt);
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
    if (g.vertArmed.includes('GS') && ils && g.lat === 'LOC' && ils.gsDev < 0.15 && ils.d < 12) {
      g.vert = 'GS';
      g.vertArmed = g.vertArmed.filter((m) => m !== 'GS');
    }
    switch (g.vert) {
      case 'TO':
        vsTarget = 2200;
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
        vsTarget = g.altSel > f.alt + 50 ? climbVs : g.altSel < f.alt - 50 ? -clamp((94 - n1) * 45, 800, 3000) : 0;
        break;
      case 'VS':
        vsTarget = g.vsTarget;
        break;
      case 'VPTH':
        vsTarget = -f.gs * 5.3 + (pathAlt != null ? clamp((pathAlt - f.alt) * 2, -800, 800) : 0);
        break;
      case 'GS':
        if (ils) vsTarget = -f.gs * 5.3 + clamp((ils.gsAlt - f.alt) * 3, -600, 600);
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

    f.vs = approach(f.vs, vsTarget, 1200 * dt);
    f.alt += (f.vs / 60) * dt;

    // Speed. FLC / TO pitch for speed; otherwise thrust, drag and the descent rate set an equilibrium
    // speed. The "pilot" also respects 250 kt below 10,000 ft, slows to 200 kt near the destination and
    // holds the configuration speeds (flaps 15: 180 kt, flaps 35 / glideslope: VAPP).
    if (g.vert === 'FLC') f.ias = approach(f.ias, g.spd, 2 * dt);
    else if (g.vert === 'TO') f.ias = approach(f.ias, (vr.to?.v2 ?? vr.vrRaw + 9) + 20 + (s.flaps === 0 ? 30 : 0), 2 * dt);
    else {
      const drag = (s.gear === 'DOWN' ? 25 : 0) + (s.flaps === 15 ? 20 : s.flaps === 35 ? 45 : 0) + (s.speedbrake ? 40 : 0);
      let target = 100 + (n1 - 30) * 3 - (f.alt / 1000) * 0.8 - drag - f.vs / 9;
      const dest = s.fms.act.dest ? findAirport(s.fms.act.dest) : undefined;
      if (f.alt < 10000) target = Math.min(target, 250);
      if (dest && distanceNm(f, dest) < 30 && f.alt < 10000) target = Math.min(target, 200);
      if (s.flaps === 15 || g.lat === 'LOC') target = Math.min(target, 180);
      if (s.flaps === 35 || g.vert === 'GS') target = Math.min(target, vr.app?.vapp ?? 125);
      f.ias = approach(f.ias, Math.max(target, s.flaps ? 110 : 140), 1.5 * dt);
    }
    f.ias = clamp(f.ias, 100, 320);
    f.gs = f.ias * (1 + f.alt / 1000 * 0.017);
    f.pitch = approach(f.pitch, (Math.atan2(f.vs / 60, f.gs * 1.6878) * 180) / Math.PI + 2.5, 6 * dt);

    // Touchdown.
    const field = nearestAirport(f.lat, f.lon);
    if (f.alt <= field.elevFt + 2 && f.vs <= 0) {
      f.onGround = true;
      f.alt = field.elevFt;
      f.vs = 0;
      s.fgc.ap = false;
      g.lat = 'ROL';
      g.vert = 'PIT';
      g.latArmed = null;
      g.vertArmed = [];
      g.appr = false;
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
    vr: v.to?.vr ?? v.vrRaw,
    v2: v.to?.v2 ?? v.vrRaw + 9,
    powered: { left: power.left(s), avionics: power.avionics(s) },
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
    for (const [path, v] of Object.entries(setPatch ?? {})) setPath(root, path, v);
    // Keep engines consistent when a patch says "running".
    d.eng.forEach((e) => {
      if (e.running) {
        e.starting = false;
        e.runStop = true;
        if (e.n2 < 50) Object.assign(e, { n1: 24, n2: 50, itt: 480 });
      }
    });
  });
}

/** Derived / read-only paths that a patch must not write. */
function isWritable(path: string) {
  return !/^(fmsWork|fmsMod|legs|vr|v2|powered)\b/.test(path) && !/^flight\.(agl)$/.test(path);
}

export function replayCdu(s: SimState, keys: CduKey[]): SimState {
  let fms = s.fms;
  const ctx = { ...fmsContext(s), powered: true };
  for (const k of keys) fms = pressKey(fms, k, ctx);
  return { ...s, fms };
}

// ───────────────────────────── scenario presets ─────────────────────────────

export type PresetId = 'gate' | 'runway' | 'climb' | 'cruise' | 'descent' | 'approach' | 'final' | 'rollout';

export function applyPreset(s: SimState, id: PresetId): SimState {
  return produce(s, (d) => {
    const f = d.flight;
    const jfk = findAirport('KJFK')!;
    const bos = findAirport('KBOS')!;
    const rw04l = jfk.runways[0];
    const rw04r = bos.runways[0];
    const legIndex = (ident: string) => Math.max(0, planLegs(d.fms.act as FmsState['act']).findIndex((l) => l.ident === ident));
    const airborne = (alt: number, ias: number, hdg: number) => {
      Object.assign(f, { alt, ias, hdg, onGround: false, vs: 0, pitch: 2.5, roll: 0 });
      d.gear = 'UP';
      d.parkBrake = false;
    };
    switch (id) {
      case 'gate':
        Object.assign(f, initialSim().flight, { fuelLb: f.fuelLb });
        break;
      case 'runway': {
        const p = movePoint(rw04l, rw04l.hdg, 0.08);
        Object.assign(f, { lat: p.lat, lon: p.lon, hdg: rw04l.hdg, alt: jfk.elevFt, ias: 0, onGround: true, vs: 0 });
        d.parkBrake = false;
        break;
      }
      case 'climb': {
        const p = movePoint(rw04l, rw04l.hdg, 4.5);
        Object.assign(f, p);
        airborne(1500, 170, 44);
        d.flaps = 0;
        d.fgc.vert = 'TO';
        d.fgc.lat = 'TO';
        d.fgc.fd = true;
        d.fgc.ap = false;
        d.throttle = [2, 2];
        break;
      }
      case 'cruise': {
        const hfd = findFix('HFD')!;
        Object.assign(f, movePoint(hfd, 240, 8));
        airborne(23400, 250, 60);
        f.vs = 1000;
        d.flaps = 0;
        Object.assign(d.fgc, { fd: true, ap: true, yd: true, lat: 'NAV', vert: 'FLC', altSel: 24000, spd: 250, latArmed: null, vnav: false });
        d.throttle = [2, 2];
        d.fms.activeLeg = legIndex('HFD');
        break;
      }
      case 'descent': {
        // Cruising at FL240 shortly after MERIT, well before the top of descent for PUT (11000A).
        const merit = findFix('MERIT')!;
        const hfd = findFix('HFD')!;
        Object.assign(f, movePoint(merit, bearingDeg(merit, hfd), 4));
        airborne(24000, 250, bearingDeg(merit, hfd));
        Object.assign(d.fgc, { fd: true, ap: true, yd: true, lat: 'NAV', vert: 'ALT', holdAlt: 24000, altSel: 24000, spd: 250 });
        d.throttle = [1, 1];
        d.fms.activeLeg = legIndex('HFD');
        break;
      }
      case 'approach': {
        // 9 NM outside CF04R and 4 NM left of the inbound course, on a 15° intercept heading.
        const cf = findFix('CF04R')!;
        const crs = rw04r.ils!.course;
        Object.assign(f, movePoint(movePoint(cf, crs + 180, 9), crs - 90, 4));
        airborne(3000, 190, crs + 15);
        Object.assign(d.fgc, { fd: true, ap: true, yd: true, lat: 'HDG', hdgBug: crs + 15, vert: 'ALT', holdAlt: 3000, altSel: 3000, vnav: false, navSource: 'FMS', appr: false, latArmed: null, vertArmed: [] });
        d.throttle = [1, 1];
        d.flaps = 0;
        d.fms.activeLeg = legIndex('CF04R');
        break;
      }
      case 'final': {
        const p = movePoint(rw04r, (rw04r.hdg + 180) % 360, 3.0);
        Object.assign(f, p);
        airborne(rw04r.elevFt + 50 + 3.0 * 318, 120, rw04r.hdg);
        f.vs = -640;
        d.gear = 'DOWN';
        d.flaps = 35;
        d.fms.nav1 = rw04r.ils!.freq;
        Object.assign(d.fgc, { fd: true, ap: true, yd: true, lat: 'LOC', vert: 'GS', altSel: 3000, navSource: 'LOC1', appr: true, latArmed: null, vertArmed: [], crs1: rw04r.ils!.course });
        d.throttle = [1, 1];
        d.fms.activeLeg = legIndex('RW04R');
        break;
      }
      case 'rollout': {
        const p = movePoint(rw04r, rw04r.hdg, 1.1);
        Object.assign(f, p, { alt: bos.elevFt, ias: 25, hdg: rw04r.hdg, onGround: true, vs: 0, pitch: 0, roll: 0 });
        d.gear = 'DOWN';
        d.throttle = [0, 0];
        Object.assign(d.fgc, { ap: false, lat: 'ROL', vert: 'PIT', appr: false, latArmed: null, vertArmed: [] });
        break;
      }
    }
    const near = nearestAirport(f.lat, f.lon);
    f.airport = near.ident;
    f.agl = Math.max(0, f.alt - near.elevFt);
    f.gs = f.ias * (1 + (f.alt / 1000) * 0.017);
  });
}
