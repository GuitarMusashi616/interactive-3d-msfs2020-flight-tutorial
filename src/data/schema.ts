import { z } from 'zod';
import controlsJson from './controls.json';

// Every procedure JSON in ./procedures is picked up automatically.
const procedureModules = import.meta.glob('./procedures/*.json', { eager: true, import: 'default' });

export const ControlSchema = z.object({
  label: z.string().min(1),
  panel: z.string().min(1),
  /** Plain-English description of where the control is, used in wrong-click feedback. */
  location: z.string().min(1),
  /** glTF node names. A click on any of them (or any child mesh) counts as this control. */
  nodes: z.array(z.string().min(1)).min(1),
  /** How to operate it with the mouse / keyboard in MSFS. */
  msfs: z.string().min(1),
});

export const ControlsFileSchema = z.object({
  $comment: z.string().optional(),
  controls: z.record(z.string().regex(/^[a-z0-9_.]+$/, 'control ids are lower_snake / dotted'), ControlSchema),
});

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
    /** Controls to frame with the camera (defaults to targets). */
    frame: z.array(z.string()).optional(),
    detail: z.string().optional(),
    why: z.string().min(1),
    /** Optional override of the control's MSFS how-to text for this step. */
    msfs: z.string().optional(),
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

function load() {
  const errors: string[] = [];
  const controlsParsed = ControlsFileSchema.safeParse(controlsJson);
  const controls: Record<string, Control> = controlsParsed.success ? controlsParsed.data.controls : {};
  if (!controlsParsed.success) errors.push(`controls.json: ${controlsParsed.error.message}`);

  const procedures: Procedure[] = [];
  for (const [file, raw] of Object.entries(procedureModules)) {
    const parsed = ProcedureSchema.safeParse(raw);
    if (!parsed.success) {
      errors.push(`${file}: ${parsed.error.message}`);
      continue;
    }
    for (const step of parsed.data.steps) {
      for (const t of [...step.targets, ...(step.frame ?? [])])
        if (!controls[t]) errors.push(`${file}: step "${step.id}" targets unknown control "${t}"`);
      for (const k of step.keys ?? [])
        if (!/^[A-Z0-9./ -]+$/.test(k)) errors.push(`${file}: step "${step.id}" has an invalid key token "${k}"`);
    }
    procedures.push(parsed.data);
  }
  procedures.sort((a, b) => a.order - b.order);
  return { controls, procedures, errors };
}

export const DATA = load();

/** node name → control id (built from controls.json). */
export const NODE_TO_CONTROL: Map<string, string> = new Map(
  Object.entries(DATA.controls).flatMap(([id, c]) => c.nodes.map((n) => [n, id] as const)),
);
