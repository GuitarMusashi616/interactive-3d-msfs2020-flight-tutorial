/** Electrical power: the CJ4's battery switch, and the airliners' batteries with external power. */
import { clamp, latch, onOff, type ControlAction, type S, type SimState } from '../sim/state';
import type { ElecState, PowerState, SystemModule } from './types';

type St = SimState | S;

// ───────────────────────────── battery switch (CJ4) ─────────────────────────────

/** BATTERY switch on (ON or EMER). */
export const batteryOn = (s: St) => (s.sys.power?.battery ?? 'OFF') !== 'OFF';
export const avionicsOn = (s: St) => batteryOn(s) && !!s.sys.power?.avionics;

/** One BATTERY switch (OFF / ON / EMER) and an AVIONICS master. */
export function batterySwitch(ids = { battery: 'elec.battery', avionics: 'elec.avionics' }): SystemModule<'power'> {
  const p = (s: S) => s.sys.power!;
  return {
    name: 'battery switch',
    key: 'power',
    init: (): PowerState => ({ battery: 'OFF', avionics: false }),
    actions: {
      [ids.battery]: {
        click: (s) => void (p(s).battery = p(s).battery === 'ON' ? 'OFF' : 'ON'),
        wheel: (s, a) => {
          const order: PowerState['battery'][] = ['ON', 'OFF', 'EMER'];
          p(s).battery = order[clamp(order.indexOf(p(s).battery) - (a.dir ?? 1), 0, 2)];
        },
      },
      [ids.avionics]: onOff((s) => p(s).avionics, (s, v) => (p(s).avionics = v)),
    },
  };
}

// ───────────────────────────── batteries + external power (airliners) ─────────────────────────────

/** AC power: external power, the APU or an engine generator. */
export function acPower(s: St): boolean {
  const e = s.sys.elec;
  return (!!e && e.extAvail && e.extOn) || !!s.sys.apu?.avail || s.eng.some((x) => x.running);
}
/** DC power: a battery, or AC through the transformer-rectifiers. */
export const dcPower = (s: St) => !!s.sys.elec?.bat.some(Boolean) || acPower(s);

export interface ElectricalSettings {
  /** Battery pushbutton control ids, one per battery (index = `bat` index). */
  batteries: string[];
  /** Engine generator pushbuttons (left on: only an explanation). */
  generators: string[];
}

const GEN_NOTE = 'Engine generators are left ON: they take over when the engines run.';

/** Batteries, external power (available at the gate until the aircraft moves), generators. */
export function electrical(settings: ElectricalSettings): SystemModule<'elec'> {
  const e = (s: S) => s.sys.elec!;
  const actions: Record<string, ControlAction> = {
    'elec.ext_pwr': {
      click: (s) => {
        if (!e(s).extAvail && !e(s).extOn) return 'External power is not available here (no ground power unit connected).';
        e(s).extOn = !e(s).extOn;
      },
      rclick: (s) => (e(s).extOn ? void (e(s).extOn = false) : 'Already off: left-click to press it on.'),
    },
    'elec.apu_gen': { click: () => 'The APU GEN is left ON (pushbutton in): the APU powers the aircraft as soon as it is AVAIL.' },
  };
  settings.batteries.forEach((id, i) => (actions[id] = latch((s) => e(s).bat[i], (s, v) => (e(s).bat[i] = v))));
  for (const id of settings.generators) actions[id] = { click: () => GEN_NOTE };
  return {
    name: 'electrical',
    key: 'elec',
    init: (): ElecState => ({ bat: settings.batteries.map(() => false), extAvail: true, extOn: false }),
    actions,
    tick(s) {
      // Ground power: disconnected once the aircraft moves.
      const a = e(s);
      if (a.extAvail && (s.flight.gs > 2 || !s.flight.onGround)) {
        a.extAvail = false;
        a.extOn = false;
      }
    },
    preset(s, id) {
      const a = e(s);
      a.extAvail = id === 'gate';
      a.extOn = false;
      // Away from the gate everything is set up and running.
      if (id !== 'gate') a.bat = a.bat.map(() => true);
    },
  };
}
