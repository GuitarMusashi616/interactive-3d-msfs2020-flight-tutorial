import type { SystemModule } from '../../systems/types';
import { approach, clamp, onOff, type ControlAction, type SimState } from '../../sim/state';

export interface PistonState {
  battery: boolean;
  alternator: boolean;
  standby: number;
  bus1: boolean;
  bus2: boolean;
  mixture: number;
  fuelOpen: boolean;
  fuelTank: number;
  pump: boolean;
  magnetos: number;
  crankingUntil: number;
  rpm: number;
  reversion: boolean;
  cabinHeat: boolean;
  cabinAir: boolean;
}

export const piston = (s: SimState) => s.sys.piston!;
export const mainBus = (s: SimState) => piston(s).battery || (piston(s).alternator && s.eng[0].running);
export const pfdPower = (s: SimState) => (mainBus(s) && piston(s).bus1) || piston(s).standby === 2;
export const mfdPower = (s: SimState) => mainBus(s) && piston(s).bus2;

function toggle(key: keyof Pick<PistonState, 'battery' | 'alternator' | 'bus1' | 'bus2' | 'fuelOpen' | 'pump' | 'reversion' | 'cabinHeat' | 'cabinAir'>) {
  return onOff((s) => piston(s)[key], (s, v) => { piston(s)[key] = v; });
}

function selector(key: 'standby' | 'fuelTank', max: number): ControlAction {
  const move = (s: SimState, direction: number) => { piston(s)[key] = clamp(piston(s)[key] + direction, 0, max); };
  return { click: (s) => move(s, 1), rclick: (s) => move(s, -1), wheel: (s, a) => move(s, a.dir ?? 1) };
}

function turnKey(s: SimState, dir: number) {
  const p = piston(s);
  if (dir > 0 && p.magnetos === 3) {
    if (!p.battery) return 'Switch BAT on to crank the engine.';
    p.magnetos = 4;
    p.crankingUntil = s.t + 12;
  } else p.magnetos = clamp(p.magnetos + dir, 0, 4);
}

const hasFuel = (s: SimState) => piston(s).fuelOpen && piston(s).mixture > 0.08 && s.flight.fuelLb > 0;

export const pistonSystems: SystemModule<'piston'> = {
  name: 'Skyhawk piston engine and electrical buses',
  key: 'piston',
  init: () => ({
    battery: false, alternator: false, standby: 1, bus1: false, bus2: false, mixture: 0,
    fuelOpen: true, fuelTank: 1, pump: false, magnetos: 0, crankingUntil: 0, rpm: 0,
    reversion: false, cabinHeat: false, cabinAir: false,
  }),
  actions: {
    'elec.battery': toggle('battery'),
    'elec.alternator': toggle('alternator'),
    'elec.standby': selector('standby', 2),
    'elec.bus1': toggle('bus1'),
    'elec.bus2': toggle('bus2'),
    'fuel.cutoff': toggle('fuelOpen'),
    'fuel.selector': selector('fuelTank', 2),
    'fuel.pump': toggle('pump'),
    'fuel.mixture': {
      click: (s) => { piston(s).mixture = 1; },
      rclick: (s) => { piston(s).mixture = 0; },
      wheel: (s, a) => { piston(s).mixture = clamp(Math.round((piston(s).mixture + (a.dir ?? 1) * 0.05) * 20) / 20, 0, 1); },
    },
    'eng.magnetos': {
      click: (s) => turnKey(s, 1), rclick: (s) => turnKey(s, -1), wheel: (s, a) => turnKey(s, a.dir ?? 1),
    },
    'display.backup': toggle('reversion'),
    'air.cabin_heat': toggle('cabinHeat'),
    'air.cabin_air': toggle('cabinAir'),
  },
  tick(s, dt) {
    const p = piston(s);
    const engine = s.eng[0];
    if (p.magnetos === 4 && (!p.battery || s.t >= p.crankingUntil || engine.running)) p.magnetos = 3;
    engine.runStop = hasFuel(s);
    engine.ign = p.magnetos > 0;
    engine.starting = p.magnetos === 4 && !engine.running;
    if (!engine.runStop || !engine.ign) engine.running = false;
    if (engine.starting && engine.runStop && p.rpm >= 170) {
      engine.running = true;
      engine.starting = false;
      p.magnetos = 3;
    }
    const throttle = s.levers[0] / 3;
    const mixture = clamp(p.mixture / 0.45, 0, 1);
    const ignition = p.magnetos === 1 || p.magnetos === 2 ? 0.94 : 1;
    p.rpm = approach(p.rpm, engine.running ? (700 + 2000 * throttle ** 0.67) * ignition : engine.starting ? 230 : 0, 530 * dt);
    // The generic flight model uses n1 as the delivered power fraction.
    engine.n1 = approach(engine.n1, engine.running ? (5 + 95 * throttle) * mixture * ignition : 0, 80 * dt);
    engine.n2 = p.rpm / 27;
    engine.itt = approach(engine.itt, engine.running ? 95 + engine.n1 * 1.1 : 15, 8 * dt);
    if (!pfdPower(s)) {
      if (s.fgc.ap) s.fgc.apDiscAt = s.t;
      s.fgc.ap = false;
      s.fgc.fd = false;
    }
  },
  patched(s) {
    const p = piston(s);
    const e = s.eng[0];
    if (e.running && hasFuel(s) && p.magnetos > 0) {
      p.magnetos = p.magnetos === 4 ? 3 : p.magnetos;
      p.rpm = Math.max(p.rpm, 700);
      e.starting = false;
    } else if (!hasFuel(s) || p.magnetos === 0) {
      e.running = false;
      e.starting = false;
    }
  },
};
