import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
try {
  const load = path => server.ssrLoadModule('/src/' + path + '.ts');
  const config = await load('config');
  const sim = await load('sim/sim');
  const { loadAircraft } = await load('aircraft/load');
  await loadAircraft('a310');
  config.useConfig.setState({ flight: { aircraft: 'a310', origin: 'EDDM', dest: 'EDDH', depRwy: '', arrRwy: '', cruiseAlt: 30000 } });
  const { A310_DISPLAYS } = await load('aircraft/a310/displays');
  const { renderFms } = await load('fms/unit');
  const store = () => sim.useSim.getState();
  const state = sim.getSimState;
  const click = (id, kind = 'click') => store().apply(id, kind, { node: '' });
  const keys = (...seq) => seq.forEach(key => store().cdu(key));
  const screen = () => renderFms(state().fms, sim.fmsContext(state()));
  const tick = seconds => {
    for (let i = 0; i < seconds * 10; i++) store().tick(0.1);
  };
  store().replace(sim.initialSim('a310'));
  keys('INIT');
  assert.equal(state().fms.page, 'STATUS');
  for (const control of ['bat1', 'bat2', 'bat3', 'ext_pwr']) click('elec.' + control);
  assert.equal(screen().title.center[0].t, 'A310-300');
  keys('MENU', 'L6');
  assert.equal(state().fms.page, 'STATUS');
  keys('MENU', 'L1', 'R1');
  assert.equal(state().fms.msg, 'FORMAT ERROR');
  keys('CLR', ...'EDDM', 'DIV', ...'EDDH', 'R1');
  assert.equal(screen().rows[0].data.left[0].t, 'NONE');
  keys('R6');
  assert.equal(screen().rows[2].data.left[0].t, 'N4821.2');
  assert.equal(screen().rows[2].data.right[0].t, 'E01147.2');
  keys('R4');
  assert.equal(state().fms.msg, 'CHECK IRS POSITION');
  keys('CLR');
  for (const n of [1, 2, 3]) click('adirs.' + n);
  tick(50);
  assert.equal(state().sys.adirs.align, 0);
  const moving = sim.replayCdu({ ...state(), flight: { ...state().flight, gs: 5 } }, ['R4']);
  assert.equal(moving.fms.msg, 'CHECK IRS POSITION');
  keys('R4');
  assert.equal(screen().rows[3].data.right, undefined);
  tick(46);
  assert.equal(state().sys.adirs.align, 1);
  keys('3', '0', 'L4', '3', '0', '0', 'L5', ...'TRN123', 'L6');
  assert.equal(state().fms.mcdu.ci, 30);
  assert.equal(state().fms.crzAlt, 30000);
  assert.equal(state().fms.mcdu.fltNbr, 'TRN123');
  click('adirs.1', 'rclick');
  tick(1);
  assert.equal(state().sys.adirs.align, 0);
  assert.equal(state().fms.mcdu.irsAccepted, false);
  const draw = id => {
    const labels = [];
    const g = new Proxy({ fillText: value => labels.push(value) }, { get: (obj, k) => obj[k] ?? (() => {}) });
    A310_DISPLAYS.draw(id, g, 768, 768, state());
    return labels;
  };
  for (const [key, title] of Object.entries({ elec: 'ELEC AC', dc: 'ELEC DC', bleed: 'AIR BLEED', cond: 'AIR COND', press: 'CAB PRESS' })) {
    click('ecam.' + key);
    assert.ok(draw('sd').includes(title));
    click('ecam.' + key);
    assert.equal(state().sys.ecam.manual, false);
  }
  click('lights.ann');
  assert.ok(draw('fuel').includes('88888'));
  click('lights.ann', 'rclick');
  assert.ok(!draw('fuel').includes('88888'));
  click('radio.vhf1_khz');
  click('radio.code_right');
  assert.ok(draw('radios').includes('121.925'));
  assert.ok(draw('radios').includes('2001'));
  assert.ok(draw('loadsheet').includes('EDDH'));
  console.log('A310 preparation checks passed');
} finally {
  await server.close();
}
