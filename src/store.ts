import { create } from 'zustand';
import { DATA, loadData, type Procedure, type Step } from './data/schema';
import { currentAircraft, useConfig, type LessonHelp } from './config';
import { isMobile } from './mobile';
import { PROFILES } from './aircraft';
import { CDU_KEYS, type CduKey } from './fms/types';
import { afterCduKey, applyStep, computeStart } from './sim/flow';
import { applyPreset, checkExpect, getSimState, RCLICK_CONTROLS, syncRoute, useSim, WHEEL_CONTROLS, type SimState } from './sim/sim';
import { onDepartureRunway } from './sim/flying';
import { nearestAirport } from './sim/geo';
import { distanceNm } from './sim/navdb';
import { currentRoute } from './sim/route';

// The route database for the configured route. The lesson data comes with initTrainer() (App), once
// loadAircraft() has loaded the aircraft's chunks.
syncRoute();

/** 'free': no lesson, every control works and nobody helps with the flying. */
export type Mode = 'learn' | 'practice' | 'free';
export type CameraMode = 'look' | 'orbit';

export interface Feedback {
  kind: 'ok' | 'wrong' | 'info';
  text: string;
  at: number;
}

export interface Inspected {
  nodeName: string;
  path: string[];
  controlId?: string;
}

export interface ClickInfo {
  nodeName: string;
  controlId?: string;
  path: string[];
  /** Only this throttle (Alt + click, or one lever on the touch pad): normally both move together. */
  single?: boolean;
  shift?: boolean;
}

/** Where a free flight can start. */
export type FreeStart = 'cold' | 'ready' | 'runway' | 'cruise' | 'descent' | 'final';
export const FREE_STARTS: { id: FreeStart; label: string; hint: string }[] = [
  { id: 'cold', label: 'Cold & dark', hint: 'At the stand, everything off' },
  { id: 'ready', label: 'Ready to taxi', hint: 'At the stand, engines running' },
  { id: 'runway', label: 'On the runway', hint: 'Lined up for takeoff' },
  { id: 'cruise', label: 'In the air', hint: 'Near cruise level, autopilot on' },
  { id: 'descent', label: 'Top of descent', hint: 'At cruise level, about to start down' },
  { id: 'final', label: 'Final approach', hint: '3 NM out, autopilot on' },
];
const FREE_LESSON: Record<FreeStart, string> = { cold: 'power-up', ready: 'taxi', runway: 'takeoff', cruise: 'cruise', descent: 'descent', final: 'landing' };

const OPEN_KEY = 'cockpit-trainer-open-controls';
const PAD_KEY = 'cockpit-trainer-flight-pad';
const readFlag = (key: string) => {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
};
const saveFlag = (key: string, v: boolean) => {
  try {
    localStorage.setItem(key, v ? '1' : '0');
  } catch {
    /* storage blocked: it lasts for this visit */
  }
};

/** Node names that look like interactive parts, so a click on them counts as a wrong attempt. */
const INTERACTIVE_RE = /(push|knob|lever|switch|button|yoke|wheel)/i;
const YOKE_TARGETS = new Set(['yoke', 'trim_switch', 'sidestick']);
const CDU_KEY_SET = new Set<string>(CDU_KEYS);
const isYokeHider = (id?: string) => id === 'yoke_hider_l' || id === 'yoke_hider_r';
/** Map display controls (`kind: "map"`): they work at any time, whatever the step asks for. */
/** Controls that work in any step: the map knobs and the cabin / interior-light controls. */
export const isMapControl = (id?: string) => !!id && (DATA.controls[id]?.kind === 'map' || DATA.controls[id]?.kind === 'cabin');
const isCduKey = (id?: string) => !!id && id.startsWith('cdu.') && CDU_KEY_SET.has(id.slice(4).toUpperCase());

interface TrainerState {
  procedureId: string;
  stepIndex: number;
  mode: Mode;
  clickedTargets: string[];
  wrongClicks: number;
  /** CDU steps: where the current entry starts in the step's key sequence (see nextCduKey). */
  cduAt: number;
  hintRevealed: boolean;
  /** The step's callout card was closed (it comes back on the next step, or when the step is picked again). */
  calloutClosed: boolean;
  completed: boolean;
  /**
   * The current step's expected state was already true when the step started. It is shown as done and
   * checks itself off after `autoMs` (0: it waits for the user), see `evaluate`.
   */
  entrySatisfied: boolean;
  autoMs: number;
  /** When that countdown started (performance.now(); 0: not yet). */
  autoSince: number;
  /** Steps of this procedure that were checked off because they were already set. */
  alreadySet: string[];
  feedback: Feedback | null;

  inspector: boolean;
  inspected: Inspected | null;
  hovered: Inspected | null;
  /** Control under the mouse (any mode): used to route the wheel to knobs instead of the camera. */
  hoverControl: string | null;

  cameraMode: CameraMode;
  seatRequest: number;
  focusRequest: number;
  /** Bumped to fly the camera outside, around the aircraft. */
  exteriorRequest: number;
  /** The exterior model was converted (meta.json) and is shown. */
  exteriorAvailable: boolean;
  /** The exterior model has loaded (on phones it loads at the first trip outside). */
  exteriorReady: boolean;
  modelStatus: 'loading' | 'ready' | 'missing';
  missingNodes: string[];

  panelCollapsed: boolean;
  cduFocused: boolean;
  cduPopout: boolean;

  /** Lessons: controls that the current step does not ask for work too. */
  openControls: boolean;
  /** The flight-control pad (stick, rudder, thrust, brakes) is on screen. */
  flightPad: boolean;
  /** The "why" of the steps is unfolded. */
  whyOpen: boolean;
  /** The pad was closed on this step (which had opened it). */
  padClosedFor: string | null;

  toggleOpenControls: () => void;
  toggleFlightPad: () => void;
  toggleWhy: () => void;
  closeCallout: () => void;
  /** Flight controls from the keyboard and the pad: they work at any time, whatever the step. */
  fly: (action: string, dir?: 1 | -1, value?: number) => void;
  startFree: (from: FreeStart) => void;

  selectProcedure: (id: string) => void;
  setMode: (m: Mode) => void;
  reset: () => void;
  goToStep: (i: number) => void;
  /** Skip: apply the step's result to the simulation, then move on. */
  skip: () => void;
  /** Move on without changing the simulation (step done / acknowledged). */
  advance: () => void;
  /** Stay on a step that is about to check itself off. */
  holdStep: () => void;
  revealHint: () => void;
  click: (info: ClickInfo, kind?: 'click' | 'rclick') => void;
  wheel: (info: ClickInfo, dir: 1 | -1, fast: boolean) => void;
  cduKey: (key: CduKey) => void;
  evaluate: () => void;
  toggleInspector: () => void;
  setHovered: (h: Inspected | null) => void;
  setHoverControl: (id: string | null) => void;
  setCameraMode: (m: CameraMode) => void;
  backToSeat: () => void;
  viewExterior: () => void;
  setExteriorAvailable: (v: boolean) => void;
  refocus: () => void;
  setModelStatus: (s: TrainerState['modelStatus'], missing?: string[]) => void;
  togglePanel: () => void;
  setCduFocused: (v: boolean) => void;
  toggleCduPopout: () => void;
  toggleYokes: () => void;
}

/** A cockpit control was operated by the user (sound effects listen to this). */
export interface ControlEvent {
  id: string;
  kind: 'click' | 'rclick' | 'wheel';
}
const controlListeners = new Set<(e: ControlEvent) => void>();
export function onControl(fn: (e: ControlEvent) => void): () => void {
  controlListeners.add(fn);
  return () => controlListeners.delete(fn);
}
function emitControl(e: ControlEvent) {
  for (const fn of controlListeners) fn(e);
}

const freshStep = { clickedTargets: [] as string[], wrongClicks: 0, cduAt: 0, hintRevealed: false, calloutClosed: false };
let advanceTimer: ReturnType<typeof setTimeout> | undefined;
/** Cancel a pending auto-advance (and forget the handle: `evaluate` treats a set handle as pending). */
function cancelAdvance() {
  clearTimeout(advanceTimer);
  advanceTimer = undefined;
}

function stepAt(procId: string, i: number): Step | undefined {
  return DATA.procedures.find((p) => p.id === procId)?.steps[i];
}

/** How long an already completed step stays on screen before it checks itself off. */
function autoTime(step: Step, mode: Mode): number {
  // Something to look at, rather than a control to operate: time to read it.
  if (step.kind === 'check') return 4500;
  // Learn mode first glides to the control.
  return mode === 'learn' ? 3500 : 2500;
}

/** State to merge when (re)entering a step. `auto`: check it off by itself if it is already done. */
function entering(procId: string, i: number, mode: Mode, auto = true) {
  cancelAdvance();
  const step = stepAt(procId, i);
  const entrySatisfied = !!step?.expect && checkExpect(getSimState(), step.expect).ok;
  return {
    stepIndex: i,
    ...freshStep,
    completed: false,
    entrySatisfied,
    autoSince: 0,
    autoMs: auto && step && entrySatisfied ? autoTime(step, mode) : 0,
  };
}

const FULL_HELP: LessonHelp = { configure: true, teleport: true };
/** What the trainer may change for you when you jump to a step or lesson in this mode (menu → Lessons). */
const helpFor = (mode: Mode): LessonHelp => (mode === 'free' ? FULL_HELP : useConfig.getState().help[mode]);
const fullHelp = (h: LessonHelp) => h.configure && h.teleport;

/**
 * Mix the current state and the state a step expects: `teleport` takes the target's position (and the
 * flight controls, centred), `configure` the target's cockpit (switches, engines, autopilot, FMS).
 */
function blend(cur: SimState, target: SimState, help: LessonHelp): SimState {
  const base = help.configure ? target : cur;
  const pos = help.teleport ? target : cur;
  return { ...base, flight: pos.flight, taxi: pos.taxi, landing: pos.landing, input: pos.input, manual: pos.manual };
}

function loadSim(procId: string, stepIndex = 0, help = FULL_HELP) {
  const proc = DATA.procedures.find((p) => p.id === procId);
  if (!proc) return;
  const cur = getSimState();
  const next = help.configure || help.teleport ? blend(cur, computeStart(proc, stepIndex), help) : cur;
  // Hidden yokes are a view preference: they stay hidden across steps and procedures.
  useSim.getState().replace({ ...next, yokeHidden: cur.yokeHidden, assist: true });
}

/** Practice mode left something as it was: say so once per jump. */
function helpNote(help: LessonHelp): Feedback | null {
  if (fullHelp(help)) return null;
  const kept = !help.configure && !help.teleport ? 'The cockpit and the aircraft stay as you left them' : help.configure ? 'The aircraft stays where you left it' : 'The switches stay as you left them';
  return { kind: 'info', text: `${kept} (Menu → Lessons to change this).`, at: Date.now() };
}

const isThrottle = (id?: string) => id === 'throttle_l' || id === 'throttle_r';

/** Can the next lesson go on from here, instead of putting the aircraft at its start position? */
function canContinue(proc: Procedure): boolean {
  const s = getSimState();
  if (!s.eng.every((e) => e.running)) return false;
  if (proc.start === 'runway') return s.flight.airport === currentRoute().origin.ident && onDepartureRunway(s);
  // Just took off: keep flying, with the controls where the pilot holds them.
  if (proc.start === 'climb') return !s.flight.onGround && distanceNm(s.flight, currentRoute().origin) < 30;
  // On the glideslope, or already landed by the autopilot.
  if (proc.start === 'final') return nearestAirport(s.flight.lat, s.flight.lon) === currentRoute().dest && (s.flight.onGround ? s.taxi.arrived : s.fgc.vert === 'GS');
  if (proc.start === 'rollout') return s.flight.onGround && s.taxi.arrived && s.flight.ias < 60 && nearestAirport(s.flight.lat, s.flight.lon) === currentRoute().dest;
  return false;
}

/** The current step uses the pilot's yoke (trim switch, rotate): it is shown even if hidden. */
export function yokeNeeded(s: Pick<TrainerState, 'procedureId' | 'stepIndex' | 'completed' | 'mode'>): boolean {
  const onYoke = PROFILES[currentAircraft()].yokeControls ?? [];
  return !!currentStep(s)?.targets.some((t) => YOKE_TARGETS.has(t) || onYoke.includes(t));
}

/** Learn mode starts and ends a lesson in the seat. In practice mode only the user moves the camera. */
const seated = (s: Pick<TrainerState, 'mode' | 'seatRequest'>) => (s.mode === 'learn' ? s.seatRequest + 1 : s.seatRequest);

export const useTrainer = create<TrainerState>((set, get) => {
  const fb = (kind: Feedback['kind'], text: string) => set({ feedback: { kind, text, at: Date.now() } });

  /** Run a cockpit action on the simulator and report its message, if any. */
  const run = (controlId: string, kind: 'click' | 'rclick' | 'wheel', info: ClickInfo, dir?: 1 | -1, fast?: boolean) => {
    const input = { node: info.nodeName, dir, fast, shift: info.shift };
    let msg = useSim.getState().apply(controlId, kind, input);
    // One hand moves both throttles, as a pilot does.
    if (isThrottle(controlId) && !info.single) {
      const t = getSimState().levers;
      msg = useSim.getState().apply('fly.throttle', 'click', { node: '', value: t[controlId === 'throttle_l' ? 0 : 1] }) ?? msg;
    }
    // Toggles return the value they set: only texts are messages.
    if (typeof msg === 'string' && msg) fb('info', msg);
    return msg;
  };

  const wrong = (info: ClickInfo, step: Step) => {
    const s = get();
    const targets = step.targets.filter((t) => !s.clickedTargets.includes(t)).map((t) => DATA.controls[t]);
    const where = targets.length
      ? targets.map((c) => `The ${c.label} is ${c.location}.`).join(' ')
      : step.kind === 'cdu'
        ? 'This step is done on the CDU.'
        : '';
    const name = info.controlId ? DATA.controls[info.controlId]?.label ?? info.controlId : humanize(info.nodeName);
    if (info.controlId || INTERACTIVE_RE.test(info.path.join(' '))) {
      const n = s.wrongClicks + 1;
      set({ wrongClicks: n });
      fb('wrong', `✗ That's the ${name} (${info.nodeName}). ${where}${n >= 2 && s.mode === 'practice' ? ' It is highlighted now (Show me moves the camera there).' : ''}`);
    } else fb('info', `That's cockpit structure (${info.nodeName}), not a control. ${where}`);
  };

  return {
    procedureId: DATA.procedures[0]?.id ?? '',
    stepIndex: 0,
    mode: 'learn',
    ...freshStep,
    completed: false,
    entrySatisfied: false,
    autoMs: 0,
    autoSince: 0,
    alreadySet: [],
    feedback: null,
    inspector: false,
    inspected: null,
    hovered: null,
    hoverControl: null,
    cameraMode: 'look',
    seatRequest: 0,
    focusRequest: 0,
    exteriorRequest: 0,
    exteriorAvailable: false,
    exteriorReady: false,
    modelStatus: 'loading',
    missingNodes: [],
    panelCollapsed: isMobile(),
    cduFocused: false,
    cduPopout: false,
    openControls: readFlag(OPEN_KEY),
    flightPad: readFlag(PAD_KEY),
    whyOpen: false,
    padClosedFor: null,

    toggleOpenControls: () => {
      const on = !get().openControls;
      saveFlag(OPEN_KEY, on);
      set({ openControls: on });
      fb('info', on ? 'All controls are live: you can operate anything, whatever the step asks for.' : 'Only the controls of the current step work. The flight controls always do.');
    },
    toggleFlightPad: () => {
      const on = !get().flightPad;
      saveFlag(PAD_KEY, on);
      set({ flightPad: on });
    },
    toggleWhy: () => set((s) => ({ whyOpen: !s.whyOpen })),
    closeCallout: () => set({ calloutClosed: true }),
    fly: (action, dir, value) => {
      const msg = useSim.getState().apply(`fly.${action}`, dir ? 'wheel' : 'click', { node: '', dir, value });
      if (action === 'detent') emitControl({ id: 'throttle_l', kind: 'click' });
      if (typeof msg === 'string' && msg) fb('info', msg);
      get().evaluate();
    },
    startFree: (from) => {
      set({ mode: 'free' });
      cancelAdvance();
      loadSim(FREE_LESSON[from]);
      if (from === 'descent') useSim.getState().replace(applyPreset(getSimState(), 'tod'));
      useSim.getState().replace({ ...getSimState(), assist: false });
      if (useSim.getState().timeScale !== 1) useSim.getState().setTimeScale(1);
      set((s) => ({ mode: 'free', ...freshStep, completed: false, entrySatisfied: false, autoMs: 0, feedback: null, flightPad: true, cduFocused: false, seatRequest: s.seatRequest + 1 }));
    },

    selectProcedure: (id) => {
      const mode = get().mode === 'free' ? 'learn' : get().mode;
      const help = helpFor(mode);
      loadSim(id, 0, help);
      // A new lesson starts with the keyboard on the flight controls, not on a CDU left focused by the last one.
      set((s) => ({ mode, procedureId: id, ...entering(id, 0, mode), alreadySet: [], feedback: helpNote(help), cduFocused: false, seatRequest: seated({ ...s, mode }) }));
    },
    setMode: (mode) => {
      const was = get().mode;
      if (mode === was) return;
      if (mode === 'free') {
        // Carry on from here, with the aircraft as it is.
        set({ mode });
        cancelAdvance();
        useSim.getState().replace({ ...getSimState(), assist: false });
        set({ ...freshStep, feedback: null, entrySatisfied: false, autoMs: 0, flightPad: true });
        return;
      }
      set({ mode, ...freshStep, feedback: null, cduFocused: false, flightPad: was === 'free' ? readFlag(PAD_KEY) : get().flightPad });
      // Back to the lesson: the aircraft goes back to where that step begins.
      if (was === 'free' && !get().completed) get().goToStep(get().stepIndex);
      else if (was === 'free') useSim.getState().replace({ ...getSimState(), assist: true });
    },
    reset: () => {
      loadSim(get().procedureId);
      set((s) => ({ ...entering(s.procedureId, 0, s.mode), alreadySet: [], feedback: null, seatRequest: seated(s), focusRequest: s.mode === 'learn' ? s.focusRequest + 1 : s.focusRequest }));
    },
    goToStep: (i) => {
      const help = helpFor(get().mode);
      loadSim(get().procedureId, i, help);
      // The user picked this very step: it stays until they move on.
      set((s) => ({ ...entering(s.procedureId, i, s.mode, false), feedback: helpNote(help) }));
    },
    skip: () => {
      const step = currentStep(get());
      const help = helpFor(get().mode);
      if (step && (help.configure || help.teleport)) {
        const cur = getSimState();
        useSim.getState().replace(blend(cur, applyStep(cur, step), help));
      }
      get().advance();
    },
    advance: () => {
      const proc = currentProcedure(get());
      if (!proc) return;
      const i = get().stepIndex;
      const step = proc.steps[i];
      if (get().entrySatisfied) set((s) => ({ alreadySet: [...s.alreadySet, step.id] }));
      if (i >= proc.steps.length - 1) {
        cancelAdvance();
        set((s) => ({ completed: true, ...freshStep, entrySatisfied: false, autoMs: 0, seatRequest: seated(s) }));
      } else set((s) => entering(s.procedureId, i + 1, s.mode));
    },
    holdStep: () => {
      cancelAdvance();
      set({ autoMs: 0 });
    },
    revealHint: () => set({ hintRevealed: true }),

    click: (info, kind = 'click') => {
      const s = get();
      // Right-click only means something on levers (move back one notch); elsewhere it is just the camera button.
      if (kind === 'rclick' && (s.inspector || !info.controlId || !RCLICK_CONTROLS.has(info.controlId))) return;
      if (s.inspector) {
        set({ inspected: { nodeName: info.nodeName, path: info.path, controlId: info.controlId } });
        return;
      }
      const id = info.controlId;
      // The CDU screen focuses the CDU for typing; yoke hiding is a view helper. Neither is ever "wrong".
      if (id === 'cdu.screen') {
        set({ cduFocused: true });
        const name = PROFILES[currentAircraft()].cduName;
        fb(
          'info',
          PROFILES[currentAircraft()].fieldEntry ? 'Select an MFD field before typing. Enter confirms and Backspace corrects.' : `${name} focused: type on your keyboard (Backspace = CLR, F1–F6 = left LSKs, Shift+F1–F6 = right LSKs${name === 'CDU' ? ', Enter = EXEC' : ', Shift+PgUp/PgDn = ↑/↓'}). Esc to leave.`,
        );
        return;
      }
      // Touching a key of the CDU focuses it for typing; any other control (or the cockpit) takes the keyboard back.
      if (isCduKey(id) && !s.cduFocused && !isMobile()) set({ cduFocused: true });
      if (s.cduFocused && !isCduKey(id)) set({ cduFocused: false });
      if (isYokeHider(id)) {
        if (id === 'yoke_hider_l' && yokeNeeded(s)) {
          fb('info', 'This step uses the yoke, so it stays visible for now.');
          return;
        }
        run(id!, 'click', info);
        return;
      }
      if (id?.startsWith('display.')) {
        fb('info', `That's the ${DATA.controls[id].label}: a display, there is nothing to press on it.`);
        return;
      }
      if (id) emitControl({ id, kind });
      const step = currentStep(s);
      // The map can be set up at any time, also without a lesson.
      if (!step || (isMapControl(id) && !step.targets.includes(id!))) {
        // Free play after the procedure: everything works.
        if (id) run(id, kind, info);
        return;
      }
      // Fast typing: the entry is complete and its step is about to move on. This key is for the next one.
      if (step.kind === 'cdu' && isCduKey(id) && advanceTimer && !s.entrySatisfied) {
        get().advance();
        if (currentStep(get())?.kind === 'cdu') get().click(info, kind);
        return;
      }
      const isTarget = !!id && (step.targets.includes(id) || (isThrottle(id) && step.targets.some(isThrottle)));
      // Already set: clicking it confirms it. Operating it would undo the step (release the brake…).
      if (isTarget && s.entrySatisfied && step.kind === 'click' && kind === 'click') {
        fb('ok', `✓ ${step.title}: already set.`);
        get().advance();
        return;
      }
      if (isTarget || (step.kind === 'cdu' && isCduKey(id))) {
        if (isCduKey(id)) set({ cduAt: afterCduKey(step, s.cduAt, getSimState().fms.mcdu?.mfdEdit?.text ?? getSimState().fms.scratch, id!.slice(4).toUpperCase() as CduKey) });
        run(id!, kind, info);
        if (isTarget) {
          const both = isThrottle(id) && !info.single ? step.targets.filter(isThrottle) : [];
          const clicked = Array.from(new Set([...s.clickedTargets, id!, ...both]));
          set({ clickedTargets: clicked });
          if (step.kind === 'click' && !step.expect && kind === 'click') {
            const remaining = step.targets.filter((t) => !clicked.includes(t));
            if (step.match === 'all' && remaining.length) {
              fb('ok', `✓ ${DATA.controls[id!].label}. Now the ${remaining.map((r) => DATA.controls[r].label).join(' and ')}.`);
              return;
            }
            fb('ok', `✓ ${DATA.controls[id!].label}: correct.`);
            get().advance();
            return;
          }
        }
        get().evaluate();
        return;
      }
      if (id && s.openControls) {
        run(id, kind, info);
        get().evaluate();
        return;
      }
      if (step.kind === 'check' && !id) {
        fb('info', 'This is a check step: nothing to click.');
        return;
      }
      wrong(info, step);
    },

    wheel: (info, dir, fast) => {
      const s = get();
      const id = info.controlId;
      if (s.inspector || !id || !WHEEL_CONTROLS.has(id)) return;
      const step = currentStep(s);
      if (step && !step.targets.includes(id) && !s.openControls && !isMapControl(id)) {
        const t = step.targets.map((x) => DATA.controls[x]?.label).filter(Boolean);
        fb('info', `That's the ${DATA.controls[id].label}.${t.length ? ` This step uses the ${t.join(' / ')}.` : ''}`);
        return;
      }
      emitControl({ id, kind: 'wheel' });
      run(id, 'wheel', info, dir, fast);
      if (step?.targets.includes(id) && !s.clickedTargets.includes(id)) set({ clickedTargets: [...s.clickedTargets, id, ...(isThrottle(id) && !info.single ? step.targets.filter((t) => isThrottle(t) && t !== id) : [])] });
      get().evaluate();
    },

    cduKey: (key) => get().click({ nodeName: `CDU_Push_${key}_1`, controlId: `cdu.${key.toLowerCase()}`, path: [] }),

    evaluate: () => {
      const s = get();
      const step = currentStep(s);
      if (!step?.expect) return;
      const { ok } = checkExpect(getSimState(), step.expect);
      if (!ok) {
        if (s.entrySatisfied) set({ entrySatisfied: false, autoMs: 0 });
        cancelAdvance();
        return;
      }
      if (advanceTimer) return;
      // Already done: shown for a moment, then checked off. Not behind the loading screen or the menu.
      if (s.entrySatisfied && (!s.autoMs || s.modelStatus !== 'ready' || useConfig.getState().menuOpen)) return;
      if (s.entrySatisfied) set({ autoSince: performance.now() });
      const at = { proc: s.procedureId, i: s.stepIndex };
      advanceTimer = setTimeout(() => {
        advanceTimer = undefined;
        const now = get();
        if (now.procedureId !== at.proc || now.stepIndex !== at.i || now.completed) return;
        if (!checkExpect(getSimState(), step.expect).ok) return;
        if (now.entrySatisfied && useConfig.getState().menuOpen) return;
        fb('ok', `✓ ${step.title}: ${now.entrySatisfied ? 'already set' : 'done'}.`);
        get().advance();
        // Long enough to see the button light up before the camera leaves it.
      }, s.entrySatisfied ? s.autoMs : step.kind === 'click' ? 900 : 450);
    },

    toggleInspector: () => set((s) => ({ inspector: !s.inspector, inspected: null, hovered: null })),
    setHovered: (hovered) => set({ hovered }),
    setHoverControl: (hoverControl) => set({ hoverControl }),
    setCameraMode: (cameraMode) => set({ cameraMode }),
    backToSeat: () => set((s) => ({ seatRequest: s.seatRequest + 1 })),
    viewExterior: () => set((s) => ({ exteriorRequest: s.exteriorRequest + 1 })),
    setExteriorAvailable: (exteriorAvailable) => set({ exteriorAvailable }),
    refocus: () => set((s) => ({ focusRequest: s.focusRequest + 1 })),
    setModelStatus: (modelStatus, missing = []) => set({ modelStatus, missingNodes: missing }),
    togglePanel: () => set((s) => ({ panelCollapsed: !s.panelCollapsed })),
    setCduFocused: (cduFocused) => set({ cduFocused }),
    toggleCduPopout: () => set((s) => ({ cduPopout: !s.cduPopout })),
    toggleYokes: () => {
      const sim = getSimState();
      const hide = !(sim.yokeHidden[0] && sim.yokeHidden[1]);
      useSim.getState().replace({ ...sim, yokeHidden: [hide, hide] });
    },
  };
});

// Steps that wait for the aircraft (engine spool-up, altitude capture…) complete from the sim tick.
useSim.subscribe(() => useTrainer.getState().evaluate());

// Flying by hand deserves a word about the landing.
useSim.subscribe((s, p) => {
  const l = s.landing;
  if (!l || l === p.landing || useTrainer.getState().mode !== 'free') return;
  const rate = -l.vs;
  const how = !l.gear ? 'The gear was still up!' : rate < 200 ? 'Very smooth.' : rate < 400 ? 'A good landing.' : rate < 700 ? 'Firm: raise the nose a little earlier.' : 'Too hard: start the flare at about 30 ft.';
  useTrainer.setState({ feedback: { kind: l.gear && rate < 700 ? 'ok' : 'info', text: `Touchdown at ${rate} ft/min. ${how}`, at: Date.now() } });
});

export function currentProcedure(s: Pick<TrainerState, 'procedureId'>): Procedure | undefined {
  return DATA.procedures.find((p) => p.id === s.procedureId);
}

export function currentStep(s: Pick<TrainerState, 'procedureId' | 'stepIndex' | 'completed' | 'mode'>): Step | undefined {
  if (s.completed || s.mode === 'free') return undefined;
  return currentProcedure(s)?.steps[s.stepIndex];
}

/** Whether the current target should be shown (highlight + label + camera move). */
export function highlightActive(s: Pick<TrainerState, 'mode' | 'hintRevealed' | 'wrongClicks'>): boolean {
  if (s.mode === 'free') return false;
  return s.mode === 'learn' || s.hintRevealed || s.wrongClicks >= 2;
}

/** Controls to highlight for a step (targets, or for CDU steps the keys of its entry). */
export function highlightTargets(step: Step | undefined, clicked: string[]): string[] {
  if (!step) return [];
  if (step.kind === 'cdu' && !step.targets.length) return ['cdu.screen'];
  // The throttles stay marked until they are where they should be (that can take several clicks).
  return step.targets.filter((t) => !clicked.includes(t) || step.kind === 'cdu' || (isThrottle(t) && !!step.expect));
}

export function humanize(nodeName: string): string {
  return nodeName
    .replace(/_SEQ\d+$/i, '')
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
}

/**
 * (Re)load the trainer for the configured aircraft and route: lesson data, then the current (or
 * first) procedure's start state. Called at startup and whenever the menu applies a new flight.
 */
export function initTrainer() {
  syncRoute();
  loadData(currentAircraft());
  const cur = useTrainer.getState().procedureId;
  const id = DATA.procedures.some((p) => p.id === cur) ? cur : (DATA.procedures[0]?.id ?? '');
  useTrainer.setState({ procedureId: id, inspected: null, hovered: null, hoverControl: null, cduFocused: false });
  loadSim(id);
  useTrainer.setState((s) => ({ ...entering(id, 0, s.mode), alreadySet: [], feedback: null, seatRequest: s.seatRequest + 1 }));
}

export function restoreFlight(saved: import('./flightSave').FlightSave) {
  cancelAdvance();
  useTrainer.setState({ mode: 'free' }); // Suppress step evaluation while replacing the simulator.
  useSim.getState().replace(saved.sim);
  useSim.getState().setTimeScale(saved.timeScale);
  useSim.setState({ paused: saved.paused });
  useTrainer.setState({ ...saved.lesson, autoSince: 0, feedback: { kind: 'info', text: 'Flight resumed', at: Date.now() } });
}

/** The lesson after this one; undefined at the end of the flight. */
export const followingProcedure = (id: string): Procedure | undefined => DATA.procedures[DATA.procedures.findIndex((p) => p.id === id) + 1];

/** Go on with the next lesson. Nothing after the last one: the aircraft stays as it is. */
export function nextProcedure(id: string) {
  const next = followingProcedure(id);
  if (!next) return;
  if (!canContinue(next)) {
    useTrainer.getState().selectProcedure(next.id);
    return;
  }
  useTrainer.setState((s) => ({ procedureId: next.id, ...entering(next.id, 0, s.mode), alreadySet: [], feedback: null, seatRequest: seated(s) }));
}
