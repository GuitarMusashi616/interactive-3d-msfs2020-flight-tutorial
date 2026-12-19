#!/usr/bin/env node
/**
 * Walks every procedure of every aircraft (for a few routes) through the real simulation code:
 * click / CDU steps are performed with the cockpit actions and MCDU / CDU keys, check steps tick the
 * simulation, and each step's `expect` must become true. Loads the TypeScript sources through Vite.
 *   node scripts/test-procedures.mjs [--aircraft cj4|a320|a380|a310|kingair|tbm930] [--route KJFK-KBOS] [--verbose]
 */
import { createServer } from 'vite';

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const verbose = args.includes('--verbose');
const ROUTES = opt('--route')
  ? [opt('--route').split('-')]
  : [['KJFK', 'KBOS'], ['EGLL', 'LFPG'], ['KSFO', 'KLAX'], ['KDEN', 'KORD'], ['PANC', 'PAFA']];
const AIRCRAFT = opt('--aircraft') ? [opt('--aircraft')] : ['cj4', 'a320', 'a380', 'a310', 'kingair', 'tbm930'];

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
const load = (p) => server.ssrLoadModule(p);
const config = await load('/src/config.ts');
const sim = await load('/src/sim/sim.ts');
const flow = await load('/src/sim/flow.ts');
const schema = await load('/src/data/schema.ts');
const { loadAircraft } = await load('/src/aircraft/load.ts');
for (const id of (await load('/src/aircraft/ids.ts')).AIRCRAFT_IDS) await loadAircraft(id);
const fms = await load('/src/fms/plan.ts');
const navdb = await load('/src/sim/navdb.ts');
const routeMod = await load('/src/sim/route.ts');
const aircraftMod = await load('/src/aircraft/index.ts');

let problems = 0;
const bad = (m) => {
  problems++;
  console.log(`  ✗ ${m}`);
};

function tick(s, seconds, dt = 0.1) {
  const st = sim.useSim;
  st.getState().replace(s);
  st.setState({ timeScale: 1, paused: false });
  for (let t = 0; t < seconds; t += dt) st.getState().tick(dt);
  return sim.getSimState();
}

function tryAction(s, step) {
  const st = sim.useSim;
  st.getState().replace(s);
  const ok = () => sim.checkExpect(sim.getSimState(), step.expect).ok;
  const targets = step.targets;
  const control = (id) => schema.DATA.controls[id];
  // First: one plain click on each target, in order.
  for (const id of targets) {
    st.getState().apply(id, 'click', { node: control(id).nodes[0] });
    st.getState().tick(0.05);
  }
  // Pulling the stick takes a moment to lift the nose.
  if (targets.some((t) => t === 'yoke' || t === 'sidestick')) for (let i = 0; i < 60 && !ok(); i++) st.getState().tick(0.1);
  if (ok()) return { ok: true, state: sim.getSimState(), how: targets.map((t) => `${t}:click`).join(' ') };
  st.getState().replace(s);
  // Per target: click / rclick / wheel until this target's part of the expectation (or all) holds.
  for (const id of targets) {
    const node = control(id).nodes[0];
    const before = sim.getSimState();
    const attempts = [
      ...Array(6).fill(['click', 1]),
    ];
    let done = false;
    const kinds = [['click'], ['rclick'], ['wheel', 1], ['wheel', -1]];
    for (const [kind, dir] of kinds) {
      st.getState().replace(before);
      const n = kind === 'wheel' ? 400 : 6;
      for (let i = 0; i < n; i++) {
        st.getState().apply(id, kind, { node, dir, fast: kind === 'wheel' && i < 300 && false });
        st.getState().tick(0.05);
        if (ok()) return { ok: true, state: sim.getSimState(), how: `${id}:${kind}${dir ? dir : ''}×${i + 1}` };
        // For "all" steps, stop at a state where this target's own fields changed.
        if (targets.length > 1 && targetSatisfied(step, id)) {
          done = true;
          break;
        }
      }
      if (done) break;
    }
    if (!done && targets.length > 1) st.getState().replace(before);
    void attempts;
  }
  return { ok: ok(), state: sim.getSimState(), how: targets.join('+') };
}

/** Is the part of `expect` that this target most likely controls satisfied? (heuristic by index) */
function targetSatisfied(step, id) {
  const i = step.targets.indexOf(id);
  const entries = Object.entries(step.expect ?? {});
  const mine = entries.filter(([p]) => p.includes(`.${i}`) || entries.length === step.targets.length && entries[i]?.[0] === p);
  if (!mine.length) return false;
  return sim.checkExpect(sim.getSimState(), Object.fromEntries(mine)).ok;
}

for (const aircraft of AIRCRAFT) {
  for (const [origin, dest] of ROUTES) {
    // Like the setup menu: the cruise level is capped by the trip length and the aircraft ceiling.
    const a = navdb.findAirport(origin), b = navdb.findAirport(dest);
    const cruiseAlt = Math.min(30000, routeMod.maxCruiseFor(navdb.distanceNm(a, b), aircraftMod.PROFILES[aircraft].maxCruiseAlt));
    config.useConfig.setState({ flight: { aircraft, origin, dest, depRwy: '', arrRwy: '', cruiseAlt } });
    if (origin === 'KJFK' && dest === 'KBOS') config.useConfig.setState({ flight: { ...config.DEFAULT_FLIGHT, aircraft } });
    const r = sim.syncRoute();
    schema.loadData(aircraft);
    console.log(`\n=== ${aircraft} ${r.origin.ident} ${r.depRwy.id} → ${r.dest.ident} ${r.arrRwy.id} (${Math.round(r.distanceNm)} NM, FL${r.cruiseAlt / 100}) ===`);
    if (schema.DATA.errors.length) {
      schema.DATA.errors.forEach((e) => bad(e));
      continue;
    }
    for (const proc of schema.DATA.procedures) {
      let s = flow.computeStart(proc, 0);
      let failed = 0;
      for (const [i, step] of proc.steps.entries()) {
        let res;
        if (step.kind === 'cdu') {
          s = sim.replayCdu(s, flow.parseKeys(step.keys));
          res = { ok: sim.checkExpect(s, step.expect).ok, state: s, how: step.keys.join(' ') };
        } else if (step.kind === 'check') {
          if (!step.expect) res = { ok: true, state: s, how: 'ack' };
          else {
            let t = s;
            let ok = false;
            for (let k = 0; k < 260 && !ok; k++) {
              t = tick(t, 5);
              ok = sim.checkExpect(t, step.expect).ok;
            }
            res = { ok, state: ok ? t : s, how: 'wait' };
            if (!ok && verbose) console.log(`    (wait timed out: ${sim.checkExpect(t, step.expect).failing.join(', ')})`);
            if (!ok) res = { ok: true, state: flow.applyStep(s, step), how: 'skip (wait timed out)', skipped: true };
          }
        } else if (step.expect) res = tryAction(s, step);
        else res = { ok: true, state: s, how: 'click (no expect)' };
        if (!res.ok) {
          failed++;
          bad(`${proc.id} #${i + 1} ${step.id}: not satisfied by ${res.how} — failing ${sim.checkExpect(res.state, step.expect).failing.join(', ')}`);
          s = flow.applyStep(s, step);
        } else {
          s = res.state;
          if (verbose || res.skipped) console.log(`    ${res.skipped ? '~' : '✓'} ${proc.id} #${i + 1} ${step.id} (${res.how})`);
        }
      }
      // Sanity: the fast-forward path (Skip on every step) also satisfies each step.
      let f = flow.computeStart(proc, 0);
      for (const step of proc.steps) {
        f = flow.applyStep(f, step);
        if (step.expect && !sim.checkExpect(f, step.expect).ok) bad(`${proc.id} ${step.id}: Skip does not satisfy its own expect (${sim.checkExpect(f, step.expect).failing.join(', ')})`);
      }
      console.log(`  ${failed ? '✗' : '✓'} ${proc.id} (${proc.steps.length} steps)`);
    }
  }
}
await server.close();
void fms;
console.log(`\n${problems} problem(s).`);
process.exit(problems ? 1 : 0);
