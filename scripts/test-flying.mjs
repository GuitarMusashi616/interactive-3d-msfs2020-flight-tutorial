#!/usr/bin/env node
/**
 * Flies both aircraft by hand through the flight-control actions (the same ones the keyboard, the pad and
 * the cockpit use): taxi to the runway, takeoff, climb, turn, level off, taxi in. Also checks climb rates.
 *   node scripts/test-flying.mjs [--verbose]
 */
import { createServer } from 'vite';

const verbose = process.argv.includes('--verbose');
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
const load = (p) => server.ssrLoadModule(p);
const config = await load('/src/config.ts');
const { useSim, getSimState, syncRoute, derived, modelOf } = await load('/src/sim/sim.ts');
const flow = await load('/src/sim/flow.ts');
const schema = await load('/src/data/schema.ts');
const taxi = await load('/src/sim/taxi.ts');

let problems = 0;
const check = (ok, text) => {
  if (!ok) problems++;
  if (!ok || verbose) console.log(`  ${ok ? '✓' : '✗'} ${text}`);
};
const sim = () => useSim.getState();
const fly = (id, dir, value) => sim().apply(`fly.${id}`, dir == null ? 'click' : 'wheel', { node: '', dir, value });
const run = (secs, each) => {
  for (let t = 0; t < secs; t += 0.1) {
    sim().tick(0.1);
    if (each?.(getSimState())) return t;
  }
  return null;
};
const start = (id, patch = {}) => {
  const proc = schema.DATA.procedures.find((p) => p.id === id);
  sim().replace({ ...flow.computeStart(proc), ...patch });
};

/** Follows the green line like a pupil would: 10° steps of nose wheel, short bursts of thrust. */
function taxiAlong(goal) {
  let off = 0;
  const t = run(900, (s) => {
    const i = taxi.taxiInfo(s);
    const ahead = taxi.pointAhead(i.route, i.pos, 14 + s.flight.gs * 0.9);
    const want = (Math.atan2(-(ahead.x - i.pos.x), ahead.z - i.pos.z) * 180) / Math.PI;
    const err = ((want - i.rel + 540) % 360) - 180;
    const yaw = Math.max(-60, Math.min(60, Math.round((err * 1.6) / 10) * 10));
    if (yaw !== s.input.yaw) fly('yaw', Math.sign(yaw - s.input.yaw), Math.abs(yaw - s.input.yaw));
    const d = derived(s).taxi;
    if (!d.onPavement) off += 0.1;
    const goalKt = d.toGo < 40 ? (goal === 'atStand' && d.toGo < 12 ? 0 : 4) : Math.abs(err) > 12 ? 8 : 18;
    const idle = s.aircraft === 'a320' ? 1 : 0;
    fly('throttle', null, s.flight.gs < goalKt - 2 ? idle + 0.2 : idle);
    fly('brake', null, s.flight.gs > goalKt + 2 || goalKt === 0 ? 0.6 : 0);
    return d[goal];
  });
  fly('brake', null, 0);
  fly('center');
  return { t, off };
}

for (const aircraft of ['cj4', 'a320']) {
  for (const [origin, dest] of [['KJFK', 'KBOS'], ['PAOM', 'PANC'], ['PAKT', 'PAOM']]) {
    config.useConfig.setState({ flight: { aircraft, origin, dest, depRwy: '', arrRwy: '', cruiseAlt: 10000 } });
    syncRoute();
    schema.loadData(aircraft);
    console.log(`=== ${aircraft} ${origin} → ${dest}: by hand ===`);
    start('taxi', { parkBrake: false });
    const out = taxiAlong('linedUp');
    check(out.t != null, `taxi to the runway (${out.t?.toFixed(0)} s)`);
    check(out.off < 1, `stays on the pavement (${out.off.toFixed(1)} s off it)`);

    start('shutdown');
    const inn = taxiAlong('atStand');
    check(inn.t != null, `taxi to the stand (${inn.t?.toFixed(0)} s)`);
    check(inn.off < 1, `stays on the pavement (${inn.off.toFixed(1)} s off it)`);
  }

  // A whole circuit in free flight: no autopilot, no help.
  config.useConfig.setState({ flight: { ...config.DEFAULT_FLIGHT, aircraft } });
  syncRoute();
  schema.loadData(aircraft);
  start('takeoff', { assist: false });
  const top = aircraft === 'a320' ? 4 : 3;
  fly('throttle', null, top);
  const vr = modelOf(getSimState()).vspeeds(getSimState()).vr;
  run(90, (s) => s.flight.ias > vr);
  check(getSimState().flight.onGround, 'stays on the runway until the stick is pulled');
  fly('pitch', 1);
  fly('pitch', 1);
  const lift = run(15, (s) => !s.flight.onGround);
  check(lift != null && lift < 6, `lifts off ${lift?.toFixed(1)} s after the pull`);
  run(40);
  const c = getSimState().flight;
  check(c.vs > 1200 && c.agl > 400, `climbs: ${Math.round(c.vs)} ft/min at ${Math.round(c.ias)} kt, ${Math.round(c.agl)} ft`);
  sim().apply('gear_lever', 'click', { node: '' });
  const hdg = c.hdg;
  for (let i = 0; i < 2; i++) fly('roll', 1);
  run(20);
  const turned = (getSimState().flight.hdg - hdg + 360) % 360;
  check(getSimState().flight.roll === 20 && turned > 20 && turned < 120, `20° of bank turns right: ${turned.toFixed(0)}° in 20 s`);
  fly('center_stick');
  run(25);
  const l = getSimState().flight;
  check(Math.abs(l.vs) < 60 && Math.abs(l.roll) < 0.1, `stick centred: level (${Math.round(l.vs)} ft/min, ${l.roll.toFixed(1)}° of bank)`);
  fly('throttle', null, aircraft === 'a320' ? 1 : 0);
  run(200, (s) => s.flight.vs < -200);
  const m = getSimState().flight;
  check(m.vs < -200 && m.ias > 80, `no thrust: slows and then sinks (${Math.round(m.vs)} ft/min at ${Math.round(m.ias)} kt)`);

  // A lesson's autopilot lets go when the stick is moved.
  start('cruise');
  fly('pitch', -1);
  run(10);
  check(!getSimState().fgc.ap && getSimState().flight.vs < 900, 'moving the stick switches the autopilot off');

  // Climb rates on the autopilot.
  config.useConfig.setState({ flight: { aircraft, origin: 'KDEN', dest: 'KORD', depRwy: '', arrRwy: '', cruiseAlt: 35000 } });
  syncRoute();
  schema.loadData(aircraft);
  start('climb');
  if (aircraft === 'a320') {
    sim().apply('fly.throttle', 'click', { node: '', value: 2 });
    sim().apply('flaps_lever', 'rclick', { node: '' });
    useSim.setState((s) => ({ gear: 'UP', fgc: { ...s.fgc, ap: true, altSel: 35000, vert: 'FLC', lat: 'ROL', vnav: true, vertManaged: true } }));
  } else useSim.setState((s) => ({ gear: 'UP', fgc: { ...s.fgc, ap: true, altSel: 35000, vert: 'FLC', spd: 250, lat: 'ROL' } }));
  const marks = {};
  let t = 0;
  run(2600, (s) => {
    t += 0.1;
    for (const a of [10000, 20000, 24000, 30000, 34500]) if (!marks[a] && s.flight.alt > a) marks[a] = `${(t / 60).toFixed(1)} min (${Math.round(s.flight.vs)} ft/min)`;
    return s.flight.alt > 34600;
  });
  console.log(`  climb from ${Math.round(5431 + 1500)} ft: ${Object.entries(marks).map(([a, v]) => `FL${a / 100} ${v}`).join(', ')}`);
  if (aircraft === 'a320') check(t / 60 > 14 && t / 60 < 28, `A320 to FL345 in ${(t / 60).toFixed(1)} min`);
}
await server.close();
console.log(`${problems} problem(s).`);
process.exit(problems ? 1 : 0);
