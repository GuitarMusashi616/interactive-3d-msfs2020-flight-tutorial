/**
 * Free-turbine turboprops (PT6A style): condition lever (fuel), propeller lever (governor RPM and
 * feather), the IGNITION AND ENGINE START switch, auto-ignition, generators and autofeather. In PT6
 * terms the engine's `n1` is the gas generator speed (Ng, the thrust the flight model reads), `n2` the
 * propeller speed (% of the governor maximum), and `itt` the inter-turbine temperature. Approximate
 * EXAMPLE values, not engine data.
 */
import { approach, clamp, leverOf, onOff, type ControlAction, type S, type SimState } from '../sim/state';
import { profileOf } from '../aircraft';
import type { SystemModule, TurbopropState } from './types';

type St = SimState | S;

export interface TurbopropSettings {
  /** Control ids, one per engine (index = engine). Condition levers: CUT OFF / LOW IDLE / HIGH IDLE. */
  condition: string[];
  /** Propeller levers: FEATHER below the governor range. */
  prop: string[];
  /** IGNITION AND ENGINE START switches: OFF / ON / STARTER ONLY (state 0 / 1 / 2). */
  starter: string[];
  /** AUTO IGNITION switches (ARM / OFF), if the aircraft has them. */
  autoIgnition?: string[];
  /** Generator switches. */
  generators: string[];
  /** AUTOFEATHER switch (ARM up / OFF centre / TEST down). */
  autofeather?: string;
  /** Electrical power for the starters (battery or a generator). */
  starterPower(s: St): boolean;
  /** Gas generator speeds (%): idles, light-off (fuel may be introduced), starter limit, self-sustaining. */
  ng: { lowIdle: number; highIdle: number; lightOff: number; starterMax: number; running: number };
  /**
   * Ng (%) by power lever position (index = detent, fractions in between); the idle detent's entry is
   * replaced by the condition lever's idle. Below idle is BETA / REVERSE.
   */
  ngForLever: number[];
  /** Propeller RPM: governor stops of the lever (lowest first), ground idle, feathered windmilling. */
  rpm: { stops: number[]; groundIdle: number; feather: number };
  /** ITT (°C): at low idle, rise per % Ng above it, and the light-off peak. */
  itt: { idle: number; perNg: number; startPeak: number };
}

const tp = (s: St) => s.sys.turboprop!;

/** Value for a lever between two detents. */
const between = (at: readonly number[], v: number) => {
  const i = clamp(Math.floor(v), 0, at.length - 2);
  return at[i] + (at[i + 1] - at[i]) * (v - i);
};

/** The generator of engine `i` is on line (switch ON, engine running). */
export const genOnline = (s: St, i: number) => !!s.sys.turboprop?.gen[i] && s.eng[i].running;

export function turboprop(settings: TurbopropSettings): SystemModule<'turboprop'> {
  const n = settings.condition.length;
  const maxRpm = settings.rpm.stops[settings.rpm.stops.length - 1];
  const minRpm = settings.rpm.stops[0];
  const ngMax = settings.ngForLever[settings.ngForLever.length - 1];
  const propStops = [0, ...settings.rpm.stops];
  const idleNg = (s: St, i: number) => (tp(s).cond[i] >= 2 ? settings.ng.highIdle : settings.ng.lowIdle);

  const actions: Record<string, ControlAction> = {};
  settings.condition.forEach((id, i) => {
    const put = (s: S, v: number) => void (tp(s).cond[i] = clamp(v, 0, 2));
    actions[id] = {
      click: (s) => put(s, tp(s).cond[i] + 1),
      rclick: (s) => put(s, tp(s).cond[i] - 1),
      wheel: (s, a) => put(s, tp(s).cond[i] + (a.dir ?? 1)),
    };
  });
  settings.prop.forEach((id, i) => {
    const step = (s: S, dir: number) => {
      const v = tp(s).prop[i];
      const at = dir > 0 ? propStops.findIndex((x) => x > v) : propStops.length - 1 - [...propStops].reverse().findIndex((x) => x < v);
      if (at >= 0 && at < propStops.length) tp(s).prop[i] = propStops[at];
    };
    actions[id] = {
      click: (s) => step(s, 1),
      rclick: (s) => step(s, -1),
      // The wheel moves the governor 50 RPM at a time; below its lowest stop is FEATHER.
      wheel: (s, a) => {
        const v = tp(s).prop[i];
        const next = v === 0 ? ((a.dir ?? 1) > 0 ? minRpm : 0) : v + (a.dir ?? 1) * 50;
        tp(s).prop[i] = next < minRpm ? 0 : Math.min(maxRpm, next);
      },
    };
  });
  settings.starter.forEach((id, i) => {
    const put = (s: S, v: number): string | void => {
      if (v > 0 && !settings.starterPower(s)) return 'No electrical power for the starter: turn the BATTERY on first.';
      tp(s).starter[i] = v;
    };
    actions[id] = {
      click: (s) => put(s, tp(s).starter[i] === 1 ? 0 : 1),
      rclick: (s) => put(s, tp(s).starter[i] === 2 ? 0 : 2),
      wheel: (s, a) => {
        // Up = ON, centre = OFF, down = STARTER ONLY.
        const order = [2, 0, 1];
        return put(s, order[clamp(order.indexOf(tp(s).starter[i]) + (a.dir ?? 1), 0, 2)]);
      },
    };
  });
  settings.autoIgnition?.forEach((id, i) => (actions[id] = onOff((s) => tp(s).autoIgn[i], (s, v) => void (tp(s).autoIgn[i] = v), ['OFF', 'ARM'])));
  settings.generators.forEach((id, i) => (actions[id] = onOff((s) => tp(s).gen[i], (s, v) => void (tp(s).gen[i] = v))));
  if (settings.autofeather) {
    // Up = ARM, centre = OFF, down = TEST. Click: ARM / OFF; right-click: TEST / OFF.
    const order = ['ARM', 'OFF', 'TEST'] as const;
    const pos = (s: S) => (tp(s).autofeather ? 'ARM' : tp(s).autofeatherTest ? 'TEST' : 'OFF');
    const put = (s: S, p: (typeof order)[number]) => {
      tp(s).autofeather = p === 'ARM';
      tp(s).autofeatherTest = p === 'TEST';
    };
    actions[settings.autofeather] = {
      click: (s) => put(s, pos(s) === 'OFF' ? 'ARM' : 'OFF'),
      rclick: (s) => put(s, pos(s) === 'OFF' ? 'TEST' : 'OFF'),
      wheel: (s, a) => put(s, order[clamp(order.indexOf(pos(s)) + (a.dir ?? 1), 0, 2)]),
    };
  }

  return {
    name: 'turboprop engines',
    key: 'turboprop',
    init: (): TurbopropState => ({
      cond: Array(n).fill(0),
      prop: Array(n).fill(0),
      starter: Array(n).fill(0),
      autoIgn: Array(n).fill(false),
      gen: Array(n).fill(false),
      autofeather: false,
      autofeatherTest: false,
      rpm: Array(n).fill(0),
      torque: Array(n).fill(0),
    }),
    actions,
    tick(s, dt) {
      const t = tp(s);
      const p = profileOf(s);
      s.eng.forEach((e, i) => {
        const fuel = t.cond[i] > 0;
        const starter = t.starter[i] > 0 && settings.starterPower(s);
        e.runStop = fuel;
        if (!e.running) {
          const lit = fuel && t.starter[i] === 1 && e.n1 >= settings.ng.lightOff;
          const burning = fuel && e.itt > 300 && e.n1 >= settings.ng.lightOff;
          e.starting = starter;
          if (lit || (burning && (starter || e.n1 > 40))) {
            // Light-off: the ITT peaks, then the gas generator accelerates to idle.
            e.n1 = Math.min(e.n1 + 2.2 * dt, settings.ng.lowIdle);
            e.itt = e.n1 < 35 ? approach(e.itt, settings.itt.startPeak, 140 * dt) : approach(e.itt, settings.itt.idle, 25 * dt);
            if (e.n1 >= settings.ng.running) {
              e.running = true;
              e.starting = false;
            }
          } else if (starter) {
            e.n1 = approach(e.n1, settings.ng.starterMax, 2.5 * dt);
            e.itt = approach(e.itt, 15, 8 * dt);
          } else {
            e.n1 = approach(e.n1, 0, 3 * dt);
            e.itt = approach(e.itt, 15, 10 * dt);
          }
        } else {
          e.starting = false;
          if (!fuel) e.running = false;
          else {
            const table = settings.ngForLever.map((v, k) => (k === p.idleDetent ? idleNg(s, i) : v));
            e.n1 = approach(e.n1, between(table, leverOf(s, i)), 8 * dt);
            e.itt = approach(e.itt, settings.itt.idle + (e.n1 - settings.ng.lowIdle) * settings.itt.perNg, 40 * dt);
          }
        }
        // Propeller: governed at the lever's RPM once there is enough power, feathered at the bottom.
        let rpm = 0;
        if (e.running) {
          const avail = settings.rpm.groundIdle + (e.n1 - settings.ng.lowIdle) * ((maxRpm - settings.rpm.groundIdle) / 14);
          rpm = t.prop[i] === 0 ? settings.rpm.feather : Math.min(t.prop[i], avail);
        } else if (e.n1 > 5) rpm = e.n1 * 6;
        t.rpm[i] = approach(t.rpm[i], rpm, 180 * dt);
        e.n2 = (t.rpm[i] / maxRpm) * 100;
        const power = e.running ? clamp((e.n1 - settings.ng.lowIdle) / (ngMax - settings.ng.lowIdle), 0, 1) : 0;
        t.torque[i] = t.rpm[i] > 100 ? Math.round(power * 100 * clamp(maxRpm / t.rpm[i], 1, 1.2) + (e.running ? 3 : 0)) : 0;
      });
    },
    patched(s, written) {
      const t = tp(s);
      if (t.autofeather) t.autofeatherTest = false;
      s.eng.forEach((e, i) => {
        if (written.has(`sys.turboprop.cond.${i}`) && t.cond[i] === 0) {
          e.running = false;
          e.starting = false;
        }
        if (e.running && t.cond[i] === 0) t.cond[i] = 1;
        e.runStop = t.cond[i] > 0;
        if (e.running) {
          // A lesson says "running": the propeller turns at the engine's speed.
          if (!written.has(`sys.turboprop.rpm.${i}`)) t.rpm[i] = (Math.max(e.n2, profileOf(s).engineIdle.n2) / 100) * maxRpm;
          e.n2 = (t.rpm[i] / maxRpm) * 100;
        } else if (written.has(`eng.${i}.n2`)) t.rpm[i] = (e.n2 / 100) * maxRpm;
      });
    },
  };
}
