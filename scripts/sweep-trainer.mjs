// Exercise the trainer layer that direct simulation replay bypasses.
import assert from 'node:assert/strict';
import { Group } from 'three';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error' });
try {
  const load = path => server.ssrLoadModule(path);
  const { useConfig, DEFAULT_FLIGHT } = await load('/src/config.ts');
  const { useSim, getSimState: state, checkExpect } = await load('/src/sim/sim.ts');
  const { loadAircraft } = await load('/src/aircraft/load.ts');
  const { AIRCRAFT_IDS } = await load('/src/aircraft/ids.ts');
  for (const id of AIRCRAFT_IDS) await loadAircraft(id);
  const { DATA, NODE_TO_CONTROL } = await load('/src/data/schema.ts');
  const { useTrainer, initTrainer, currentStep, highlightActive, highlightTargets } = await load('/src/store.ts');
  const ui = useTrainer.getState;
  const info = controlId => ({ controlId, nodeName: DATA.controls[controlId].nodes[0], path: [] });
  for (const aircraft of AIRCRAFT_IDS) {
    useConfig.setState({ flight: { ...DEFAULT_FLIGHT, aircraft } });
    useTrainer.setState({ mode: 'learn', openControls: false });
    initTrainer();
    const procedures = DATA.procedures;
    function check(label, test) {
      try { test(); }
      catch (error) {
        console.error(aircraft, label, ui().procedureId, currentStep(ui())?.id, error.message);
        process.exitCode = 1;
      }
    }
    check('Learn targets and callouts', () => {
      for (const proc of procedures) {
        ui().selectProcedure(proc.id);
        for (const [index, step] of proc.steps.entries()) {
          ui().goToStep(index);
          assert.equal(currentStep(ui())?.id, step.id);
          assert.ok(highlightActive(ui()));
          assert.equal(ui().calloutClosed, false);
          const targets = highlightTargets(step, ui().clickedTargets);
          if (step.kind === 'cdu' || step.targets.length) assert.ok(targets.length, 'missing highlight');
          for (const id of [...targets, ...(step.frame ?? [])])
            assert.ok(DATA.controls[id]?.nodes.length, `missing model binding for ${id}`);
          ui().closeCallout();
          assert.ok(ui().calloutClosed);
        }
      }
    });
    check('Jump out of a partial FMS entry', () => {
      const fms = procedures.find(p => p.steps.some(step => step.kind === 'cdu'));
      ui().selectProcedure(fms.id);
      ui().goToStep(fms.steps.findIndex(step => step.kind === 'cdu' && step.keys.some(k => k.includes('KJFK'))));
      assert.equal(currentStep(ui())?.kind, 'cdu');
      if (aircraft === 'a380') ui().cduKey('R1');
      ui().cduKey('K');
      ui().cduKey('J');
      assert.equal(state().fms.mcdu?.mfdEdit?.text ?? state().fms.scratch, 'KJ');
      ui().selectProcedure('engine-start');
      assert.equal(state().fms.mcdu?.mfdEdit, undefined);
      assert.equal(state().fms.scratch, '');
      assert.equal(ui().procedureId, 'engine-start');
    });
    check('Practice navigation and open controls', () => {
      ui().setMode('learn');
      ui().selectProcedure(procedures[0].id);
      useSim.getState().replace({ ...state(), yokeHidden: [true, false] });
      ui().selectProcedure('descent');
      assert.deepEqual(state().yokeHidden, [true, false]);
      ui().setMode('practice');
      const before = structuredClone(state());
      const { seatRequest, focusRequest } = ui();
      ui().selectProcedure(procedures[0].id);
      ui().goToStep(1);
      ui().skip();
      assert.deepEqual(state(), before);
      assert.deepEqual([ui().seatRequest, ui().focusRequest], [seatRequest, focusRequest]);
      assert.equal(highlightActive(ui()), false);
      ui().selectProcedure('descent');
      ui().goToStep(3);
      const knob = info(DATA.controls.hdg_knob ? 'hdg_knob' : 'fcu.hdg');
      // Avoid the Airbus managed-heading sentinel (zero syncs to the aircraft on first turn).
      const heading = 120;
      useSim.getState().replace({ ...state(), fgc: { ...state().fgc, hdgBug: heading } });
      assert.ok(!currentStep(ui()).targets.includes(knob.controlId));
      useTrainer.setState({ openControls: true });
      ui().wheel(knob, 1, false);
      assert.equal(state().fgc.hdgBug, (heading + 1) % 360, 'heading wheel ignored');
      ui().wheel(knob, -1, false);
      assert.equal(state().fgc.hdgBug, heading);
      const brake = state().parkBrake;
      ui().click(info('parking_brake'));
      assert.equal(state().parkBrake, !brake, 'off-step click ignored');
    });
    check('Independent Practice assists', () => {
      const { help } = useConfig.getState();
      try {
        for (const configure of [true, false]) {
          ui().setMode('learn');
          ui().selectProcedure(procedures[0].id);
          const cold = state();
          useConfig.setState({ help: { ...help, practice: { configure, teleport: !configure } } });
          ui().setMode('practice');
          ui().selectProcedure('descent');
          assert.equal(state().flight.onGround, configure);
          assert.equal(state().fgc.ap, configure ? true : cold.fgc.ap);
          if (configure) assert.deepEqual(state().flight, cold.flight);
          else assert.deepEqual(state().sys, cold.sys);
        }
      } finally {
        useConfig.setState({ help });
      }
    });
    check('Confirm an already-set brake without releasing it', () => {
      const proc = procedures.find(p => p.steps.some(s => s.expect?.parkBrake === true && s.targets.includes('parking_brake')));
      assert.ok(proc, 'missing brake lesson');
      const index = proc.steps.findIndex(s => s.expect?.parkBrake === true && s.targets.includes('parking_brake'));
      ui().selectProcedure(proc.id);
      useSim.getState().replace({ ...state(), parkBrake: true });
      ui().goToStep(index);
      assert.ok(ui().entrySatisfied);
      ui().click(info('parking_brake'));
      assert.equal(state().parkBrake, true);
      assert.ok(ui().completed || ui().stepIndex === index + 1);
    });
    function selector(stepId, control, read, positions, gesture) {
      check(stepId, () => {
        ui().setMode('learn');
        const proc = procedures.find(p => p.id === 'engine-start');
        ui().selectProcedure(proc.id);
        const index = proc.steps.findIndex(step => step.id === stepId);
        assert.ok(index >= 0, 'missing selector step');
        ui().goToStep(index);
        const step = currentStep(ui());
        for (const [i, position] of positions.entries()) {
          if (i) ui().click(info(control), gesture);
          assert.equal(read(state()), position, `wrong detent after ${i} gestures`);
          assert.equal(checkExpect(state(), step.expect).ok, i === positions.length - 1, 'wrong completion state');
        }
      });
    }
    if (['a320', 'a380'].includes(aircraft)) {
      selector('mode', 'eng.mode', s => s.sys.engStart.mode, [1, 2], 'click');
      selector('norm', 'eng.mode', s => s.sys.engStart.mode, [2, 1], 'rclick');
    }
    if (aircraft === 'a310') {
      const { indexModel, registry } = await load('/src/scene/registry.ts');
      check('Captain MCDU framing and duplicate key bindings', () => {
        const root = new Group();
        const keys = ['PUSH_MCDUL_R1', 'PUSH2_MCDUL_R1'];
        for (const name of keys) root.add(Object.assign(new Group(), { name }));
        indexModel(root, keys);
        assert.deepEqual(registry.byControl.get('cdu.r1').map(o => o.name), [keys[0]]);
        for (const name of keys) assert.equal(NODE_TO_CONTROL.get(name), 'cdu.r1');
      });
      selector('mode', 'eng.mode', s => s.sys.engStart.mode, [1, 0, 2], 'rclick');
      selector('norm', 'eng.mode', s => s.sys.engStart.mode, [2, 0, 1], 'click');
    }
    if (aircraft === 'tbm930') {
      // Use the published panel order as the independent reference, never the
      // simulator's numeric encoding (OFF=0, AUTO=1, ON=2).
      check('AUX BP instructions', () => {
        const order = DATA.controls['fuel.aux_bp'].instructions.match(/\b(?:OFF|ON|AUTO)\b/g);
        assert.ok(order && order.length === 3, 'expected three named pump detents');
        assert.deepEqual([...order].sort(), ['AUTO', 'OFF', 'ON']);
        assert.equal(order[0], 'OFF');
        const onInMiddle = order[1] === 'ON';
        const read = s => s.sys.pt6.auxBp;
        selector('aux_bp', 'fuel.aux_bp', read, onInMiddle ? [0, 2] : [0, 1, 2], 'click');
        selector('aux_auto', 'fuel.aux_bp', read, [2, 1], onInMiddle ? 'click' : 'rclick');
      });
    }
    if (aircraft === 'a380') {
      const { activeLegs } = await load('/src/sim/lnav.ts');
      check('RJTT–RJNO runway 26 arrival and ILS capture', () => {
        useConfig.setState({ flight: { ...DEFAULT_FLIGHT, aircraft, origin: 'RJTT', dest: 'RJNO', depRwy: '', arrRwy: '26' } });
        ui().setMode('learn');
        initTrainer();
        ui().selectProcedure('descent');
        const legs = activeLegs(state().fms).map(l => l.ident);
        assert.ok(legs.join(' ').includes('SAIGO KASAZ CF26'), 'arrival legs: ' + legs.join(' '));
        ui().selectProcedure('approach');
        ui().goToStep(procedures.find(p => p.id === 'approach').steps.findIndex(s => s.id === 'appr'));
        ui().click(info('fcu.appr'));
        assert.ok(state().fgc.appr, 'APPR did not arm');
        for (let i = 0; i < 4000 && state().fgc.vert !== 'GS'; i++) useSim.getState().tick(0.1);
        assert.equal(state().fgc.lat, 'LOC');
        assert.equal(state().fgc.vert, 'GS');
      });
    }
    ui().holdStep();
    console.log(aircraft, procedures.length, 'procedures inspected');
  }
} finally {
  await server.close();
}
