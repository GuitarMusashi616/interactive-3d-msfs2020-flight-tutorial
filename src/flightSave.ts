import { SIDS } from './sim/navdb';
import { currentRoute } from './sim/route';
import { getFlight, useConfig } from './config';
import { DATA } from './data/schema';
import { getSimState, useSim } from './sim/sim';
import { useTrainer } from './store';

// One active flight per site (branch previews share an origin with production).
const key = 'trainer-flight-v1:' + import.meta.env.BASE_URL;
export type FlightSave = ReturnType<typeof snapshot>;
function snapshot() {
  const { procedureId, stepIndex, mode, completed, clickedTargets, wrongClicks, cduAt,
    hintRevealed, calloutClosed, entrySatisfied, autoMs, alreadySet, flightPad, panelCollapsed } = useTrainer.getState();
  const lesson = { procedureId, stepIndex, mode, completed, clickedTargets, wrongClicks, cduAt,
    hintRevealed, calloutClosed, entrySatisfied, autoMs, alreadySet, flightPad, panelCollapsed };
  const { timeScale, paused } = useSim.getState();
  return { exampleRoute: currentRoute().example, flight: getFlight(), sim: getSimState(), lesson, timeScale, paused };
}

export function readFlight() {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as FlightSave | null;
    if (!saved || Object.entries(getFlight()).some(([k, v]) => saved.flight[k as keyof typeof saved.flight] !== v)) return;
    const { sim, lesson } = saved;
    const initial = getSimState();
    if (Object.keys(initial).some(k => !(k in sim)) || sim.eng.length !== initial.eng.length) return;
    const procedure = DATA.procedures.find(p => p.id === lesson.procedureId);
    if (!procedure?.steps[lesson.stepIndex] || !['learn', 'practice', 'free'].includes(lesson.mode)
      || !Array.isArray(lesson.clickedTargets) || !Array.isArray(lesson.alreadySet)
      || sim.aircraft !== getFlight().aircraft || !Number.isFinite(sim.flight.alt)
      || !sim.sys || !sim.fms || !sim.fgc || !Array.isArray(sim.eng) || !Array.isArray(sim.levers)
      || !Number.isFinite(saved.timeScale) || typeof saved.paused !== 'boolean') return;
    // A lesson cursor and an in-progress FMS entry belong to the same navigation data.
    if (saved.exampleRoute !== undefined && saved.exampleRoute !== currentRoute().example) return;
    const obsolete = (value?: string | null) => /^EX[1-9]$/.test(value ?? '');
    if (obsolete(sim.fms.mcdu?.awyVia) || obsolete(sim.fms.scratch)) return;
    for (const plan of [sim.fms.act, sim.fms.mod]) {
      if (plan?.route.some(leg => obsolete(leg.via))) return;
      if (saved.exampleRoute === undefined && !currentRoute().example && plan?.sid && plan.origin &&
        !SIDS[plan.origin]?.some(sid => sid.name === plan.sid)) return;
    }
    return saved;
  } catch { return; }
}

export function watchFlight(rev: number) {
  let warned = false;
  function save() {
    const cfg = useConfig.getState();
    if (cfg.rev !== rev || cfg.firstRun || getSimState().aircraft !== cfg.flight.aircraft) return;
    try {
      localStorage.setItem(key, JSON.stringify(snapshot()));
    } catch {
      if (!warned) useTrainer.setState({ feedback: { kind: 'info', text: 'Browser storage unavailable. This flight cannot be saved.', at: Date.now() } });
      warned = true;
    }
  }
  const hidden = () => { if (document.hidden) save(); };
  save();
  const timer = window.setInterval(() => { if (!document.hidden) save(); }, 2000);
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', hidden);
  return () => {
    clearInterval(timer);
    window.removeEventListener('pagehide', save);
    document.removeEventListener('visibilitychange', hidden);
  };
}
