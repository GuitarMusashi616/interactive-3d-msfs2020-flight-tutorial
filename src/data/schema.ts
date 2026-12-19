import { z } from 'zod';
import { currentFlightId, type AircraftId } from '../config';
import { applyVars, expandSteps, routeVars } from './vars';
import { currentRoute } from '../sim/route';
import { definitionLoaded } from '../aircraft/definitions';
import type { ResolvedLessonData } from './overlay';

// Per aircraft: ./<aircraft>/controls.json and every JSON in ./<aircraft>/procedures, one chunk per
// aircraft (./<aircraft>/index.ts), loaded by preloadData(). Files that extend their family's
// (./families/<family>/, a chunk shared by the family's aircraft) are resolved in that chunk, once.
const bundles = import.meta.glob<{ lessons: ResolvedLessonData }>('./*/index.ts');
const raw = new Map<AircraftId, ResolvedLessonData>();

/** Loads an aircraft's lesson data; loadData() for that aircraft works once it has resolved. */
export async function preloadData(aircraft: AircraftId): Promise<void> {
  if (raw.has(aircraft)) return;
  const load = bundles[`./${aircraft}/index.ts`];
  if (!load) throw new Error(`No lesson data for ${aircraft}`);
  const m = await load();
  raw.set(aircraft, m.lessons);
}

export const ControlSchema = z.object({
  label: z.string().min(1),
  panel: z.string().min(1),
  /** Plain-English description of where the control is, used in wrong-click feedback. */
  location: z.string().min(1),
  /** glTF node names. A click on any of them (or any child mesh) counts as this control. */
  nodes: z.array(z.string().min(1)).min(1),
  /** How to operate it with the mouse / keyboard. */
  instructions: z.string().min(1),
  /**
   * 'map': a map display knob (range / format); it works in any step and gets its own buttons.
   * 'cabin': cabin signs, interior lights, display brightness, the cockpit door, the PA: no lesson needs
   * them, so they work in any step too.
   */
  kind: z.enum(['map', 'cabin']).optional(),
});

/** The controls after overlays are resolved (src/data/overlay.ts): control id → control. */
export const ControlsSchema = z.record(z.string().regex(/^[a-z0-9_.]+$/, 'control ids are lower_snake / dotted'), ControlSchema);

const ExpectValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z
    .object({
      min: z.union([z.number(), z.string()]).optional(),
      max: z.union([z.number(), z.string()]).optional(),
      in: z.array(z.unknown()).optional(),
      includes: z.unknown().optional(),
      not: z.unknown().optional(),
    })
    .strict(),
]);

export const StepSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    instruction: z.string().min(1),
    /**
     * 'click' (default): operate the target control(s).
     * 'check': a flow / verification step. With `expect` it completes by itself when the state matches;
     *          without, it is acknowledged with a button.
     * 'cdu':   an entry on the CDU, validated against the simulated FMS state (`expect`).
     */
    kind: z.enum(['click', 'check', 'cdu']).default('click'),
    targets: z.array(z.string()).default([]),
    /** For several targets: 'any' = one of them; 'all' = each of them (e.g. both throttles). */
    match: z.enum(['any', 'all']).default('any'),
    /** Simulator state that completes the step: dotted path → value, {min,max}, {in:[…]}, {includes}. */
    expect: z.record(z.string(), ExpectValue).optional(),
    /** Extra state written when the step is skipped / fast-forwarded (expect values are applied too). */
    set: z.record(z.string(), z.unknown()).optional(),
    /** CDU steps: the exact key sequence. Words that are not key names are typed letter by letter. */
    keys: z.array(z.string()).optional(),
    keyHint: z.string().optional(),
    /** Controls to frame with the camera (defaults to targets). */
    frame: z.array(z.string()).optional(),
    /** 'outside': seen from the seat, with the `frame` display at the bottom and the runway above it. */
    view: z.enum(['outside']).optional(),
    /** The pupil steers or flies here: the flight-control pad comes up by itself. */
    fly: z.boolean().optional(),
    detail: z.string().optional(),
    why: z.string().min(1),
    /** Optional override of the control instructions for this step. */
    instructions: z.string().optional(),
  })
  .refine((s) => s.kind !== 'click' || s.targets.length > 0, { message: 'click steps need at least one target' })
  .refine((s) => s.kind !== 'cdu' || (s.keys?.length && s.expect), { message: 'cdu steps need keys and expect' });

export const PHASES = [
  'Preflight',
  'Engine start',
  'Ground',
  'Departure',
  'Enroute',
  'Arrival',
  'After landing',
] as const;

export const ProcedureSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  phase: z.enum(PHASES),
  /** Flight order: procedures before this one are fast-forwarded when you jump here. */
  order: z.number(),
  /** Aircraft position / flight state to start from (after fast-forwarding earlier procedures). */
  start: z.enum(['gate', 'runway', 'climb', 'cruise', 'descent', 'approach', 'final', 'rollout']).optional(),
  summary: z.string(),
  disclaimer: z.string().min(1),
  steps: z.array(StepSchema).min(1),
});

export type Control = z.infer<typeof ControlSchema>;
export type Step = z.infer<typeof StepSchema>;
export type Procedure = z.infer<typeof ProcedureSchema>;

export interface TrainerData {
  aircraft: AircraftId;
  controls: Record<string, Control>;
  procedures: Procedure[];
  errors: string[];
}

function load(aircraft: AircraftId): Omit<TrainerData, 'aircraft'> {
  const data = raw.get(aircraft);
  if (!data || !definitionLoaded(aircraft)) return { controls: {}, procedures: [], errors: [`${aircraft}: not loaded (loadAircraft)`] };
  const errors = data.errors.map((e) => `${aircraft}/${e}`);
  const controlsParsed = ControlsSchema.safeParse(data.controls);
  const controls: Record<string, Control> = controlsParsed.success ? controlsParsed.data : {};
  if (!controlsParsed.success) errors.push(`${aircraft}/controls.json: ${controlsParsed.error.message}`);

  const vars = routeVars(currentRoute(), aircraft);
  const procedures: Procedure[] = [];
  for (const [name, json] of Object.entries(data.procedures)) {
    const file = `${aircraft}/${name.slice(2)}`;
    const missing = new Set<string>();
    const j = json as { steps?: unknown };
    const parsed = ProcedureSchema.safeParse(applyVars({ ...j, steps: expandSteps(j.steps, vars, missing) }, vars, missing));
    if (missing.size) errors.push(`${file}: unknown template variable(s) ${[...missing].map((m) => `{${m}}`).join(', ')}`);
    if (!parsed.success) {
      errors.push(`${file}: ${parsed.error.message}`);
      continue;
    }
    for (const step of parsed.data.steps) {
      for (const t of [...step.targets, ...(step.frame ?? [])])
        if (!controls[t]) errors.push(`${file}: step "${step.id}" targets unknown control "${t}"`);
      for (const k of step.keys ?? [])
        if (!/^[A-Z0-9_./ -]+$/.test(k)) errors.push(`${file}: step "${step.id}" has an invalid key token "${k}"`);
    }
    procedures.push(parsed.data);
  }
  procedures.sort((a, b) => a.order - b.order);
  return { controls, procedures, errors };
}

/**
 * The current aircraft's controls and the procedures templated for the current route. The object is
 * updated in place by loadData(), so modules can keep a reference to it.
 */
export const DATA: TrainerData = { aircraft: 'cj4', controls: {}, procedures: [], errors: [] };

/** node name → control id (built from the current controls.json). */
export const NODE_TO_CONTROL: Map<string, string> = new Map();

let loadedKey = '';

/** (Re)loads the data for an aircraft and the current route (cheap if nothing changed). */
export function loadData(aircraft: AircraftId): TrainerData {
  const r = currentRoute();
  const key = `${aircraft}|${r.origin.ident}|${r.dest.ident}|${r.depRwy.id}|${r.arrRwy.id}|${r.cruiseAlt}|${r.text}|${currentFlightId()}`;
  if (key === loadedKey) return DATA;
  // Not loaded yet (loadAircraft): an error now, loaded properly on the next call.
  loadedKey = raw.has(aircraft) && definitionLoaded(aircraft) ? key : '';
  Object.assign(DATA, { aircraft, ...load(aircraft) });
  NODE_TO_CONTROL.clear();
  for (const [id, c] of Object.entries(DATA.controls)) for (const n of c.nodes) NODE_TO_CONTROL.set(n, id);
  return DATA;
}
