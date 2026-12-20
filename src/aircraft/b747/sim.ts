import { WT_CDU, pressWt, wtOf, wtWeights } from '../cj4/cdu';
import { CJ4 } from '../cj4/sim';
import { landingSpeeds, takeoffSpeeds, type PerfTables } from '../../fms/perf';
import { planLegs } from '../../fms/plan';
import type { FmsState } from '../../fms/types';
import { ilsGeometry } from '../../sim/geo';
import { lerp, nextDetent, thrustFor, thrustForSpeed } from '../../sim/flying';
import type { AircraftModel } from '../../sim/model';
import { approach, clamp, fdOn, leverOf, onOff, setLevers, setVert, type ControlAction, type S, type SimState } from '../../sim/state';
import { buildSystems, withSystemActions, type SystemModule } from '../../systems';
import { adirs } from '../../systems/adirs';
import { airConditioning } from '../../systems/air';
import { apu } from '../../systems/apu';
import { autobrake, autobrakeDecel } from '../../systems/autobrake';
import { cabin } from '../../systems/cabin';
import { movingMap, type MapSettings } from '../../systems/map';
import { acPower, dcPower, electrical } from '../../systems/power';
import { groundSpoilers } from '../../systems/spoilers';
import { B747_FLAPS } from './profile';

const ENGINES = [1, 2, 3, 4];
const THRUST: [number, number][] = [[0, 23], [1, 67], [2, 94], [3, 99]];
const LEVER = THRUST.map(([lever, n1]): [number, number] => [n1, lever]);

/** Illustrative trainer values. Weights and fuel are in pounds. */
export const B747_PERF: PerfTables = {
  takeoff: { v1: { ref: 650000, at: 143, per: 0.00009 }, vr: 5, v2: 12 },
  landing: { vls: { ref: 550000, at: 144, per: 0.00008 }, vapp: 5 },
  trip: [9000, 29],
};

export const B747_MAP: MapSettings = {
  ranges: [10, 20, 40, 80, 160, 320, 640], formats: ['ROSE', 'ARC', 'PLAN'],
  initial: { range: 40, format: 1 }, autoRange: false, overlays: true,
  rangeControl: 'efis.range', formatControl: 'efis.mode', formatCycles: false,
};

const engines: SystemModule = {
  name: 'Four GEnx turbofans',
  actions: Object.fromEntries(ENGINES.flatMap((n): [string, ControlAction][] => {
    const i = n - 1;
    return [
      [`reverse.${n}`, {
        click(s) {
          if (!s.flight.onGround || !s.eng[i].running || s.levers[i] !== 0)
            return 'Reverse thrust requires a running engine at idle on the ground.';
          s.sys.eicas!.reverse[i] = true;
        },
        rclick(s) { s.sys.eicas!.reverse[i] = false; },
      }],
      [`eng.fuel${n}`, onOff(s => s.eng[i].runStop, (s, v) => { s.eng[i].runStop = v; })],
      [`eng.start${n}`, {
        click(s) {
          if (!dcPower(s) || !(s.sys.apu?.bleed && s.sys.apu.avail || s.eng.some(e => e.running)))
            return 'Supply electrical power and APU or engine bleed air before starting.';
          if (!s.eng[i].running) s.eng[i].starting = true;
        },
        rclick(s) { s.eng[i].starting = false; },
      }],
      [`throttle.${n}`, {
        click(s) { s.levers[i] = nextDetent(s.levers[i], 1, 0, 3); },
        rclick(s) { s.levers[i] = nextDetent(s.levers[i], -1, 0, 3); },
        wheel(s, a) {
          const dir = a.dir ?? 1;
          s.levers[i] = a.shift ? clamp(s.levers[i] + dir * 0.1, 0, 3) : nextDetent(s.levers[i], dir, 0, 3);
        },
      }],
    ];
  })),
  tick(s, dt) {
    if (!s.flight.onGround && s.fgc.vert === 'TO' && s.flight.agl >= 400 && s.fgc.latArmed === 'NAV') {
      s.fgc.lat = 'NAV';
      s.fgc.latArmed = null;
    }
    if (!s.flight.onGround && s.fgc.athr === 'ACTIVE') {
      const n1 = s.fgc.vert === 'FLC'
        ? s.fgc.altSel > s.flight.alt ? 94 : 23
        : thrustForSpeed(B747, s, s.fgc.spd);
      setLevers(s, lerp(LEVER, n1));
    }
    s.eng.forEach((e, i) => {
      if (!s.flight.onGround || !e.running || s.levers[i] > 0) s.sys.eicas!.reverse[i] = false;
      if (e.starting) {
        const fueled = e.runStop && e.n2 >= 18;
        e.n2 = approach(e.n2, fueled ? 58 : 24, dt * 3.4);
        e.n1 = e.n2 * 23 / 58;
        e.itt = approach(e.itt, fueled ? 620 : 15, dt * 65);
        if (fueled && e.n2 >= 58) {
          e.running = true;
          e.starting = false;
        }
      } else if (e.running && e.runStop) {
        e.n1 = approach(e.n1, s.sys.eicas!.reverse[i] ? 53 : lerp(THRUST, leverOf(s, i)), dt * 12);
        e.n2 = approach(e.n2, 58 + (e.n1 - 23) * 0.55, dt * 8);
        e.itt = approach(e.itt, 440 + (e.n1 - 23) * 4.5, dt * 40);
      } else {
        e.running = false;
        e.n1 = approach(e.n1, 0, dt * 4);
        e.n2 = approach(e.n2, 0, dt * 4);
        e.itt = approach(e.itt, 15, dt * 16);
      }
    });
  },
};

const SYSTEMS = buildSystems([
  electrical({ batteries: ['elec.battery'], generators: ENGINES.map(n => `elec.gen${n}`) }),
  apu({ powered: dcPower, noPower: 'Switch on the battery before starting the APU.' }),
  adirs({ controls: ['irs.l', 'irs.c', 'irs.r'], powered: acPower, alignS: 25 }),
  engines,
  airConditioning(['air.pack1', 'air.pack2', 'air.pack3']),
  groundSpoilers(),
  autobrake({ names: ['', '1', '2', '3', '4', 'MAX AUTO'], decel: [0, 2, 3, 4, 5, 7], landing: 2, selector: 'autobrake' }),
  movingMap(B747_MAP),
  {
    name: 'Lower EICAS',
    key: 'eicas',
    init: () => ({ page: 'ENG', reverse: ENGINES.map(() => false) }),
    actions: {
      'eicas.eng': { click: s => { s.sys.eicas!.page = 'ENG'; } },
      'eicas.elec': { click: s => { s.sys.eicas!.page = 'ELEC'; } },
      'eicas.fuel': { click: s => { s.sys.eicas!.page = 'FUEL'; } },
      'eicas.gear': { click: s => { s.sys.eicas!.page = 'GEAR'; } },
    },
  },
  cabin({ brightness: { 'brt.ewd': ['ewd'], 'brt.sd': ['sd'] } }),
]);

function turnFlaps(s: S, dir: number) {
  s.flaps = B747_FLAPS[clamp(B747_FLAPS.indexOf(s.flaps) + dir, 0, B747_FLAPS.length - 1)];
}

const ACTIONS: Record<string, ControlAction> = {
  'apu.selector': {
    click(s, a) { return SYSTEMS.actions[s.sys.apu?.master ? 'apu.start' : 'apu.master'].click?.(s, a); },
    rclick(s, a) { return SYSTEMS.actions['apu.master'].rclick?.(s, a); },
  },
  'flaps_lever': { click: s => turnFlaps(s, 1), rclick: s => turnFlaps(s, -1), wheel: (s, a) => turnFlaps(s, -(a.dir ?? 1)) },
  'lights.wing': onOff(s => s.lights.wing, (s, v) => { s.lights.wing = v; }),
  'ap.lnav': {
    click(s) {
      if (planLegs(s.fms.act as FmsState['act']).length < 2) return 'Activate a route before selecting LNAV.';
      fdOn(s);
      if (s.flight.onGround) s.fgc.latArmed = 'NAV';
      else {
        s.fgc.lat = 'NAV';
        s.fgc.latArmed = null;
      }
    },
  },
  'ap.appr': {
    click(s, a) {
      const ils = ilsGeometry(s as SimState);
      if (!ils?.freqOk) return 'Select an ILS arrival and tune its frequency before selecting APP.';
      s.fgc.navSource = 'LOC1';
      s.fgc.ls = true;
      return CJ4.actions['ap.appr'].click?.(s, a);
    },
  },
  'ap.at_arm': { click(s) { s.fgc.athr = s.fgc.athr === 'OFF' ? 'ARMED' : 'OFF'; } },
  'ap.spd': {
    click(s) {
      if (s.fgc.athr === 'OFF') return 'Set the A/T ARM switch first.';
      if (!s.flight.onGround) s.fgc.athr = 'ACTIVE';
    },
  },
  'ap.toga': {
    click(s) {
      if (s.fgc.athr === 'OFF') return 'Set the A/T ARM switch first.';
      setLevers(s, 3);
      fdOn(s);
      if (s.flight.onGround) Object.assign(s.fgc, { lat: 'TO', vert: 'TO' });
      else {
        s.fgc.athr = 'ACTIVE';
        setVert(s, 'FLC');
      }
    },
  },
  ...Object.fromEntries([
    'parking_brake', 'gear_lever', 'yoke', 'trim_switch', 'lights.nav', 'lights.beacon', 'lights.taxi',
    'lights.logo', 'lights.seatbelt', 'landing_lights', 'strobe_lights', 'ap.fd1', 'ap.hdg',
    'hdg_knob', 'ap.alt_knob', 'ap.alt', 'ap.flc', 'ap.speed_knob', 'ap.vs', 'ap.vs_wheel',
    'ap.vnav', 'ap.ap_engage', 'ap.ap_disc', 'ap.baro_knob', 'ccp.zoom', 'ccp.navdata', 'ccp.database',
  ].map(id => [id, CJ4.actions[id]])),
};

export function speeds(s: SimState) {
  const w = wtWeights(s.fms, s.flight.fuelLb, B747_PERF);
  return {
    ...takeoffSpeeds(B747_PERF, clamp(w.gwt, 500000, 987000)),
    vapp: landingSpeeds(B747_PERF, clamp(w.lw, 490000, 760000)).vapp,
    toSet: wtOf(s.fms).toSent,
    appSet: wtOf(s.fms).appSent,
  };
}

export const B747: AircraftModel = {
  id: 'b747',
  sys: SYSTEMS,
  actions: withSystemActions(ACTIONS, SYSTEMS),
  powerLeft: acPower,
  powerAvionics: acPower,
  powerLamps: dcPower,
  vspeeds: speeds,
  wheelbase: 25.6,
  performance: {
    idleN1: 23, climbN1: 94,
    climb: [[0, 3000], [10000, 2320], [20000, 1600], [30000, 910], [35000, 540], [43000, 100]],
    climbSpeed: alt => alt < 10000 ? 245 : Math.min(290, 290 - (alt - 31000) * 0.003),
    climbFactor: s => clamp(680000 / wtWeights(s.fms as FmsState, s.flight.fuelLb, B747_PERF).gwt, 0.68, 1.15),
    glideSpeed: 230, glide: 17,
    extraDrag: s => (s.gear === 'DOWN' ? 0.28 : 0) + s.flaps * 0.017 + (s.speedbrake ? 0.65 : 0),
    minSpeed: s => s.flaps === 0 ? 157 : lerp([[1, 150], [5, 140], [10, 133], [30, 118]], s.flaps),
    maxSpeed: 365,
  },
  pitchSpeed(s) {
    return s.fgc.vert === 'TO' ? speeds(s as SimState).v2 + 22 : s.fgc.spd;
  },
  groundForces(s, n1) {
    const forward = s.eng.reduce((total, e, i) => total + (e.running && !s.sys.eicas?.reverse[i] ? Math.max(0, e.n1 - 23) : 0), 0);
    const reversers = s.eng.filter((e, i) => e.running && s.sys.eicas?.reverse[i]).length;
    const drive = (reversers ? forward / s.eng.length : Math.max(0, n1 - 23)) * 0.065 - reversers * 0.65;
    return { drive, brake: s.sys.spoilers?.up ? 2 + autobrakeDecel(s) : 0 };
  },
  speedLimits(s) {
    const min = B747.performance.minSpeed(s);
    const flapMax = [365, 280, 260, 240, 220, 195, 180][B747_FLAPS.indexOf(s.flaps)] ?? 250;
    return [min, Math.min(flapMax, s.fgc.vert === 'GS' ? speeds(s as SimState).vapp : s.flight.alt < 10000 ? 250 : 330)];
  },
  athrNote: s => s.fgc.vert === 'FLC' ? 'A/T commands climb or idle thrust in FLCH' : 'A/T holds the MCP speed',
  touchdown(s) { s.fgc.athr = 'OFF'; },
  preset(s, id, r) {
    if (id === 'gate') return;
    s.sys.eicas!.reverse.fill(false);
    if (id === 'runway') {
      s.flaps = 10;
      Object.assign(s.fgc, { fd: true, lat: 'TO', vert: 'TO' });
      return;
    }
    if (id === 'climb') {
      s.flaps = 0;
      setLevers(s, 2);
      return;
    }
    if (id === 'rollout') {
      setLevers(s, 0);
      return;
    }
    if (id === 'cruise') {
      Object.assign(s.fgc, { altSel: r.cruiseAlt, holdAlt: r.cruiseAlt, vert: 'ALT', spd: 270 });
      Object.assign(s.flight, { alt: r.cruiseAlt, ias: 270, vs: 0 });
    }
    if (id === 'final') {
      s.flaps = 30;
      s.fgc.navSource = 'LOC1';
      s.fgc.crs1 = r.ils.course;
      s.fms.nav1 = r.ils.freq;
      s.sys.spoilers!.arm = true;
    }
    const lever = lerp(LEVER, thrustFor(B747, s, id === 'final' ? -640 : 0));
    setLevers(s, lever);
    for (const e of s.eng) if (e.running) e.n1 = lerp(THRUST, lever);
  },
  tripFuelLb(r) { return clamp(18000 + r.distanceNm * 32, 24000, 420000); },
  burnScale: 10,
};

/** The trainer CDU shares the MOD/EXEC front end and uses widebody weight defaults. */
const PAYLOAD = { passengers: /^(\d{1,3})?(?:\/(\d{2,3}))?$/, cargo: /^\d{1,6}$/ };

export const B747_CDU: typeof WT_CDU = {
  ...WT_CDU,
  press(state, key, ctx) {
    if (key === 'PROG') return pressWt(pressWt(state, 'IDX', ctx, PAYLOAD), 'R5', ctx, PAYLOAD);
    return pressWt(state, key, ctx, PAYLOAD);
  },
  init: () => ({ ...WT_CDU.init(), bow: 485000, pax: 360, cargo: 22000 }),
  pad: {
    ...WT_CDU.pad,
    fn: [
      [['IDX', 'MENU'], ['FPLN', 'RTE'], ['LEGS', 'LEGS'], ['DEPARR', 'DEP ARR'], ['PERF', 'INIT REF']],
      [['DIR', 'DIR'], ['PROG', 'PROG'], ['TUN', 'NAV RAD'], ['PREV', 'PREV PAGE'], ['NEXT', 'NEXT PAGE'], ['EXEC', 'EXEC']],
    ],
  },
};
