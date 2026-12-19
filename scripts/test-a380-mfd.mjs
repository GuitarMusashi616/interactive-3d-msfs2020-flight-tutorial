import * as THREE from 'three';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
try {
  const load = (path) => server.ssrLoadModule(path);
  const sim = await load('/src/sim/sim.ts');
  const { loadAircraft } = await load('/src/aircraft/load.ts');
  await loadAircraft('a380');
  const { definitionOf } = await load('/src/aircraft/definitions.ts');
  const { cduHit } = definitionOf('a380').displays;
  const { CDU_KEYS } = await load('/src/fms/types.ts');
  let s = sim.initialSim('a380');
  const press = (...keys) => {
    s = sim.replayCdu(s, keys);
  };
  function tap(x, y, expected) {
    const key = cduHit(s, x / 640, y / 800);
    assert.equal(key, expected, s.fms.page + ' at ' + x + ', ' + y);
    assert.ok(CDU_KEYS.includes(key));
    press(key);
  }
  assert.equal(s.fms.page, 'DATA');
  tap(65, 53, 'MFD_ACTIVE');
  tap(60, 95, 'INIT');
  press(...'KJFK');
  tap(151, 180, 'MFD_FROM');
  press(...'KBOS');
  tap(285, 180, 'MFD_TO');
  assert.equal(s.fms.act.origin, 'KJFK');
  assert.equal(s.fms.act.dest, 'KBOS');
  press(...'TRN123');
  tap(210, 134, 'L3');
  assert.equal(s.fms.mcdu.fltNbr, 'TRN123');
  tap(174, 580, 'MFD_DEP');
  tap(59, 292, 'L2');
  assert.ok(s.fms.mod.depRwy);
  tap(548, 249, 'MFD_TAB2');
  assert.equal(s.fms.mcdu.depTab, 'TRANS');
  tap(530, 712, 'R6');
  assert.equal(s.fms.page, 'AFPLN');
  assert.equal(s.fms.mod, null);
  tap(61, 710, 'INIT');
  tap(178, 655, 'NEXT');
  press(...'361', 'DIV', ...'37');
  tap(204, 187, 'R1');
  assert.equal(s.fms.mcdu.zfw, 361);
  assert.equal(s.fms.mcdu.zfwcg, 37);
  tap(68, 715, 'PREV');
  tap(203, 701, 'PERFTO');
  const cockpit = definitionOf('a380').cockpit;
  const root = new THREE.Group();
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.25));
  glass.name = 'SCREEN_DU_MFDL';
  root.add(glass);
  cockpit.addParts(root);
  cockpit.updateParts(root, s);
  const anchor = root.getObjectByName('MFD_CPT_LSK1_L');
  assert.ok(anchor.visible);
  const position = new THREE.Vector3().setFromMatrixPosition(anchor.matrix);
  assert.equal(cduHit(s, position.x / 0.2 + 0.5, position.y / 0.25 + 0.5), 'L1');
  press(...'145');
  tap(110, 297, 'L1');
  assert.equal(s.fms.mcdu.v1, 145);
  tap(476, 196, 'PERFAPPR');
  assert.equal(s.fms.page, 'PERFAPPR');
  tap(216, 51, 'MFD_POSITION');
  tap(209, 94, 'RADNAV');
  assert.equal(s.fms.page, 'RADNAV');
  tap(57, 774, 'MSG');
  tap(57, 774, 'MSG');
  assert.equal(s.fms.mcdu.mfdMenu, undefined);
  console.log('A380 MFD pointer and KCCU checks passed.');
} finally {
  await server.close();
}
