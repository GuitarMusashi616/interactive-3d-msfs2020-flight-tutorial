// Exercise the trainer layer that direct simulation replay bypasses.
import assert from 'node:assert/strict';
import { Group, Mesh, MeshBasicMaterial, PerspectiveCamera } from 'three';
import { createServer } from 'vite';
import { produce } from 'immer';

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error' });
try {
  const load = path => server.ssrLoadModule(path);
  const { useConfig, DEFAULT_FLIGHT } = await load('/src/config.ts');
  const sim = await load('/src/sim/sim.ts');
  const { useSim, getSimState: state, checkExpect, cruiseAltOf } = sim;
  const { distanceNm, findAirport } = await load('/src/sim/navdb.ts');
  const { ilsGeometry } = await load('/src/sim/geo.ts');
  const { activeLegs } = await load('/src/sim/lnav.ts');
  const { PROFILES } = await load('/src/aircraft/index.ts');
  const { loadAircraft } = await load('/src/aircraft/load.ts');
  const { AIRCRAFT_IDS } = await load('/src/aircraft/ids.ts');
  for (const id of AIRCRAFT_IDS) await loadAircraft(id);
  const { DATA, NODE_TO_CONTROL } = await load('/src/data/schema.ts');
  const { useTrainer, initTrainer, currentStep, highlightActive, highlightTargets } = await load('/src/store.ts');
  const ui = useTrainer.getState;
  {
    // Manual flight: quick wheel notches merged into one event by a busy frame were applied as one step.
    const { wheelNotches } = await load('/src/scene/pick.ts');
    assert.deepEqual([100, -100, 4, 200, -300, 120, 0].map(d => wheelNotches(d)), [1, 1, 1, 2, 3, 1, 1], 'pixel deltas');
    assert.deepEqual([3, 6, -9].map(d => wheelNotches(d, 1)), [1, 2, 3], 'line deltas');
  }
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
      ui().setCduFocused(true);
      ui().selectProcedure('engine-start');
      assert.equal(ui().cduFocused, false, 'the keyboard stays on the CDU after the jump');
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
    // Two-position switches only switch ON with a left-click and OFF with a right-click. A "How:" text
    // that only says "click" (or "toggle") sends the pilot the wrong way when the lesson wants it OFF.
    check('Written gestures of left-on / right-off switches', () => {
      const base = sim.applyPreset(sim.initialSim(aircraft), 'gate');
      const bad = [];
      for (const [id, act] of Object.entries(sim.modelOf(base).actions)) {
        const control = DATA.controls[id];
        if (!control?.instructions || !act.click || !act.rclick) continue;
        let first, second;
        const once = produce(base, d => { first = act.click(d, {}); });
        produce(once, d => { second = act.click(d, {}); });
        if (![first, second].some(m => typeof m === 'string' && m.startsWith('Already'))) continue;
        const texts = [control.instructions, ...procedures.flatMap(p => p.steps.filter(s => s.targets.includes(id) && s.instructions).map(s => s.instructions))];
        for (const text of texts) if (/toggle/i.test(text) || !/right-click/i.test(text)) bad.push(`${id}: ${text}`);
      }
      assert.deepEqual(bad, []);
    });
    // The approach lessons cue each flap stage on the PFD speeds (green dot, S, F): the managed speed has to
    // get there, or the cue never comes.
    if (['a320', 'a380', 'a310'].includes(aircraft)) {
      const { a320Vspeeds, a320SpeedTarget } = await load('/src/aircraft/airbus/sim.ts');
      check('Approach managed speed reaches each flap cue', () => {
        ui().setMode('learn');
        ui().selectProcedure('approach');
        const start = state();
        const marks = a320Vspeeds(start);
        for (const [flaps, cue] of [[0, marks.o], [1, marks.s], [2, marks.f]]) {
          const target = a320SpeedTarget({ ...start, flaps, fgc: { ...start.fgc, spdManaged: true } });
          assert.ok(target <= cue, `CONF ${flaps}: managed ${target} kt, cue ${Math.round(cue)} kt`);
        }
      });
    }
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
      const pick = await load('/src/scene/pick.ts');
      check('Captain MCDU framing and duplicate key bindings', () => {
        const root = new Group();
        const keys = ['PUSH_MCDUL_R1', 'PUSH2_MCDUL_R1'];
        for (const name of keys) root.add(Object.assign(new Group(), { name }));
        indexModel(root, keys);
        assert.deepEqual(registry.byControl.get('cdu.r1').map(o => o.name), [keys[0]]);
        for (const name of keys) assert.equal(NODE_TO_CONTROL.get(name), 'cdu.r1');
      });
      check('MCDU screen click through the instrument glass', () => {
        const { pickControl } = pick;
        const root = new Group();
        const screen = new Mesh(undefined, new MeshBasicMaterial());
        screen.name = 'FMS1_SCREEN';
        const glass = new Mesh(undefined, Object.assign(new MeshBasicMaterial({ transparent: true, opacity: 0.57 }), { name: 'gauge_glass' }));
        glass.name = 'Glass';
        root.add(screen, glass);
        indexModel(root, ['FMS1_SCREEN', 'Glass']);
        const proc = procedures.find(p => p.steps.some(s => s.id === 'pair'));
        ui().selectProcedure(proc.id);
        ui().goToStep(proc.steps.findIndex(s => s.id === 'pair'));
        const hit = pickControl([{ object: glass }, { object: screen }], 0, 0, new PerspectiveCamera(), 100, 100);
        assert.equal(hit?.controlId, 'cdu.screen', `the click lands on ${hit?.nodeName}`);
        ui().click(hit);
        assert.equal(ui().cduFocused, true);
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
    // Manual practice flight CJ4 EDDF–EGLL: the TO after an airway sits on the airway's line (no NEXT), and the
    // instructions say NEXT exactly when the keys have it.
    check('Route entry NEXT wording (EDDF–EGLL)', () => {
      useConfig.setState({ flight: { ...DEFAULT_FLIGHT, aircraft, origin: 'EDDF', dest: 'EGLL', depRwy: '', arrRwy: '' } });
      initTrainer();
      for (const step of DATA.procedures.flatMap(p => p.steps).filter(s => s.kind === 'cdu' && /^(via|to)-\d/.test(s.id)))
        assert.equal(/\bNEXT\b/.test(step.instruction), step.keys.includes('NEXT'), `${step.id}: "${step.instruction}" keys ${step.keys}`);
    });
    useConfig.setState({ flight: { ...DEFAULT_FLIGHT, aircraft } });
    initTrainer();
    check('Heading bug step explains reaching the exact runway heading', () => {
      for (const step of DATA.procedures.flatMap(p => p.steps).filter(s => s.expect && typeof s.expect['fgc.hdgBug'] === 'number'))
        if (/sync/i.test(step.instruction)) assert.match(step.instruction, /scroll/i, `${step.id}: push-to-sync alone gives the present heading, not exactly ${step.expect['fgc.hdgBug']}`);
    });
    if (DATA.controls['ap.flc'] && procedures.find(p => p.id === 'climb')?.steps.some(s => s.id === 'flc')) {
      check('FLC at the selected altitude captures ALT; the FLC step takes ALTS', () => {
        useTrainer.setState({ mode: 'learn' });
        ui().selectProcedure('climb');
        ui().goToStep(DATA.procedures.find(p => p.id === 'climb').steps.findIndex(s => s.id === 'flc'));
        const alt = Math.round(state().flight.alt);
        useSim.setState((s) => ({ gear: 'UP', flaps: 0, flight: { ...s.flight, onGround: false, vs: 0 }, fgc: { ...s.fgc, ap: true, altSel: alt + 30, vert: 'ALT', holdAlt: alt } }));
        ui().click(info('ap.flc'));
        useSim.getState().tick(0.1);
        const step = currentStep(ui());
        assert.equal(step?.id, 'flc');
        assert.ok(checkExpect(state(), step.expect).ok, 'FLC step not satisfied by ' + state().fgc.vert);
        for (let i = 0; i < 600 && state().fgc.vert !== 'ALT'; i++) useSim.getState().tick(0.1);
        assert.equal(state().fgc.vert, 'ALT', `stuck in ${state().fgc.vert} at ${Math.round(state().flight.alt)} ft (ALT SEL ${alt + 30})`);
        // Climbing into the capture band: FLC goes straight to ALTS, which the step accepts.
        useSim.setState((s) => ({ flight: { ...s.flight, vs: 2400 }, fgc: { ...s.fgc, altSel: Math.round(s.flight.alt) + 250, vert: 'PIT' } }));
        ui().click(info('ap.flc'));
        useSim.getState().tick(0.1);
        assert.equal(state().fgc.vert, 'ALTS');
        assert.ok(checkExpect(state(), currentStep(ui()).expect).ok, 'FLC step not satisfied by ALTS');
      });
    }
    // Manual practice flight CJ4 EDDF–EGLL: "click to pull / push" while a left-click on a set brake is refused.
    if (DATA.controls.parking_brake) {
      check('Parking brake text names the gesture that releases it', () => {
        useSim.setState({ parkBrake: true });
        useSim.getState().apply('parking_brake', 'click', { node: DATA.controls.parking_brake.nodes[0] });
        if (!state().parkBrake) return;
        useSim.getState().apply('parking_brake', 'rclick', { node: DATA.controls.parking_brake.nodes[0] });
        assert.equal(state().parkBrake, false, 'right-click does not release it either');
        assert.match(DATA.controls.parking_brake.instructions ?? '', /right-click/i, 'control instructions');
        for (const step of DATA.procedures.flatMap(p => p.steps).filter(s => s.expect?.parkBrake === false && s.targets.includes('parking_brake')))
          assert.match(step.instruction, /right-click/i, step.id);
        useSim.setState({ parkBrake: true });
      });
    }
    // Manual practice flight CJ4 EDDF–EGLL: the Auto cruise level (FL420) was out of reach at the lesson's 250 kt.
    if (DATA.controls['ap.flc'] && !PROFILES[aircraft].managedSpeed) {
      check('FLC climb reaches the Auto cruise level before the descent (EDDF–EGLL)', () => {
        const flight = { ...DEFAULT_FLIGHT, aircraft, origin: 'EDDF', dest: 'EGLL', depRwy: '', arrRwy: '', cruiseAlt: 0 };
        useConfig.setState({ flight });
        initTrainer();
        useTrainer.setState({ mode: 'learn' });
        ui().selectProcedure('climb');
        const climb = DATA.procedures.find(p => p.id === 'climb');
        const spd = climb.steps.map(s => s.expect?.['fgc.spd']).filter(v => typeof v === 'number').at(-1);
        const target = cruiseAltOf(flight);
        const [a, b] = [findAirport('EDDF'), findAirport('EGLL')];
        // Top of descent at ~318 ft/NM, as maxCruiseFor plans it.
        const budget = distanceNm(a, b) * 0.85 - target / 318;
        let nm = distanceNm(state().flight, a);
        useSim.setState((s) => ({ gear: 'UP', flaps: 0, fgc: { ...s.fgc, ap: true, altSel: target, vert: 'FLC', spd, lat: 'ROL' } }));
        for (let t = 0; t < 5400 && state().fgc.vert !== 'ALT'; t += 0.2) {
          useSim.getState().tick(0.2);
          nm += (state().flight.gs * 0.2) / 3600;
        }
        assert.equal(state().fgc.vert, 'ALT', `${spd} kt FLC stalled at ${Math.round(state().flight.alt)} ft (Auto ${target})`);
        assert.ok(nm <= budget, `reached ${target} after ${Math.round(nm)} NM; descent planned from ${Math.round(budget)} NM`);
      });
      useConfig.setState({ flight: { ...DEFAULT_FLIGHT, aircraft } });
      initTrainer();
    }
    // Manual practice flight CJ4 EDDF–EGLL, flown on from the descent lesson: the NAV source switch dropped NAV to
    // ROL 8 NM off the final course, and LOC armed from NAV grabbed the beam on the BIG09 transition's outbound leg.
    const appr = DATA.procedures.find(p => p.id === 'approach');
    const srcStep = appr?.steps.find(s => s.expect && 'fgc.navSource' in s.expect);
    if (srcStep && !PROFILES[aircraft].managedSpeed) {
      check('Continuous arrival: NAV source + APPR from the descent captures LOC then GS (EDDF–EGLL)', () => {
        useConfig.setState({ flight: { ...DEFAULT_FLIGHT, aircraft, origin: 'EDDF', dest: 'EGLL', depRwy: '', arrRwy: '', cruiseAlt: 0 } });
        initTrainer();
        useTrainer.setState({ mode: 'learn' });
        ui().selectProcedure('descent');
        useSim.setState((s) => ({ fgc: { ...s.fgc, altSel: 2500, vnav: true } }));
        const iaf = activeLegs(state().fms).findIndex(l => l.ident === 'BIG');
        let armed = false, ils = null;
        for (let t = 0; t < 4000; t += 0.2) {
          useSim.getState().tick(0.2);
          const s = state();
          if (s.fgc.vert === 'VPTH' && s.levers[0] > 0) useSim.setState((d) => ({ levers: d.levers.map(() => 0) }));
          ils = ilsGeometry(s);
          if (!armed && s.fms.activeLeg > iaf && s.fgc.vert === 'ALT' && s.flight.alt < 7500) {
            armed = true;
            assert.equal(s.fgc.lat, 'NAV');
            useSim.setState((d) => ({ fms: { ...d.fms, nav1: ils.rw.ils.freq } }));
            useSim.getState().apply(srcStep.targets[0], 'click', { node: '' });
            assert.equal(state().fgc.lat, 'NAV', 'the NAV source switch dropped NAV');
            useSim.getState().apply('ap.appr', 'click', { node: '' });
          }
          if (armed && s.fgc.lat === 'LOC' && ils?.along > 6) assert.ok(Math.abs(ils.xtkNm) < 2.5 && ils.gsDev < 0.6, `LOC captured ${ils.xtkNm.toFixed(1)} NM off, ${ils.gsDev.toFixed(1)} dots high`);
          if (armed && s.fgc.vert === 'GS' && ils && ils.along < 3) break;
        }
        assert.ok(armed, 'never levelled after BIG');
        assert.equal(`${state().fgc.lat}/${state().fgc.vert}`, 'LOC/GS', `at ${Math.round(state().flight.alt)} ft, ${ils?.along.toFixed(1)} NM out`);
        assert.ok(ils.along < 3 && Math.abs(ils.locDev) < 0.2 && Math.abs(ils.gsDev) < 0.2, `along ${ils.along.toFixed(1)} loc ${ils.locDev.toFixed(2)} gs ${ils.gsDev.toFixed(2)}`);
      });
      useConfig.setState({ flight: { ...DEFAULT_FLIGHT, aircraft } });
      initTrainer();
    }
    // Manual flight CJ4 EDDF–EGLL (open defects): a switch that refuses a left-click needs a step text that names
    // the right-click ("Retract the speedbrake", "Press … to STOP" while only a right-click does it).
    check('OFF steps name the right-click their control needs', () => {
      useTrainer.setState({ mode: 'learn' });
      const acts = sim.modelOf(state()).actions;
      const bad = [];
      for (const proc of DATA.procedures) {
        ui().selectProcedure(proc.id);
        proc.steps.forEach((step, index) => {
          const ids = step.targets.filter(id => acts[id]?.click && acts[id]?.rclick);
          if (step.kind !== 'click' || !step.expect || !ids.length || ids.length !== step.targets.length) return;
          ui().goToStep(index);
          const start = state();
          if (checkExpect(start, step.expect).ok) return;
          let refused = false;
          const after = gesture => ids.reduce((s, id) => produce(s, d => {
            const msg = acts[id][gesture](d, { node: DATA.controls[id].nodes[0] });
            if (gesture === 'click' && typeof msg === 'string' && /^Already/.test(msg)) refused = true;
          }), start);
          const left = checkExpect(after('click'), step.expect).ok;
          if (refused && !left && checkExpect(after('rclick'), step.expect).ok && !/right-click/i.test(step.instruction))
            bad.push(`${proc.id}/${step.id}: ${step.instruction}`);
        });
      }
      assert.deepEqual(bad, []);
    });
    // Manual flight CJ4 EDDF–EGLL: on the glideslope the speed floor (110 kt with flaps) sat above VAPP (107 kt),
    // so IAS was pinned at 110 kt whatever the thrust and "On speed" could never be met.
    const speedStep = procedures.find(p => p.id === 'approach')?.steps.find(s => s.id === 'speed');
    if (speedStep && !PROFILES[aircraft].managedSpeed) {
      check('Approach speed: VAPP lies inside the trainer speed limits on the glideslope (EDDF–EGLL)', () => {
        useConfig.setState({ flight: { ...DEFAULT_FLIGHT, aircraft, origin: 'EDDF', dest: 'EGLL', depRwy: '', arrRwy: '', cruiseAlt: 0 } });
        initTrainer();
        useTrainer.setState({ mode: 'learn' });
        ui().selectProcedure('approach');
        const landFlaps = Math.max(...procedures.find(p => p.id === 'approach').steps.map(s => s.expect?.flaps).filter(v => typeof v === 'number'));
        const s = produce(state(), d => { d.flaps = landFlaps; d.gear = 'DOWN'; d.fgc.vert = 'GS'; d.fgc.lat = 'LOC'; });
        const vapp = sim.derived(s).vapp;
        const [min, max] = sim.modelOf(s).speedLimits(s);
        assert.ok(min <= vapp - 5 && max >= vapp, `limits ${min}–${max} kt, VAPP ${vapp} kt`);
        assert.ok(speedStep.expect, 'the On speed step has no condition');
        assert.ok(checkExpect(produce(s, d => { d.flight.ias = vapp; }), speedStep.expect).ok, 'VAPP does not satisfy the step');
        assert.ok(!checkExpect(produce(s, d => { d.flight.ias = vapp + 15; }), speedStep.expect).ok, 'the step passes 15 kt fast');
      });
      useConfig.setState({ flight: { ...DEFAULT_FLIGHT, aircraft } });
      initTrainer();
    }
    // Manual flight CJ4 EDDF–EGLL: at idle on the VNAV path the speed fell from 221 kt to the 140 kt floor while
    // the lesson only said "throttles to IDLE". Where idle bleeds the speed off, the lesson must say to add thrust.
    const descent = procedures.find(p => p.id === 'descent');
    const idleStep = descent?.steps.findIndex(s => s.id === 'idle' || s.id === 'power');
    if (descent && idleStep >= 0 && !PROFILES[aircraft].managedSpeed) {
      check('Idle VNAV descent: the lesson says to add thrust when the speed bleeds off', () => {
        useTrainer.setState({ mode: 'learn' });
        ui().selectProcedure('descent');
        const idle = descent.steps[idleStep].expect;
        useSim.setState((s) => ({ ...sim.applyPatch(s, idle), flight: { ...s.flight, alt: 30000, ias: 220, vs: -1500 }, fgc: { ...s.fgc, ap: true, vnav: true, altSel: 3000, vert: 'VPTH' } }));
        const before = state().flight.ias;
        for (let t = 0; t < 600; t += 0.5) useSim.getState().tick(0.5);
        const lost = before - state().flight.ias;
        if (lost < 15) return;
        const text = descent.steps.slice(idleStep, idleStep + 2).map(s => s.instruction).join(' ');
        assert.match(text, /add (a little )?(thrust|power)/i, `idle loses ${Math.round(lost)} kt in 10 min on the path`);
      });
    }
    // Manual flight CJ4 EDDF–EGLL: "TOD about 20 NM from the start of this lesson" was 73 NM in the continuous flight.
    check('TOD distances from a lesson preset are labelled as such (EDDF–EGLL)', () => {
      useConfig.setState({ flight: { ...DEFAULT_FLIGHT, aircraft, origin: 'EDDF', dest: 'EGLL', depRwy: '', arrRwy: '', cruiseAlt: 0 } });
      initTrainer();
      for (const step of DATA.procedures.flatMap(p => p.steps).filter(s => /\b(TOD|T\/D)\b/.test(s.instruction) && /\d+ NM,? (or |roughly )?\d+ min/.test(s.instruction)))
        assert.match(step.instruction, /started on its own/i, step.id);
      // A step id that names a flight level has to expect that level (alt_fl240 set the Auto FL420).
      for (const step of DATA.procedures.flatMap(p => p.steps)) {
        const fl = /\bfl(\d{3})\b/.exec(step.id);
        const alts = Object.entries(step.expect ?? {}).filter(([k]) => /alt/i.test(k)).flatMap(([, v]) => typeof v === 'number' ? [v] : [v?.min, v?.max].filter(x => typeof x === 'number'));
        if (fl && alts.length) assert.ok(alts.some(a => Math.abs(a - fl[1] * 100) <= 600), `step id ${step.id} expects ${alts.join('/')} ft`);
      }
    });
    useConfig.setState({ flight: { ...DEFAULT_FLIGHT, aircraft } });
    initTrainer();
    ui().holdStep();
    console.log(aircraft, procedures.length, 'procedures inspected');
  }
} finally {
  await server.close();
}
