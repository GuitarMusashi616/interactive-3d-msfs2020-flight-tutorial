import type { ControlAction } from '../sim/state';
import type { SysSettings, SysState, SystemModule, Systems, SystemsOverride } from './types';

/**
 * Puts an aircraft's modules together. Ticks run in list order; a control id handled by two modules
 * is a mistake (the error names both). `override` covers what settings don't (see SystemsOverride).
 */
export function buildSystems(modules: SystemModule[], override: SystemsOverride = {}): Systems {
  const actions: Record<string, ControlAction> = {};
  const owner: Record<string, string> = {};
  const keys = new Set<string>();
  for (const m of modules) {
    if (m.key) {
      if (keys.has(m.key)) throw new Error(`Two system modules use the state section sys.${m.key}`);
      keys.add(m.key);
    }
    for (const [id, a] of Object.entries(m.actions ?? {})) {
      if (owner[id]) throw new Error(`Control ${id} is handled by both ${owner[id]} and ${m.name}`);
      owner[id] = m.name;
      actions[id] = a;
    }
  }
  for (const [id, a] of Object.entries(override.actions ?? {})) {
    if (a) actions[id] = a;
    else delete actions[id];
  }
  const ticks = modules.flatMap((m) => (m.tick ? [m.tick] : []));
  const runTicks: Systems['tick'] = (s, dt) => {
    for (const t of ticks) t(s, dt);
  };
  const wrap = override.tick;
  const patched = modules.flatMap((m) => (m.patched ? [m.patched] : []));
  const touchdown = modules.flatMap((m) => (m.touchdown ? [m.touchdown] : []));
  const preset = modules.flatMap((m) => (m.preset ? [m.preset] : []));
  return {
    modules,
    init() {
      const sys: Record<string, unknown> = {};
      for (const m of modules) if (m.key && m.init) sys[m.key] = m.init();
      return sys as SysState;
    },
    tick: wrap ? (s, dt) => wrap(s, dt, runTicks) : runTicks,
    actions,
    patched: (s, written) => patched.forEach((f) => f(s, written)),
    touchdown: (s) => touchdown.forEach((f) => f(s)),
    preset: (s, id, r) => preset.forEach((f) => f(s, id, r)),
    settings: <K extends keyof SysSettings>(key: K) => modules.find((m) => m.key === key)?.settings as SysSettings[K] | undefined,
  };
}

/** The aircraft's own controls plus its modules' (a control id in both is a mistake). */
export function withSystemActions(own: Record<string, ControlAction>, sys: Systems): Record<string, ControlAction> {
  for (const id of Object.keys(own)) if (sys.actions[id]) throw new Error(`Control ${id} is handled by the aircraft and by a system module`);
  return { ...own, ...sys.actions };
}
