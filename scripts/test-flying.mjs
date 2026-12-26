#!/usr/bin/env node
/**
 * Flies every aircraft by hand through the flight-control actions (the same ones the keyboard, the pad and
 * the cockpit use): taxi to the runway, takeoff, climb, turn, level off, taxi in. Also checks climb rates.
 *   node scripts/test-flying.mjs [--aircraft cj4|a320|a380|a310|kingair|tbm930|c172] [--verbose]
 */
import { steerTaxi } from './taxi-driver.mjs';
import { createServer } from 'vite';

const verbose = process.argv.includes('--verbose');
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error' });
const load = (p) => server.ssrLoadModule(p);
const config = await load('/src/config.ts');
const { useSim, getSimState, syncRoute, derived, modelOf } = await load('/src/sim/sim.ts');
const flow = await load('/src/sim/flow.ts');
const schema = await load('/src/data/schema.ts');
const { loadAircraft } = await load('/src/aircraft/load.ts');
for (const id of (await load('/src/aircraft/ids.ts')).AIRCRAFT_IDS) await loadAircraft(id);
const taxi = await load('/src/sim/taxi.ts');
const lnav = await load('/src/sim/lnav.ts');
const navdb = await load('/src/sim/navdb.ts');
const routeMod = await load('/src/sim/route.ts');
const { PROFILES, AIRCRAFT_IDS } = await load('/src/aircraft/index.ts');
const trainer = (await load('/src/store.ts')).useTrainer;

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
    const d = steerTaxi(s, goal === 'atStand', taxi, derived, PROFILES[s.aircraft].idleDetent, fly);
    if (!d.onPavement) off += 0.1;
    return d[goal];
  });
  fly('brake', null, 0);
  fly('center');
  return { t, off };
}

/** Airbus logic (autothrust, the FCU): a profile trait, not the aircraft id. */
const airbus = (a) => PROFILES[a].family === 'airbus';
// The FCU buttons by what the type has: the A310's NAV and PROFILE pushbuttons, or the A320-style knob pushes.
const has = (id) => id in modelOf(getSimState()).actions;
const navButton = () => (has('fcu.nav') ? 'fcu.nav' : 'fcu.hdg');
const desButton = () => (has('fcu.profile') ? 'fcu.profile' : 'fcu.alt');
/** The thrust lever's idle and top (takeoff) detents. */
const idleOf = (a) => PROFILES[a].idleDetent;
const topOf = (a) => PROFILES[a].detents.length - 1;
/** Example autopilot climb speed in FLC (kt): the jets climb at 250, the King Air at 160, the TBM near VY. */
const climbSpd = (a) => ({ kingair: 160, tbm930: 124, c172: 76 })[a] ?? 250;
/** DIRECT TO the second waypoint ahead, as each FMS unit does it. */
const DIRECT_KEYS = { airbus: ['DIR', 'L3', 'R6'], wt: ['DIR', 'L2', 'EXEC'], g3x: ['DIR', 'L2', 'EXEC'], gtc: ['HOME', 'L2', 'L2', 'R6'], g1000: ['DIR', 'L4', 'L2'] };
const only = process.argv.includes('--aircraft') ? process.argv[process.argv.indexOf('--aircraft') + 1] : null;
for (const aircraft of AIRCRAFT_IDS.filter((a) => !only || a === only)) {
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
  const top = topOf(aircraft);
  const skyhawk = aircraft === 'c172';
  fly('throttle', null, top);
  const vr = modelOf(getSimState()).vspeeds(getSimState()).vr;
  run(90, (s) => s.flight.ias > vr);
  check(getSimState().flight.onGround, 'stays on the runway until the stick is pulled');
  fly('pitch', 1);
  if (!skyhawk) fly('pitch', 1);
  const lift = run(15, (s) => !s.flight.onGround);
  check(lift != null && lift < 6, `lifts off ${lift?.toFixed(1)} s after the pull`);
  run(40);
  const c = getSimState().flight;
  check(c.vs > (skyhawk ? 250 : 1200) && c.agl > (skyhawk ? 200 : 400), `climbs: ${Math.round(c.vs)} ft/min at ${Math.round(c.ias)} kt, ${Math.round(c.agl)} ft`);
  if (has('gear_lever')) sim().apply('gear_lever', 'click', { node: '' });
  const hdg = c.hdg;
  for (let i = 0; i < 2; i++) fly('roll', 1);
  run(20);
  const turned = (getSimState().flight.hdg - hdg + 360) % 360;
  check(getSimState().flight.roll === 20 && turned > 20 && turned < 120, `20° of bank turns right: ${turned.toFixed(0)}° in 20 s`);
  fly('center_stick');
  run(25);
  const l = getSimState().flight;
  check(Math.abs(l.vs) < 60 && Math.abs(l.roll) < 0.1, `stick centred: level (${Math.round(l.vs)} ft/min, ${l.roll.toFixed(1)}° of bank)`);
  fly('throttle', null, idleOf(aircraft));
  run(200, (s) => s.flight.vs < -200);
  const m = getSimState().flight;
  // The TBM 930 (flaps TO) only sinks near its stall speed, ~65 kt.
  check(m.vs < -200 && m.ias > (skyhawk ? 45 : aircraft === 'tbm930' ? 65 : 80), `no thrust: slows and then sinks (${Math.round(m.vs)} ft/min at ${Math.round(m.ias)} kt)`);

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
  if (airbus(aircraft)) {
    sim().apply('fly.throttle', 'click', { node: '', value: 2 });
    sim().apply('flaps_lever', 'rclick', { node: '' });
    useSim.setState((s) => ({ gear: 'UP', fgc: { ...s.fgc, ap: true, altSel: 35000, vert: 'FLC', lat: 'ROL', vnav: true, vertManaged: true } }));
  } else useSim.setState((s) => ({ gear: 'UP', fgc: { ...s.fgc, ap: true, altSel: 35000, vert: 'FLC', spd: climbSpd(aircraft), lat: 'ROL' } }));
  const marks = {};
  const minutes = {};
  let t = 0;
  run(2600, (s) => {
    t += 0.1;
    for (const a of [10000, 20000, 24000, 30000, 34500]) if (!marks[a] && s.flight.alt > a) {
      marks[a] = `${(t / 60).toFixed(1)} min (${Math.round(s.flight.vs)} ft/min)`;
      minutes[a] = t / 60;
    }
    return s.flight.alt > 34600;
  });
  console.log(`  climb from ${Math.round(5431 + 1500)} ft: ${Object.entries(marks).map(([a, v]) => `FL${a / 100} ${v}`).join(', ')}`);
  if (aircraft === 'a320') check(t / 60 > 14 && t / 60 < 28, `A320 to FL345 in ${(t / 60).toFixed(1)} min`);
  if (aircraft === 'a380') check(t / 60 > 16 && t / 60 < 34, `A380 to FL345 in ${(t / 60).toFixed(1)} min`);
  if (aircraft === 'a310') check(t / 60 > 16 && t / 60 < 32, `A310 to FL345 in ${(t / 60).toFixed(1)} min`);
  if (aircraft === 'b747') check(minutes[34500] > 14 && minutes[34500] < 36, `747-8 to FL345 in ${minutes[34500]?.toFixed(1) ?? 'never'} min`);
  // King Air 350: FL300 in roughly 20–35 min at 160 kt (its ceiling is 35,000 ft).
  if (aircraft === 'kingair') check(minutes[30000] > 18 && minutes[30000] < 36, `King Air to FL300 in ${minutes[30000]?.toFixed(1)} min`);
  if (skyhawk) check(minutes[10000] > 4 && minutes[10000] < 15, `Skyhawk to 10,000 ft in ${minutes[10000]?.toFixed(1)} min`);
  if (aircraft === 'tbm930') check(/^(1[0-9]|2[0-5])\./.test(marks[24000] ?? ''), `TBM 930 to FL240 in ${marks[24000] ?? 'never'}`);

  // ── The thrust sets the speed ──
  config.useConfig.setState({ flight: { ...config.DEFAULT_FLIGHT, aircraft } });
  syncRoute();
  schema.loadData(aircraft);
  const a320 = airbus(aircraft); // Airbus logic (A320 / A380 / A310)
  const act = (id, kind = 'click', dir) => sim().apply(id, kind, { node: '', dir });
  const fgc = (p) => useSim.setState((s) => ({ fgc: { ...s.fgc, ...p } }));
  const level = (throttle, patch = {}) => {
    start('cruise', { assist: false });
    useSim.setState((s) => ({ flight: { ...s.flight, alt: skyhawk ? 5000 : 20000, ias: skyhawk ? 95 : 250, vs: 0 } }));
    fgc({ vert: 'ALT', holdAlt: skyhawk ? 5000 : 20000, altSel: skyhawk ? 5000 : 20000, vnav: false, ...patch });
    fly('throttle', null, throttle);
    run(240);
    return getSimState().flight.ias;
  };
  if (!a320) {
    const [lo, hi] = [level(skyhawk ? 2.05 : idleOf(aircraft) + 0.5), level(skyhawk ? 3 : idleOf(aircraft) + 1)];
    check(hi > lo + (skyhawk ? 10 : 25), `level flight: more thrust, more speed (${Math.round(lo)} → ${Math.round(hi)} kt), whatever the speed knob says`);
  } else {
    const held = level(2, { spdManaged: false, spd: 270 });
    check(Math.abs(held - 270) < 3, `A/THR with the levers in CL holds the selected speed (${Math.round(held)} kt)`);
    const lim = level(1.3, { spdManaged: false, spd: 270 });
    check(lim < 255, `levers below CL limit the A/THR (${Math.round(lim)} kt of 270)`);
    level(1);
    check(getSimState().fgc.athr === 'OFF', 'levers at IDLE switch the A/THR off');
  }
  if (has('ap.at_arm')) {
    start('cruise', { assist: false });
    fgc({ vert: 'ALT', spd: 255, athr: 'OFF' });
    act('ap.at_arm');
    act('ap.spd');
    run(120);
    const s = getSimState();
    check(s.fgc.athr === 'ACTIVE' && Math.abs(s.flight.ias - 255) < 3, `A/T SPD holds 255 kt (${s.flight.ias.toFixed(1)} kt)`);
  }
  start('cruise', { assist: false });
  fly('throttle', null, idleOf(aircraft));
  fgc({ altSel: 35000, vert: 'FLC' });
  run(60);
  check(getSimState().flight.vs < 50, `no climb with idle thrust (${Math.round(getSimState().flight.vs)} ft/min at ${Math.round(getSimState().flight.ias)} kt)`);

  // ── NAV ──
  for (const [origin, dest] of [['KJFK', 'KBOS'], ['KDEN', 'KORD'], ['PAOM', 'PANC'], ['KSFO', 'KLAX']]) for (const scale of [1, 100]) {
    const d = navdb.distanceNm(navdb.findAirport(origin), navdb.findAirport(dest));
    config.useConfig.setState({ flight: { aircraft, origin, dest, depRwy: '', arrRwy: '', cruiseAlt: Math.min(30000, routeMod.maxCruiseFor(d, 39000)) } });
    syncRoute();
    schema.loadData(aircraft);
    const full = flow.computeStart(schema.DATA.procedures.find((p) => p.id === 'descent')).fms.act;
    start('climb');
    if (a320) fly('throttle', null, 2);
    useSim.setState((s) => ({ flaps: 0, fms: { ...s.fms, act: full }, fgc: { ...s.fgc, ap: true, altSel: 15000, vert: 'FLC', spd: climbSpd(aircraft), lat: 'NAV', vnav: false } }));
    useSim.setState({ timeScale: scale });
    const legs = lnav.activeLegs(getSimState().fms);
    let off = 0, since = 0, last = -1, seen = 0, first = -1;
    // Off track is measured on the en-route legs joined with a turn of 100° or less: the real SIDs,
    // STARs and approach transitions have tighter turns than an aircraft at climb speed can fly.
    const turnInto = (i) => (i < 2 ? 0 : Math.abs(((navdb.bearingDeg(legs[i - 1], legs[i]) - navdb.bearingDeg(legs[i - 2], legs[i - 1]) + 540) % 360) - 180));
    run(a320 || d < 900 ? (skyhawk ? 41000 : 20000) / scale : 25000 / scale, (s) => {
      const leg = lnav.activeLeg(s.fms);
      if (leg.index !== last) { last = leg.index; since = s.t; seen++; }
      // The waypoints behind the start (the first fixes of the SID) are passed at once.
      if (first < 0 && s.t > 5) (first = leg.index), (seen = 1);
      // After a turn the aircraft may need a minute and a half to settle (longer when it flies slower).
      const measured = leg.to.src === 'rte' && legs[leg.index - 1]?.src === 'rte' && turnInto(leg.index) <= 100;
      if (measured && s.t - since > (90 * 250) / climbSpd(aircraft)) off = Math.max(off, Math.abs(lnav.trackOf(s.flight, leg).xtk));
      return leg.index === legs.length - 1 && lnav.trackOf(s.flight, leg).toGo < 1;
    });
    useSim.setState({ timeScale: 1 });
    check(last === legs.length - 1 && seen === legs.length - first, `${origin}-${dest} ×${scale}: NAV flies every leg (${seen} of ${legs.length - first} from leg ${first})`);
    // The A380 turns wider: it flies the climb 10 kt faster than the A320 and is limited to the same bank.
    check(off < (aircraft === 'a380' ? 0.35 : 0.3), `… and stays on the route (at most ${off.toFixed(2)} NM off)`);
  }
  // Capture from far off the route, heading away from it.
  config.useConfig.setState({ flight: { ...config.DEFAULT_FLIGHT, aircraft } });
  syncRoute();
  schema.loadData(aircraft);
  start('cruise');
  const leg0 = lnav.activeLeg(getSimState().fms);
  const c0 = lnav.trackOf(getSimState().flight, leg0).course;
  useSim.setState((s) => ({ flight: { ...s.flight, ...navdb.movePoint(s.flight, c0 + 90, 6), hdg: (c0 + 120) % 360 } }));
  fgc({ lat: 'HDG' });
  act(a320 ? navButton() : has('ap.lnav') ? 'ap.lnav' : 'ap.nav');
  run(420);
  const x = lnav.trackOf(getSimState().flight, lnav.activeLeg(getSimState().fms)).xtk;
  check(Math.abs(x) < 0.2, `NAV captures the route from 6 NM away (${x.toFixed(2)} NM off after 7 min)`);

  // Direct to.
  start('cruise');
  const legs = lnav.activeLegs(getSimState().fms);
  const target = legs[getSimState().fms.activeLeg + 1];
  fgc({ lat: a320 ? 'HDG' : 'NAV' });
  for (const k of DIRECT_KEYS[PROFILES[aircraft].fms.kind]) sim().cdu(k);
  check(getSimState().fgc.lat === 'NAV' && lnav.activeLeg(getSimState().fms).to.ident === target.ident, `DIR: ${target.ident} is the active waypoint`);
  run(40);
  const f1 = getSimState().flight;
  const err = Math.abs(((navdb.bearingDeg(f1, target) - f1.hdg + 540) % 360) - 180);
  check(err < 2, `flies straight to ${target.ident} (${err.toFixed(1)}° off the bearing)`);

  // ── Free flight: the last two starts, hands off ──
  trainer.getState().startFree('descent');
  const t0 = getSimState();
  const iaf = lnav.activeLegs(t0.fms).find((l, i) => i >= t0.fms.activeLeg && l.alt && l.src !== 'sid');
  check(!t0.flight.onGround && t0.flight.alt === routeMod.currentRoute().cruiseAlt && t0.fgc.ap, `top of descent: level at ${t0.flight.alt} ft`);
  if (!iaf) {
    check(false, aircraft + ' descent start has no remaining altitude constraint');
    continue;
  }
  fgc({ altSel: iaf.alt.ft });
  act(a320 ? desButton() : 'ap.vnav');
  let fast = 0;
  const wait = run(300, (s) => { fast = Math.max(fast, Math.abs(s.flight.ias - t0.flight.ias)); return s.fgc.vert === 'VPTH'; });
  check(wait != null && fast < 15, `the descent starts after ${wait?.toFixed(0)} s (speed within ${fast.toFixed(0)} kt)`);
  if (!a320) fly('throttle', null, idleOf(aircraft));
  const down = run(1500, (s) => s.fgc.vert === 'ALT' && s.flight.alt < iaf.alt.ft + 100);
  const e = getSimState().flight;
  check(down != null, `levels off at ${Math.round(e.alt)} ft for ${iaf.ident} (${Math.round(e.ias)} kt)`);
  trainer.getState().startFree('final');
  const v0 = getSimState().flight.ias;
  let dv = 0;
  const landed = run(200, (s) => { if (!s.flight.onGround && s.flight.agl > 100) dv = Math.max(dv, Math.abs(s.flight.ias - v0)); return s.flight.onGround; });
  const l1 = getSimState().landing;
  check(landed != null && l1.vs > -400, `final approach: lands by itself at ${l1?.vs} ft/min`);
  check(dv < 15, `… at a steady speed (within ${dv.toFixed(0)} kt of ${Math.round(v0)})`);
}
await server.close();
console.log(`${problems} problem(s).`);
process.exit(problems ? 1 : 0);
