/**
 * Cessna Citation CJ4 model: cockpit control actions, engines, speeds. Approximate EXAMPLE values,
 * not CJ4 performance data.
 */
import { cabin } from '../../systems/cabin';
import { approachOf, planLegs } from '../../fms/plan';
import { landingSpeeds, takeoffSpeeds, type PerfTables } from '../../fms/perf';
import type { FmsState } from '../../fms/types';
import { wtOf, wtWeights } from './cdu';
import { bearingDeg, distanceNm, findAirport } from '../../sim/navdb';
import { type RouteInfo } from '../../sim/route';
import type { AircraftModel, PresetId } from '../../sim/model';
import { buildSystems, withSystemActions, type SystemModule } from '../../systems';
import { batteryOn, avionicsOn, batterySwitch } from '../../systems/power';
import { movingMap, zoomMap, type MapSettings } from '../../systems/map';
import { navMessage } from '../../sim/lnav';
import { nextDetent, stickAction, thrustFor } from '../../sim/flying';
import {
  approach,
  clamp,
  leverOf,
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

const overlay = (k: 'airports' | 'data'): ControlAction => ({ click: (s) => void (s.sys.map![k] = !s.sys.map![k]) });

/** The MFD map: RANGE knob (turn; push the centre = automatic) and FRMT button on the display control panel. */
export const CJ4_MAP: MapSettings = {
  ranges: [5, 10, 25, 50, 100, 200, 300],
  formats: ['ARC', 'ROSE', 'PLAN'],
  initial: { range: 0, format: 0 },
  autoRange: true,
  overlays: true,
  rangeControl: 'dcp.range',
  formatControl: 'dcp.frmt',
  formatCycles: true,
};

export const CJ4_DETENT_N1 = [24, 85, 90, 95];
/** N1 for a lever position; between two detents it changes evenly. */
export function leverN1(v: number) {
  const i = Math.min(Math.floor(v), 2);
  return CJ4_DETENT_N1[i] + (CJ4_DETENT_N1[i + 1] - CJ4_DETENT_N1[i]) * (v - i);
}
const FLAP_STEPS = [0, 15, 35] as const;

/** Indicated speed (kt) of the climb Mach (about M 0.64) at this altitude: a straight-line fit, not air data. */
export const cj4ClimbMachKt = (alt: number) => 250 - Math.max(0, alt - 29000) * 0.005;

/** EXAMPLE speeds from a made-up linear fit (weights in lb), NOT CJ4 performance data: see src/fms/perf.ts. */
export const CJ4_PERF: PerfTables = {
  takeoff: { v1: { ref: 12000, at: 92, per: 0.0034 }, vr: 4, v2: 13, vt: 140 },
  landing: { vls: { ref: 11000, at: 96, per: 0.004 }, vapp: 5 },
  trip: [400, 4.5],
};

export function cj4Vspeeds(s: SimState) {
  const w = wtWeights(s.fms, s.flight.fuelLb, CJ4_PERF);
  const wt = wtOf(s.fms);
  return {
    to: wt.toSent ? takeoffSpeeds(CJ4_PERF, w.gwt) : null,
    app: wt.appSent ? landingSpeeds(CJ4_PERF, w.lw) : null,
    vrRaw: takeoffSpeeds(CJ4_PERF, w.gwt).vr,
  };
}

const throttle = (i: 0 | 1): ControlAction => ({
  click: (s) => {
    s.levers[i] = nextDetent(s.levers[i], 1, 0, 3);
  },
  rclick: (s) => {
    s.levers[i] = nextDetent(s.levers[i], -1, 0, 3);
  },
  wheel: (s, a) => {
    s.levers[i] = a.shift ? clamp(Math.round((s.levers[i] + (a.dir ?? 1) * 0.1) * 20) / 20, 0, 3) : nextDetent(s.levers[i], a.dir ?? 1, 0, 3);
  },
});

function startEngine(s: S, i: 0 | 1): string | void {
  if (!batteryOn(s)) return 'No electrical power: turn the BATTERY on first.';
  const e = s.eng[i];
  if (e.running) return 'That engine is already running.';
  e.starting = true;
}

/** Two FADEC turbofans with RUN / STOP, START and IGNITION buttons (starter, then fuel at 9 % N2). */
function cj4Engines(): SystemModule {
  return {
    name: 'CJ4 engines',
    actions: {
      'eng.run_l': onOff((s) => s.eng[0].runStop, (s, v) => (s.eng[0].runStop = v)),
      'eng.run_r': onOff((s) => s.eng[1].runStop, (s, v) => (s.eng[1].runStop = v)),
      'eng.start_l': { click: (s) => startEngine(s, 0) },
      'eng.start_r': { click: (s) => startEngine(s, 1) },
      'eng.ign_l': onOff((s) => s.eng[0].ign, (s, v) => (s.eng[0].ign = v)),
      'eng.ign_r': onOff((s) => s.eng[1].ign, (s, v) => (s.eng[1].ign = v)),
    },
    tick(s, dt) {
      s.eng.forEach((e, i) => {
        const thrN1 = leverN1(leverOf(s, i));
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
      s.lights.wing = false;
    },
  };
}

/** The CJ4's systems, in tick order. */
const SYSTEMS = buildSystems([
  batterySwitch(),
  cj4Engines(),
  movingMap(CJ4_MAP),
  cabin({ pushSigns: true, brightness: { 'brt.pfd1': ['pfd1'], 'brt.pfd2': ['pfd2'], 'brt.mfd1': ['mfd1'], 'brt.mfd2': ['mfd2'] } }),
]);

const flapIndex = (v: number) => Math.max(0, FLAP_STEPS.indexOf(v as 0 | 15 | 35));

const ACTIONS: Record<string, ControlAction> = {
  'lights.beacon': onOff((s) => s.lights.beacon, (s, v) => (s.lights.beacon = v)),
  'lights.nav': onOff((s) => s.lights.nav, (s, v) => (s.lights.nav = v)),
  'lights.taxi': onOff((s) => s.lights.taxi, (s, v) => (s.lights.taxi = v)),
  'lights.logo': onOff((s) => s.lights.logo, (s, v) => (s.lights.logo = v)),
  strobe_lights: onOff((s) => s.lights.strobe, (s, v) => (s.lights.strobe = v)),
  landing_lights: onOff((s) => s.lights.landing, (s, v) => (s.lights.landing = v)),
  'lights.seatbelt': onOff((s) => s.lights.seatbelt, (s, v) => (s.lights.seatbelt = v)),
  'ice.pitot_l': onOff((s) => s.pitot[0], (s, v) => (s.pitot[0] = v)),
  'ice.pitot_r': onOff((s) => s.pitot[1], (s, v) => (s.pitot[1] = v)),
  throttle_l: throttle(0),
  throttle_r: throttle(1),
  flaps_lever: {
    click: (s) => {
      s.flaps = FLAP_STEPS[Math.min(flapIndex(s.flaps) + 1, 2)];
    },
    rclick: (s) => {
      s.flaps = FLAP_STEPS[Math.max(flapIndex(s.flaps) - 1, 0)];
    },
    wheel: (s, a) => {
      s.flaps = FLAP_STEPS[clamp(flapIndex(s.flaps) - (a.dir ?? 1), 0, 2)];
    },
  },
  // Left-click: lever UP; right-click: lever DOWN (the trainer's rule for levers).
  gear_lever: {
    click: (s) => {
      if (s.gear === 'UP') return 'The gear lever is already UP: right-click to put the gear down.';
      if (s.flight.onGround) return 'The gear lever is locked down on the ground (squat switch).';
      s.gear = 'UP';
    },
    rclick: (s) => {
      if (s.gear === 'DOWN') return 'The gear lever is already DOWN: left-click to raise the gear.';
      s.gear = 'DOWN';
    },
  },
  parking_brake: onOff((s) => s.parkBrake, (s, v) => (s.parkBrake = v)),
  speedbrake: onOff((s) => s.speedbrake, (s, v) => (s.speedbrake = v)),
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
      if (s.fgc.navSource !== 'LOC1') return 'APPR (ILS) needs the NAV source on LOC1 (FMS approaches are not simulated in this trainer).';
      fdOn(s);
      s.fgc.appr = true;
      if (s.fgc.lat !== 'LOC') s.fgc.latArmed = 'LOC';
      if (!s.fgc.vertArmed.includes('GS')) s.fgc.vertArmed.push('GS');
    },
  },
  'ap.bank': latch((s) => s.fgc.bank, (s, v) => (s.fgc.bank = v)),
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
  // MFD map
  'ccp.zoom': {
    click: (s) => zoomMap(s, -1),
    rclick: (s) => zoomMap(s, 1),
    wheel: (s, a) => zoomMap(s, -(a.dir ?? 1)),
  },
  'ccp.navdata': overlay('airports'),
  'ccp.database': overlay('data'),
  'dcp.radar': { click: () => 'There is no weather in this trainer, so the radar has nothing to show. Use the RANGE knob and FRMT for the map.' },
  'dcp.terrwx': { click: () => 'TERR/WX: terrain and weather are not simulated on the map. Use the RANGE knob and FRMT for the map.' },
  'dcp.tfc': { click: () => 'TFC: there is no other traffic in this trainer, so the map has none to show. Use the RANGE knob and FRMT for the map.' },
  'dcp.nav': {
    click: (s) => {
      s.fgc.navSource = s.fgc.navSource === 'FMS' ? 'LOC1' : 'FMS';
      if (s.fgc.navSource === 'LOC1') {
        const app = approachOf(s.fms.act as FmsState['act']);
        const rw = app && findAirport(s.fms.act.dest!)?.runways.find((r) => r.id === app.runway);
        if (rw?.ils) s.fgc.crs1 = rw.ils.course;
        // NAV keeps flying the arrival and approach fixes; the localizer is captured when the aircraft comes
        // onto it. (Dropping to ROL here left a continuous flight wings level, miles off the final course.)
        if (s.fgc.lat === 'NAV') s.fgc.latArmed = 'LOC';
      } else if (s.fgc.lat === 'LOC' || s.fgc.latArmed === 'LOC') {
        s.fgc.latArmed = null;
        if (s.fgc.lat === 'LOC') s.fgc.lat = 'ROL';
      }
    },
  },
};

/** Puts the throttles where they hold the present speed at this climb rate. */
function trim(s: S, vs: number) {
  const n1 = thrustFor(CJ4, s, vs);
  let v = 0;
  while (v < 3 && leverN1(v) < n1) v = Math.round((v + 0.05) * 20) / 20;
  setLevers(s, v);
  for (const e of s.eng) if (e.running) e.n1 = leverN1(v);
}

export const CJ4: AircraftModel = {
  id: 'cj4',
  sys: SYSTEMS,
  actions: withSystemActions(ACTIONS, SYSTEMS),
  powerLeft: (s) => batteryOn(s),
  powerAvionics: (s) => avionicsOn(s),
  powerLamps: (s) => batteryOn(s),
  vspeeds(s) {
    const v = cj4Vspeeds(s);
    const vr = v.to?.vr ?? v.vrRaw;
    return {
      v1: v.to?.v1 ?? vr - 4,
      vr,
      v2: v.to?.v2 ?? vr + 9,
      vapp: v.app?.vapp ?? 125,
      toSet: !!v.to,
      appSet: !!v.app,
    };
  },
  wheelbase: 6.7,
  performance: {
    idleN1: 24,
    climbN1: 90,
    climb: [[0, 3400], [10000, 3000], [20000, 2300], [30000, 1500], [40000, 700], [45000, 250]],
    climbSpeed: (alt) => Math.min(230, 230 - (alt - 30000) * 0.003),
    glideSpeed: 160,
    glide: 14,
    extraDrag: (s) => (s.gear === 'DOWN' ? 0.45 : 0) + (s.flaps === 15 ? 0.2 : s.flaps === 35 ? 0.6 : 0) + (s.speedbrake ? 0.8 : 0),
    minSpeed: (s) => (s.flaps === 0 ? 108 : s.flaps === 15 ? 97 : 88),
    maxSpeed: 305,
  },
  pitchSpeed(s) {
    // Up high a climb holds Mach 0.64 rather than the knots on the bug (the WT CJ4 climbs at 240 kt / M 0.64):
    // about 250 kt at FL290, 195 kt at FL400. Without it the climb dies in the high thirties at 250 kt.
    if (s.fgc.vert === 'FLC' && s.fgc.altSel > s.flight.alt) return Math.min(s.fgc.spd, cj4ClimbMachKt(s.flight.alt));
    if (s.fgc.vert !== 'TO') return s.fgc.spd;
    const v = cj4Vspeeds(s as SimState);
    return (v.to?.v2 ?? v.vrRaw + 9) + 20 + (s.flaps === 0 ? 30 : 0);
  },
  groundForces(s, n1) {
    const running = s.eng.some((e) => e.running);
    return { drive: running ? Math.max(0, n1 - 24) * 0.066 : 0, brake: s.speedbrake && s.flight.ias > 20 ? 3 : 0 };
  },
  speedLimits(s) {
    // There is no autothrottle. In a lesson somebody still minds the limits: 250 kt below 10,000 ft,
    // 200 kt near the destination, flap speeds, and VAPP on the glideslope.
    const f = s.flight;
    const dest = s.fms.act.dest ? findAirport(s.fms.act.dest) : undefined;
    let min = s.flaps ? 110 : 140;
    let max = f.alt < 10000 ? 250 : 305;
    if (dest && distanceNm(f, dest) < 30 && f.alt < 10000) max = 200;
    if (s.flaps === 15 || s.fgc.lat === 'LOC') max = Math.min(max, 180);
    if (s.flaps === 35 || s.fgc.vert === 'GS') {
      // The floor stays below VAPP, so the throttles can bring the speed onto it (a 110 kt floor held it above).
      const vapp = cj4Vspeeds(s as SimState).app?.vapp ?? 125;
      max = Math.min(max, vapp);
      min = Math.min(min, Math.max(vapp - 10, CJ4.performance.minSpeed(s) + 5));
    }
    return [min, Math.max(min, max)];
  },
  touchdown() {},
  preset(d, id: PresetId, r: RouteInfo) {
    switch (id) {
      case 'climb':
        d.flaps = 0;
        setLevers(d, 2);
        break;
      case 'cruise':
        d.flaps = 0;
        setLevers(d, 2);
        d.fgc.yd = true;
        d.fgc.spd = 250;
        break;
      case 'descent':
        setLevers(d, 1);
        d.fgc.yd = true;
        d.fgc.spd = 250;
        break;
      case 'tod':
        trim(d, 0);
        d.fgc.yd = true;
        d.fgc.spd = 250;
        break;
      case 'approach':
        setLevers(d, 1);
        d.flaps = 0;
        d.fgc.yd = true;
        d.fgc.navSource = 'FMS';
        break;
      case 'final':
        d.flaps = 35;
        trim(d, -640);
        d.fgc.yd = true;
        d.fgc.navSource = 'LOC1';
        d.fgc.crs1 = r.ils.course;
        break;
      case 'rollout':
        setLevers(d, 0);
        break;
    }
  },
  tripFuelLb(r) {
    if (r.handmade) return 3400;
    return clamp(Math.round((2400 + r.distanceNm * 5) / 100) * 100, 2000, 5800);
  },
  burnScale: 1,
};
