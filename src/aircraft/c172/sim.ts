import { movingMap } from '../../systems/map';
import { buildSystems, withSystemActions } from '../../systems';
import { cabin } from '../../systems/cabin';
import { planLegs } from '../../fms/plan';
import type { PerfTables } from '../../fms/perf';
import type { CduKey } from '../../fms/types';
import { pressFms } from '../../fms/unit';
import { nextDetent, thrustFor } from '../../sim/flying';
import type { AircraftModel } from '../../sim/model';
import { fmsContext } from '../../sim/sim';
import { clamp, fdOn, onOff, setLat, setLevers, setVert, wrap360, type ControlAction, type S } from '../../sim/state';
import { mainBus, mfdPower, pfdPower, pistonSystems } from './systems';

const sys = buildSystems([
  pistonSystems,
  movingMap({
    ranges: [1, 2, 5, 10, 20, 50, 100, 200],
    formats: ['NORTH UP', 'HDG UP'],
    initial: { range: 10, format: 0 },
    rangeControl: 'mfd.range',
    formatControl: 'mfd.orientation',
    formatCycles: true,
    autoRange: false,
    overlays: false,
  }),
  cabin({ brightness: { 'lights.avionics': ['pfd1', 'mfd1'] } }),
]);

// Example trainer values, including VR/VX and an approach reference.
export const C172_PERF: PerfTables = {
  takeoff: { v1: { ref: 2400, at: 55, per: 0 }, vr: 0, v2: 7 },
  landing: { vls: { ref: 2400, at: 60, per: 0 }, vapp: 5 },
  trip: [12, 0.48],
};

const turnFms = (up: CduKey, down: CduKey): ControlAction => ({
  wheel(s, a) { s.fms = pressFms(s.fms, (a.dir ?? 1) > 0 ? up : down, fmsContext(s)); },
});

function tune(radio: 'com' | 'nav', increment: number): ControlAction {
  return {
    wheel(s, a) {
      if (!pfdPower(s) && !mfdPower(s)) return;
      const g = s.fms.g1000!;
      const field = radio === 'com' ? 'comStandby' : 'navStandby';
      const min = radio === 'com' ? 118000 : 10800;
      const width = radio === 'com' ? 19000 : 1000;
      g[field] = min + (g[field] - min + width + (a.dir ?? 1) * increment) % width;
    },
  };
}

function swap(radio: 'com' | 'nav'): ControlAction {
  return {
    click(s) {
      if (!pfdPower(s) && !mfdPower(s)) return;
      const g = s.fms.g1000!;
      if (radio === 'nav') {
        const old = Math.round(Number(s.fms.nav1) * 100);
        s.fms.nav1 = (g.navStandby / 100).toFixed(2);
        g.navStandby = old >= 10800 && old < 11800 ? old : 11000;
      } else {
        const old = Math.round(Number(s.fms.com1) * 1000);
        s.fms.com1 = (g.comStandby / 1000).toFixed(3);
        g.comStandby = old >= 118000 && old < 137000 ? old : 121500;
      }
    },
  };
}

function apButton(action: (s: S) => string | void): ControlAction {
  return { click: (s) => pfdPower(s) ? action(s) : 'The PFD needs electrical power.' };
}

function nudge(s: S, dir: number) {
  if (!pfdPower(s)) return;
  if (s.fgc.vert === 'FLC') s.fgc.spd = clamp(s.fgc.spd + dir, 60, 145);
  if (s.fgc.vert === 'VS') s.fgc.vsTarget = clamp(s.fgc.vsTarget + dir * 100, -1500, 1500);
}

const controls: Record<string, ControlAction> = {
  throttle_l: {
    click: (s) => { s.levers[0] = nextDetent(s.levers[0], 1, 0, 3); },
    rclick: (s) => { s.levers[0] = nextDetent(s.levers[0], -1, 0, 3); },
    wheel(s, a) {
      s.levers[0] = a.shift ? clamp(Math.round((s.levers[0] + (a.dir ?? 1) * 0.1) * 10) / 10, 0, 3) : nextDetent(s.levers[0], a.dir ?? 1, 0, 3);
    },
  },
  parking_brake: onOff((s) => s.parkBrake, (s, v) => { s.parkBrake = v; }),
  flaps_lever: {
    click: (s) => { if (mainBus(s)) s.flaps = clamp(s.flaps + 10, 0, 30); },
    rclick: (s) => { if (mainBus(s)) s.flaps = clamp(s.flaps - 10, 0, 30); },
    wheel: (s, a) => { if (mainBus(s)) s.flaps = clamp(s.flaps - (a.dir ?? 1) * 10, 0, 30); },
  },
  trim_switch: { click: (s) => { s.trim = 'TO'; } },
  yoke_hider_l: { click: (s) => { s.yokeHidden[0] = !s.yokeHidden[0]; } },
  yoke_hider_r: { click: (s) => { s.yokeHidden[1] = !s.yokeHidden[1]; } },
  ...Object.fromEntries((['beacon', 'nav', 'taxi', 'landing', 'strobe'] as const).map((light) => [
    `lights.${light}`, onOff((s) => s.lights[light], (s, v) => { s.lights[light] = v; }),
  ])),
  'ice.pitot': onOff((s) => s.pitot[0], (s, v) => { s.pitot[0] = v; }),
  'g1000.inner': turnFms('INNER_UP', 'INNER_DOWN'),
  'g1000.outer': turnFms('OUTER_UP', 'OUTER_DOWN'),
  'radio.nav_mhz': tune('nav', 100),
  'radio.nav_khz': tune('nav', 5),
  'radio.com_mhz': tune('com', 1000),
  'radio.com_khz': tune('com', 25),
  'radio.nav_swap': swap('nav'),
  'radio.com_swap': swap('com'),
  hdg_knob: {
    click: (s) => { s.fgc.hdgBug = wrap360(Math.round(s.flight.hdg)); },
    wheel: (s, a) => { s.fgc.hdgBug = wrap360(s.fgc.hdgBug + (a.dir ?? 1) * (a.fast ? 10 : 1)); },
  },
  'ap.alt_knob': {
    wheel: (s, a) => { s.fgc.altSel = clamp(s.fgc.altSel + (a.dir ?? 1) * (a.fast || /Thousand/.test(a.node) ? 1000 : 100), 0, 18000); },
  },
  'ap.baro_knob': {
    click: (s) => { s.fgc.baroStd = true; },
    wheel(s, a) {
      s.fgc.baroStd = false;
      s.fgc.baro = clamp(Math.round(s.fgc.baro * 100 + (a.dir ?? 1)) / 100, 27, 32);
    },
  },
  'ap.crs1_knob': {
    wheel: (s, a) => { s.fgc.crs1 = wrap360(s.fgc.crs1 + (a.dir ?? 1) * (a.fast ? 10 : 1)); },
  },
  'pfd.nav_src': apButton((s) => {
    s.fgc.navSource = s.fgc.navSource === 'FMS' ? 'LOC1' : 'FMS';
    if (s.fgc.lat === 'NAV' || s.fgc.lat === 'LOC') setLat(s, 'ROL');
    s.fgc.latArmed = null;
  }),
  'ap.fd1': apButton((s) => {
    s.fgc.fd = !s.fgc.fd;
    if (!s.fgc.fd) s.fgc.ap = false;
  }),
  'ap.hdg': apButton((s) => setLat(s, s.fgc.lat === 'HDG' ? 'ROL' : 'HDG')),
  'ap.nav': apButton((s) => {
    if (s.fgc.navSource === 'LOC1') {
      fdOn(s);
      s.fgc.latArmed = s.fgc.latArmed === 'LOC' ? null : 'LOC';
    } else if (planLegs(s.fms.act).length < 2) return 'Enter an active flight plan or select Direct-To.';
    else setLat(s, s.fgc.lat === 'NAV' ? 'ROL' : 'NAV');
  }),
  'ap.alt': apButton((s) => setVert(s, 'ALT')),
  'ap.flc': apButton((s) => {
    setVert(s, s.fgc.vert === 'FLC' ? 'PIT' : 'FLC');
    if (s.fgc.vert === 'FLC') s.fgc.spd = clamp(s.fgc.spd, 60, 145);
  }),
  'ap.vs': apButton((s) => setVert(s, s.fgc.vert === 'VS' ? 'PIT' : 'VS')),
  'ap.vs_up': apButton((s) => nudge(s, s.fgc.vert === 'FLC' ? -1 : 1)),
  'ap.vs_down': apButton((s) => nudge(s, s.fgc.vert === 'FLC' ? 1 : -1)),
  'ap.vnav': apButton((s) => { fdOn(s); s.fgc.vnav = !s.fgc.vnav; }),
  'ap.appr': apButton((s) => {
    if (s.fgc.navSource !== 'LOC1') return 'Select LOC with the CDI softkey for this ILS.';
    fdOn(s);
    s.fgc.appr = !s.fgc.appr;
    s.fgc.latArmed = s.fgc.appr ? 'LOC' : null;
    s.fgc.vertArmed = s.fgc.appr ? ['GS'] : [];
    if (!s.fgc.appr && s.fgc.lat === 'LOC') setLat(s, 'ROL');
    if (!s.fgc.appr && s.fgc.vert === 'GS') setVert(s, 'ALT');
  }),
  'ap.ap_engage': apButton((s) => {
    if (s.flight.onGround) return 'Engage the autopilot airborne.';
    s.fgc.ap = !s.fgc.ap;
    if (s.fgc.ap) fdOn(s);
    else s.fgc.apDiscAt = s.t;
  }),
  'ap.ap_disc': {
    click(s) {
      if (s.fgc.ap) s.fgc.apDiscAt = s.t;
      s.fgc.ap = false;
    },
  },
};

export const C172: AircraftModel = {
  id: 'c172',
  sys,
  actions: withSystemActions(controls, sys),
  powerLeft: pfdPower,
  powerAvionics: mfdPower,
  powerLamps: mainBus,
  vspeeds: (s) => ({ v1: 55, vr: 55, v2: 62, vapp: 65, toSet: !!s.fms.g1000?.speedBugs, appSet: !!s.fms.g1000?.speedBugs }),
  wheelbase: 1.66,
  performance: {
    idleN1: 5,
    climbN1: 100,
    climb: [[0, 790], [5000, 550], [10000, 300], [14000, 80], [16000, 0]],
    climbSpeed: () => 76,
    glideSpeed: 68,
    glide: 9,
    extraDrag: (s) => s.flaps * 0.017,
    minSpeed: (s) => 49 - s.flaps * 0.3,
    airspeedFloor: 35,
    maxSpeed: 163,
  },
  pitchSpeed: (s) => s.fgc.vert === 'TO' ? 76 : s.fgc.spd,
  groundForces: (s, n1) => ({ drive: s.eng[0].running ? 3.2 * Math.sqrt(Math.max(0, n1 - 5) / 95) : 0, brake: 0 }),
  speedLimits: (s) => [s.flaps ? 55 : 61, s.flaps > 10 ? 85 : s.flaps ? 110 : 130],
  touchdown() {},
  preset(s, id, r) {
    s.gear = 'DOWN';
    const f = s.flight;
    switch (id) {
      case 'climb':
        s.flaps = 0;
        s.fgc.spd = 76;
        setLevers(s, 3);
        break;
      case 'cruise':
        f.ias = 103;
        f.vs = 400;
        s.fgc.spd = 90;
        setLevers(s, 3);
        break;
      case 'descent':
      case 'tod':
        f.ias = 90;
        s.fgc.spd = 90;
        setLevers(s, 3 * (thrustFor(C172, s, id === 'tod' ? 0 : -450) - 5) / 95);
        break;
      case 'approach':
        f.ias = 89;
        s.fgc.spd = 89;
        setLevers(s, 3 * (thrustFor(C172, s, 0) - 5) / 95);
        break;
      case 'final':
        s.flaps = 20;
        f.vs = -350;
        s.fgc.navSource = 'LOC1';
        s.fgc.crs1 = r.ils.course;
        setLevers(s, 3 * (thrustFor(C172, s, -350) - 5) / 95);
        break;
      case 'rollout':
        s.flaps = 0;
        setLevers(s, 0);
        break;
    }
  },
  tripFuelLb: (r) => clamp(Math.round(56 + r.distanceNm * 0.49), 85, 318),
  burnScale: 0.11,
};
