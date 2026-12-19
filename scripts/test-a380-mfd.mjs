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
  const untouched = s.fms;
  press(...'PANC', 'DIV', ...'KSEA');
  assert.equal(s.fms, untouched);
  tap(151, 180, 'R1');
  press(...'PANC', 'DIV', ...'KSEA', 'ENT');
  assert.equal(s.fms.act.origin, null);
  assert.equal(s.fms.act.dest, null);
  press('BACK');
  tap(151, 180, 'R1');
  press(...'PANX', 'CLR', 'C');
  assert.equal(s.fms.scratch, '');
  assert.equal(s.fms.mcdu.mfdEdit.text, 'PANC');
  tap(285, 180, 'R2');
  assert.equal(s.fms.act.origin, 'PANC');
  press(...'KSEA', 'ENT');
  assert.equal(s.fms.act.dest, 'KSEA');
  assert.equal(s.fms.mcdu.mfdEdit, undefined);
  assert.equal(definitionOf('a380').fms.keyboard({ key: 'Enter' }), 'ENT');
  tap(210, 134, 'L3');
  press(...'TRN123', 'ENT');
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
  tap(204, 187, 'R1');
  press(...'361', 'ENT');
  assert.equal(s.fms.mcdu.zfwcg, null);
  tap(488, 187, 'R3');
  press(...'37', 'ENT');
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
  tap(110, 297, 'L1');
  press(...'145', 'ENT');
  assert.equal(s.fms.mcdu.v1, 145);
  tap(165, 488, 'R5');
  press('3', '5', 'DOT', '2', 'ENT');
  assert.equal(s.fms.mcdu.takeoffCg, 35.2);
  tap(537, 244, 'R1');
  press('1', '0', '0', 'ENT');
  assert.equal(s.fms.mcdu.takeoffShift, 100);
  tap(476, 196, 'PERFAPPR');
  assert.equal(s.fms.page, 'PERFAPPR');
  tap(216, 51, 'MFD_POSITION');
  tap(209, 94, 'RADNAV');
  assert.equal(s.fms.page, 'RADNAV');
  tap(57, 774, 'MSG');
  tap(57, 774, 'MSG');
  assert.equal(s.fms.mcdu.mfdMenu, undefined);
  // Check both EFIS atlas rectangles, including horizontal spacing.
  const words = [];
  const ctx = {
    fillRect() {},
    fillText(word, x, y) {
      words.push({ word, x, y });
    },
  };
  definitionOf('a380').displays.draw('fcu', ctx, 2048, 1024, s);
  for (const offset of [0, 10]) {
    assert.deepEqual(
      words.slice(offset, offset + 10).map((t) => t.word),
      ['CSTR', 'WPT', 'VORD', 'NDB', 'ARPT', 'VOR1', 'WX', 'TERR', 'TRAF', 'VOR2'],
    );
    for (let j = 0; j < 5; j++) {
      const top = words[offset + j],
        bottom = words[offset + j + 5];
      assert.equal(top.x, bottom.x);
      assert.ok(bottom.y > top.y);
      if (j) assert.ok(Math.abs(top.x - words[offset + j - 1].x - 2048 * 0.094) < 0.001);
    }
  }
  console.log('A380 MFD pointer and KCCU checks passed.');
} finally {
  await server.close();
}
