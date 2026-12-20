#!/usr/bin/env node
/**
 * Safety net for refactors: runs every procedure of every aircraft through the real simulation code and
 * compares the resulting state with a reference (scripts/sim-snapshot.json). For each procedure: the start
 * state, every step skipped in turn (the Skip path), then 10 minutes of sim time at 100×. Numbers are
 * rounded to 6 significant digits, so a reordered sum does not count as a change.
 * Also times the sim at 1000× (the cost of one `tick` at the highest time scale).
 *   node scripts/sim-snapshot.mjs            compare with the reference
 *   node scripts/sim-snapshot.mjs --update   write a new reference
 *   node scripts/sim-snapshot.mjs --bench    only the benchmark
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const update = args.includes('--update');
const benchOnly = args.includes('--bench');
const REF = new URL('./sim-snapshot.json', import.meta.url);

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
const load = (p) => server.ssrLoadModule(p);
const config = await load('/src/config.ts');
const sim = await load('/src/sim/sim.ts');
const flow = await load('/src/sim/flow.ts');
const schema = await load('/src/data/schema.ts');
const { loadAircraft } = await load('/src/aircraft/load.ts');
for (const id of (await load('/src/aircraft/ids.ts')).AIRCRAFT_IDS) await loadAircraft(id);
const { AIRCRAFT_IDS } = await load('/src/aircraft/index.ts');

const round = (v) => (typeof v === 'number' && Number.isFinite(v) && v !== 0 ? Number(v.toPrecision(6)) : v);
const canon = (v) =>
  Array.isArray(v)
    ? v.map(canon)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]))
      : round(v);
const hash = (v) => createHash('sha1').update(JSON.stringify(canon(v))).digest('hex').slice(0, 12);
/**
 * One hash per top-level field, per system module section (`sys.apu`) and for the FMS core and its front
 * end's section (`fms`, `fms.mcdu`), so a mismatch says where.
 */
const FMS_SECTIONS = ['wt', 'mcdu', 'g1000'];
const digest = (s) => {
  const { sys = {}, fms, ...rest } = s;
  const core = Object.fromEntries(Object.entries(fms).filter(([k]) => !FMS_SECTIONS.includes(k)));
  const fe = Object.fromEntries(FMS_SECTIONS.filter((k) => fms[k]).map((k) => [`fms.${k}`, fms[k]]));
  const fields = { ...rest, fms: core, ...fe, ...Object.fromEntries(Object.entries(sys).map(([k, v]) => [`sys.${k}`, v])) };
  return Object.fromEntries(Object.keys(fields).sort().map((k) => [k, hash(fields[k])]));
};

const st = () => sim.useSim.getState();
function run(s, seconds, scale) {
  st().replace(s);
  sim.useSim.setState({ timeScale: scale, paused: false });
  for (let t = 0; t < seconds; t += 0.1) st().tick(0.1);
  sim.useSim.setState({ timeScale: 1 });
  return sim.getSimState();
}

const out = {};
let benchMs = 0, benchTicks = 0;
for (const aircraft of AIRCRAFT_IDS) {
  config.useConfig.setState({ flight: { ...config.DEFAULT_FLIGHT, aircraft } });
  sim.syncRoute();
  schema.loadData(aircraft);
  for (const proc of schema.DATA.procedures) {
    const key = `${aircraft}/${proc.id}`;
    const start = flow.computeStart(proc, 0);
    let s = start;
    for (const step of proc.steps) s = flow.applyStep(s, step);
    const skipped = s;
    if (!benchOnly) {
      const flown = run(skipped, 6, 100);
      out[key] = { start: digest(start), skipped: digest(skipped), flown: digest(flown) };
    }
    const t0 = performance.now();
    run(skipped, 2, 1000);
    benchMs += performance.now() - t0;
    benchTicks += 20;
  }
}
await server.close();

console.log(`sim at 1000×: ${(benchMs / benchTicks).toFixed(2)} ms per 0.1 s tick (${benchTicks} ticks)`);
if (benchOnly) process.exit(0);
if (update || !existsSync(REF)) {
  writeFileSync(REF, JSON.stringify(out, null, 1) + '\n');
  console.log(`wrote ${Object.keys(out).length} snapshots`);
  process.exit(0);
}
const ref = JSON.parse(readFileSync(REF, 'utf8'));
let problems = 0;
for (const key of new Set([...Object.keys(ref), ...Object.keys(out)])) {
  if (!ref[key] || !out[key]) {
    problems++;
    console.log(`  ✗ ${key}: ${ref[key] ? 'missing now' : 'new (no reference)'}`);
    continue;
  }
  for (const phase of ['start', 'skipped', 'flown']) {
    const a = ref[key][phase], b = out[key][phase];
    const diff = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f]);
    if (diff.length) {
      problems++;
      console.log(`  ✗ ${key} ${phase}: ${diff.join(', ')}`);
    }
  }
}
console.log(`${Object.keys(out).length} snapshots, ${problems} difference(s).`);
process.exit(problems ? 1 : 0);
