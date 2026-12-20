/**
 * Beechcraft King Air 350i model: two PT6A-60A turboprops (power, propeller and condition levers),
 * the Collins-style autopilot panel, the G3X Touch displays' controls and the speeds. Approximate
 * EXAMPLE values, not King Air performance data.
 */
import { cabin } from '../../systems/cabin';
import { approachOf, planLegs } from '../../fms/plan';
import { landingSpeeds, takeoffSpeeds, type PerfTables } from '../../fms/perf';
import type { FmsState } from '../../fms/types';
import { g3xOf, g3xWeights } from './g3x';
import { bearingDeg, distanceNm, findAirport } from '../../sim/navdb';
import { type RouteInfo } from '../../sim/route';
import type { AircraftModel, PresetId } from '../../sim/model';
import { buildSystems, withSystemActions } from '../../systems';
import { batteryOn, avionicsOn, batterySwitch } from '../../systems/power';
import { movingMap, zoomMap, type MapSettings } from '../../systems/map';
import { genOnline, turboprop, type TurbopropSettings } from '../../systems/turboprop';
import { navMessage } from '../../sim/lnav';
import { nextDetent, stickAction, thrustFor } from '../../sim/flying';
import { KA_FLAPS, KINGAIR_PROFILE } from './profile';
import {
  clamp,
  fdOn,
  setLat,
  setVert,
  setLevers,
  latch,
  onOff,
  wrap360,
  type ControlAction,
  type S,
  type SimState,
} from '../../sim/state';

/** Power lever detents: 0 REV (BETA / reverse, ground only), 1 IDLE, 2 CRZ, 3 CLB, 4 TO. */
const REV = 0;
const IDLE = 1;
const TO = 4;

/** Ng (%) by power lever detent (the IDLE entry is the condition lever's idle). */
export const KA_NG = [72, 62, 88, 92, 96];

export const KA_ENGINES: TurbopropSettings = {
  condition: ['eng.cond_l', 'eng.cond_r'],
  prop: ['eng.prop_l', 'eng.prop_r'],
  starter: ['eng.start_l', 'eng.start_r'],
  autoIgnition: ['eng.ign_l', 'eng.ign_r'],
  generators: ['elec.gen_l', 'elec.gen_r'],
  autofeather: 'eng.autofeather',
  starterPower: (s) => batteryOn(s),
  ng: { lowIdle: 62, highIdle: 70, lightOff: 12, starterMax: 20, running: 52 },
  ngForLever: KA_NG,
  rpm: { stops: [1500, 1600, 1700], groundIdle: 1050, feather: 450 },
  itt: { idle: 560, perNg: 6.8, startPeak: 780 },
};

/** The G3X MFD map: range buttons on the map pane, and the orientation (track up / north up). */
export const KA_MAP: MapSettings = {
  ranges: [2, 5, 10, 20, 40, 80, 150, 300],
  formats: ['HDG UP', 'NORTH UP'],
  initial: { range: 0, format: 0 },
  autoRange: true,
  overlays: false,
  rangeControl: 'map.range',
  formatControl: 'map.orient',
  formatCycles: true,
};

/** EXAMPLE speeds from a made-up linear fit (weights in lb), NOT King Air performance data: see src/fms/perf.ts. */
export const KA_PERF: PerfTables = {
  takeoff: { v1: { ref: 15000, at: 100, per: 0.0012 }, vr: 2, v2: 13 },
  landing: { vls: { ref: 13500, at: 104, per: 0.002 }, vapp: 6 },
  trip: [300, 3.2],
};

export function kaVspeeds(s: SimState) {
  const w = g3xWeights(s.fms, s.flight.fuelLb, KA_PERF);
  const g = g3xOf(s.fms);
  return {
    to: g.toSent ? takeoffSpeeds(KA_PERF, w.gwt) : null,
    app: g.appSent ? landingSpeeds(KA_PERF, w.lw) : null,
    raw: takeoffSpeeds(KA_PERF, w.gwt),
  };
}

/** Ng for a power lever position at low idle; between two detents it changes evenly. */
export function leverNg(v: number) {
  const i = clamp(Math.floor(v), 0, KA_NG.length - 2);
  return KA_NG[i] + (KA_NG[i + 1] - KA_NG[i]) * (v - i);
}

const powerLever = (i: 0 | 1): ControlAction => ({
  click: (s) => {
    s.levers[i] = nextDetent(s.levers[i], 1, s.flight.onGround ? REV : IDLE, TO);
  },
  rclick: (s) => {
    if (s.levers[i] <= IDLE && !s.flight.onGround) return 'BETA and reverse are for the ground only: the power levers stop at IDLE in flight.';
    s.levers[i] = nextDetent(s.levers[i], -1, REV, TO);
  },
  wheel: (s, a) => {
    const min = s.flight.onGround ? REV : IDLE;
    s.levers[i] = a.shift ? clamp(Math.round((s.levers[i] + (a.dir ?? 1) * 0.1) * 20) / 20, min, TO) : nextDetent(s.levers[i], a.dir ?? 1, min, TO);
  },
});

/** The King Air's systems, in tick order. The map's range buttons zoom in or out by the button touched. */
const SYSTEMS = buildSystems([batterySwitch(), turboprop(KA_ENGINES), movingMap(KA_MAP), cabin({ brightness: { 'brt.pfd1': ['pfd1', 'mfd1'], 'brt.pfd2': ['pfd2'] } })], {
  actions: {
    'map.range': {
      click: (s, a) => zoomMap(s, /_IN$/.test(a.node) ? -1 : 1),
      rclick: (s) => zoomMap(s, -1),
      wheel: (s, a) => zoomMap(s, -(a.dir ?? 1)),
    },
  },
});

const flapIndex = (v: number) => Math.max(0, KA_FLAPS.indexOf(v));

const ACTIONS: Record<string, ControlAction> = {
  'lights.beacon': onOff((s) => s.lights.beacon, (s, v) => (s.lights.beacon = v)),
  'lights.nav': onOff((s) => s.lights.nav, (s, v) => (s.lights.nav = v)),
  'lights.taxi': onOff((s) => s.lights.taxi, (s, v) => (s.lights.taxi = v)),
  'lights.logo': onOff((s) => s.lights.logo, (s, v) => (s.lights.logo = v)),
  'lights.wing': onOff((s) => s.lights.wing, (s, v) => (s.lights.wing = v)),
  strobe_lights: onOff((s) => s.lights.strobe, (s, v) => (s.lights.strobe = v)),
  landing_lights: onOff((s) => s.lights.landing, (s, v) => (s.lights.landing = v)),
  'lights.seatbelt': onOff((s) => s.lights.seatbelt, (s, v) => (s.lights.seatbelt = v)),
  'ice.pitot_l': onOff((s) => s.pitot[0], (s, v) => (s.pitot[0] = v)),
  'ice.pitot_r': onOff((s) => s.pitot[1], (s, v) => (s.pitot[1] = v)),
  throttle_l: powerLever(0),
  throttle_r: powerLever(1),
  flaps_lever: {
    click: (s) => {
      s.flaps = KA_FLAPS[Math.min(flapIndex(s.flaps) + 1, 2)];
    },
    rclick: (s) => {
      s.flaps = KA_FLAPS[Math.max(flapIndex(s.flaps) - 1, 0)];
    },
    wheel: (s, a) => {
      s.flaps = KA_FLAPS[clamp(flapIndex(s.flaps) - (a.dir ?? 1), 0, 2)];
    },
  },
  // Left-click: lever UP; right-click: lever DOWN (the trainer's rule for levers).
  gear_lever: {
    click: (s) => {
      if (s.gear === 'UP') return 'The gear lever is already UP: right-click to put the gear down.';
      if (s.flight.onGround) return 'The gear handle is locked down on the ground (safety switch).';
      s.gear = 'UP';
    },
    rclick: (s) => {
      if (s.gear === 'DOWN') return 'The gear lever is already DOWN: left-click to raise the gear.';
      s.gear = 'DOWN';
    },
  },
  parking_brake: onOff((s) => s.parkBrake, (s, v) => (s.parkBrake = v)),
  trim_switch: {
    click: (s) => {
      s.trim = 'TO';
    },
  },
  yoke: stickAction,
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
      return navMessage(s);
    },
  },
  'ap.alt_knob': {
    wheel: (s, a) => {
      s.fgc.altSel = clamp(s.fgc.altSel + (a.dir ?? 1) * (a.fast ? 1000 : 100), 0, KINGAIR_PROFILE.maxCruiseAlt);
    },
  },
  'ap.alt': { click: (s) => setVert(s, 'ALT') },
  'ap.flc': { click: (s) => setVert(s, s.fgc.vert === 'FLC' ? 'PIT' : 'FLC') },
  'ap.speed_knob': {
    click: (s) => {
      s.fgc.spd = clamp(Math.round(s.flight.ias), 100, 260);
    },
    wheel: (s, a) => {
      s.fgc.spd = clamp(s.fgc.spd + (a.dir ?? 1) * (a.fast ? 10 : 1), 100, 260);
    },
  },
  'ap.vs': { click: (s) => setVert(s, s.fgc.vert === 'VS' ? 'PIT' : 'VS') },
  'ap.vs_wheel': {
    click: (s, a) => {
      s.fgc.vsTarget = clamp(s.fgc.vsTarget + (/_DN$/.test(a.node) ? -100 : 100), -4000, 4000);
    },
    wheel: (s, a) => {
      s.fgc.vsTarget = clamp(s.fgc.vsTarget + (a.dir ?? 1) * 100, -4000, 4000);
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
      } else s.fgc.apDiscAt = s.t;
    },
  },
  'ap.yd': {
    click: (s) => {
      s.fgc.yd = !s.fgc.yd;
      if (!s.fgc.yd && s.fgc.ap) {
        s.fgc.ap = false;
        s.fgc.apDiscAt = s.t;
      }
    },
  },
  'ap.ap_disc': {
    click: (s) => {
      if (s.fgc.ap) s.fgc.apDiscAt = s.t;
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
      if (s.fgc.navSource !== 'LOC1') return 'APPR (ILS) needs the CDI on LOC1: touch CDI on the PFD first (GPS approaches are not simulated in this trainer).';
      fdOn(s);
      s.fgc.appr = true;
      if (s.fgc.lat !== 'LOC') s.fgc.latArmed = 'LOC';
      if (!s.fgc.vertArmed.includes('GS')) s.fgc.vertArmed.push('GS');
    },
  },
  'ap.bank': latch((s) => s.fgc.bank, (s, v) => (s.fgc.bank = v)),
  'ap.cpl': { click: () => 'CPL couples the autopilot to the pilot\'s side (left arrow on the PFD). The trainer always flies from the left seat.' },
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
  // G3X PFD: the CDI button picks the navigation source (GPS = the flight plan, LOC1 = the ILS).
  'pfd.cdi': {
    click: (s) => {
      s.fgc.navSource = s.fgc.navSource === 'FMS' ? 'LOC1' : 'FMS';
      if (s.fgc.navSource === 'LOC1') {
        const app = approachOf(s.fms.act as FmsState['act']);
        const rw = app && findAirport(s.fms.act.dest!)?.runways.find((r) => r.id === app.runway);
        if (rw?.ils) s.fgc.crs1 = rw.ils.course;
        // NAV keeps flying the arrival and approach fixes; the localizer is captured when the aircraft comes onto it.
        if (s.fgc.lat === 'NAV') s.fgc.latArmed = 'LOC';
      } else if (s.fgc.lat === 'LOC' || s.fgc.latArmed === 'LOC') {
        s.fgc.latArmed = null;
        if (s.fgc.lat === 'LOC') s.fgc.lat = 'ROL';
      }
    },
  },
  'elec.ext_pwr': { click: () => 'No ground power unit is connected here: the battery powers the start.' },
  'fuel.stby_l': { click: () => 'The standby fuel pumps stay OFF: the engine-driven boost pumps feed the engines. They are for a boost pump failure or crossfeed.' },
  'fuel.stby_r': { click: () => 'The standby fuel pumps stay OFF: the engine-driven boost pumps feed the engines. They are for a boost pump failure or crossfeed.' },
};

/** Puts the power levers where they hold the present speed at this climb rate. */
function trim(s: S, vs: number) {
  const ng = thrustFor(KINGAIR, s, vs);
  let v = IDLE;
  while (v < TO && leverNg(v) < ng) v = Math.round((v + 0.05) * 20) / 20;
  setLevers(s, v);
  for (const e of s.eng) if (e.running) e.n1 = leverNg(v);
}

const props = (s: S, rpm: number) => void (s.sys.turboprop!.prop = s.sys.turboprop!.prop.map(() => rpm));
const idleNg = (s: S) => (s.sys.turboprop!.cond.some((c) => c >= 2) ? KA_ENGINES.ng.highIdle : KA_ENGINES.ng.lowIdle);

export const KINGAIR: AircraftModel = {
  id: 'kingair',
  sys: SYSTEMS,
  actions: withSystemActions(ACTIONS, SYSTEMS),
  powerLeft: (s) => batteryOn(s),
  powerAvionics: (s) => avionicsOn(s),
  powerLamps: (s) => batteryOn(s),
  vspeeds(s) {
    const v = kaVspeeds(s);
    const vr = v.to?.vr ?? v.raw.vr;
    return {
      v1: v.to?.v1 ?? vr - 2,
      vr,
      v2: v.to?.v2 ?? vr + 11,
      vapp: v.app?.vapp ?? 112,
      toSet: !!v.to,
      appSet: !!v.app,
    };
  },
  wheelbase: 4.5,
  performance: {
    idleN1: 62,
    climbN1: 92,
    // Enough at the top to reach the FL350 ceiling at the lessons' 170 kt FLC climb (about 500 ft/min there).
    climb: [[0, 2600], [10000, 2100], [20000, 1400], [30000, 800], [35000, 750]],
    climbSpeed: (alt) => Math.min(160, 160 - (alt - 20000) * 0.002),
    glideSpeed: 135,
    glide: 11,
    extraDrag: (s) => (s.gear === 'DOWN' ? 0.4 : 0) + (s.flaps === 14 ? 0.2 : s.flaps === 35 ? 0.65 : 0),
    minSpeed: (s) => (s.flaps === 0 ? 100 : s.flaps === 14 ? 92 : 84),
    maxSpeed: 263,
  },
  pitchSpeed(s) {
    if (s.fgc.vert !== 'TO') return s.fgc.spd;
    const v = kaVspeeds(s as SimState);
    // Leave a knot above the V2 + 15 lesson gate. The pitch controller can
    // settle just below its target indefinitely on a high-elevation departure.
    return (v.to?.v2 ?? v.raw.v2) + (s.flaps === 0 ? 35 : 16);
  },
  groundForces(s, n1) {
    const running = s.eng.some((e) => e.running);
    const rev = running && s.levers.some((t) => t < IDLE);
    const above = Math.max(0, n1 - idleNg(s));
    const drive = !running ? 0 : rev ? -(0.6 + above * 0.06) : above * 0.12;
    return { drive: rev && s.flight.ias < 1 ? 0 : drive, brake: 0 };
  },
  speedLimits(s) {
    // No autothrottle: in a lesson somebody minds the limits (250 kt below 10,000 ft and VMO 263 kt,
    // 180 kt near the destination, the flap speeds, VAPP on the glideslope).
    const f = s.flight;
    const dest = s.fms.act.dest ? findAirport(s.fms.act.dest) : undefined;
    let min = s.flaps ? 100 : 120;
    let max = f.alt < 10000 ? 230 : 245;
    if (dest && distanceNm(f, dest) < 30 && f.alt < 10000) max = 180;
    if (s.flaps === 14 || s.fgc.lat === 'LOC') max = Math.min(max, 170);
    if (s.flaps === 35 || s.fgc.vert === 'GS') {
      // The floor stays below VAPP, so the power levers can bring the speed onto it.
      const vapp = kaVspeeds(s as SimState).app?.vapp ?? 112;
      max = Math.min(max, vapp);
      min = Math.min(min, Math.max(vapp - 10, KINGAIR.performance.minSpeed(s) + 5));
    }
    return [min, Math.max(min, max)];
  },
  touchdown() {},
  preset(d, id: PresetId, r: RouteInfo) {
    switch (id) {
      case 'climb':
        d.flaps = 0;
        setLevers(d, 3);
        props(d, 1600);
        break;
      case 'cruise':
        // Still climbing to the cruise level, at a turboprop's climb speed.
        d.flaps = 0;
        setLevers(d, 3);
        props(d, 1600);
        d.fgc.yd = true;
        d.flight.ias = 170;
        d.fgc.spd = 170;
        break;
      case 'descent':
        setLevers(d, 2);
        props(d, 1500);
        d.fgc.yd = true;
        d.fgc.spd = 200;
        break;
      case 'tod':
        props(d, 1500);
        trim(d, 0);
        d.fgc.yd = true;
        d.fgc.spd = 200;
        break;
      case 'approach':
        d.flaps = 0;
        props(d, 1600);
        trim(d, 0);
        d.fgc.yd = true;
        d.fgc.navSource = 'FMS';
        break;
      case 'final':
        d.flaps = 35;
        props(d, 1700);
        trim(d, -640);
        d.fgc.yd = true;
        d.fgc.navSource = 'LOC1';
        d.fgc.crs1 = r.ils.course;
        break;
      case 'rollout':
        setLevers(d, IDLE);
        break;
    }
  },
  tripFuelLb(r) {
    if (r.handmade) return 2400;
    return clamp(Math.round((1200 + r.distanceNm * 3.2) / 100) * 100, 1400, 3600);
  },
  burnScale: 0.7,
};

/** The generators are on line (for the displays and lamps). */
export const gensOnline = (s: SimState) => [genOnline(s, 0), genOnline(s, 1)];
