/**
 * Procedure and control overlays: an aircraft's lesson files may build on its family's files
 * (src/data/families/<family>/) and list only what differs.
 *
 * Controls (`<aircraft>/controls.json`): with `"extends": "<family>"`, each control is the family's entry
 * (its meaning: label, panel, instructions, kind) with the aircraft's fields on top (its model mapping:
 * nodes, location, plus any field it words differently). The aircraft lists every control it has, in its
 * own order; a family control it does not list is not part of it. A field set to null is removed.
 *
 * Procedures (`<aircraft>/procedures/<name>.json`): with `"extends": "<family>/<name>"`, the procedure is
 * the family's base with every other top-level field of the overlay replacing the base's (null removes
 * it). `steps` is then either a full list, or the changes to the base steps, by step id:
 *   "steps": {
 *     "remove":  ["id", …],
 *     "replace": { "id": { …whole step } },
 *     "change":  { "id": { "field": value, "other": null } },        single fields; null removes one
 *     "insert":  [{ "after" | "before": "id", "steps": [ … ] }, …]    in order; may anchor on an inserted step
 *   }
 * applied in that order.
 *
 * Plain TypeScript with no imports, so the Node scripts can load it directly (scripts/check-controls.mjs).
 */

type Json = Record<string, unknown>;

/** One aircraft's or family's lesson files: controls.json and procedures by file name or path. */
export interface LessonFiles {
  controls?: unknown;
  procedures: Record<string, unknown>;
}

export interface ResolvedLessonData {
  /** Control id → control, in the aircraft's order. */
  controls: Record<string, unknown>;
  /** The aircraft's procedure files (same keys as given), with overlays applied. */
  procedures: Record<string, unknown>;
  /** Overlays that cannot be applied (unknown family, base or step id…). */
  errors: string[];
  /** Overlay entries that change nothing (a value equal to the base's): harmless, reported by check-controls. */
  lint: string[];
}

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
/** "./procedures/03-engine-start.json" → "03-engine-start". */
export const procedureName = (key: string): string => key.replace(/^.*\//, '').replace(/\.json$/, '');

/** `base` with `top`'s fields on top (null removes a field); notes fields equal to the base's in `lint`. */
function overlayFields(base: Json, top: Json, where: string, lint: string[], skip: string[] = []): Json {
  const out: Json = { ...base };
  for (const [k, v] of Object.entries(top)) {
    if (skip.includes(k)) continue;
    if (v === null) {
      if (!(k in out)) lint.push(`${where}: removes "${k}", which the base does not have`);
      delete out[k];
    } else {
      if (k in base && same(base[k], v)) lint.push(`${where}: "${k}" is the same as the base`);
      out[k] = v;
    }
  }
  return out;
}

function resolveControls(own: unknown, families: Record<string, LessonFiles>, errors: string[], lint: string[]): Record<string, unknown> {
  if (!isObj(own) || !isObj(own.controls)) {
    errors.push('controls.json: no "controls" object');
    return {};
  }
  if (own.extends === undefined) return own.controls;
  const family = typeof own.extends === 'string' ? families[own.extends] : undefined;
  const meanings = isObj(family?.controls) && isObj(family.controls.controls) ? family.controls.controls : undefined;
  if (!meanings) {
    errors.push(`controls.json: extends unknown family controls "${String(own.extends)}"`);
    return own.controls;
  }
  const out: Record<string, unknown> = {};
  for (const [id, c] of Object.entries(own.controls)) {
    const meaning = meanings[id];
    out[id] = isObj(meaning) && isObj(c) ? overlayFields(meaning, c, `controls.json: ${id}`, lint) : c;
  }
  return out;
}

function stepId(s: unknown): string | undefined {
  return isObj(s) && typeof s.id === 'string' ? s.id : undefined;
}

function applyStepChanges(baseSteps: unknown[], ops: Json, file: string, errors: string[], lint: string[]): unknown[] {
  let steps = clone(baseSteps);
  const indexOf = (id: string) => steps.findIndex((s) => stepId(s) === id);
  const known = (id: string, op: string) => {
    if (indexOf(id) >= 0) return true;
    errors.push(`${file}: ${op} names unknown step "${id}"`);
    return false;
  };
  for (const k of Object.keys(ops))
    if (!['remove', 'replace', 'change', 'insert'].includes(k)) errors.push(`${file}: unknown step operation "${k}"`);

  for (const id of Array.isArray(ops.remove) ? ops.remove : []) if (known(String(id), 'remove')) steps = steps.filter((s) => stepId(s) !== id);
  for (const [id, step] of Object.entries(isObj(ops.replace) ? ops.replace : {}))
    if (known(id, 'replace')) steps[indexOf(id)] = { id, ...(isObj(step) ? step : {}) };
  for (const [id, fields] of Object.entries(isObj(ops.change) ? ops.change : {})) {
    if (!known(id, 'change') || !isObj(fields)) continue;
    const i = indexOf(id);
    steps[i] = overlayFields(steps[i] as Json, fields, `${file}: step "${id}"`, lint);
  }
  for (const ins of Array.isArray(ops.insert) ? ops.insert : []) {
    if (!isObj(ins) || !Array.isArray(ins.steps)) {
      errors.push(`${file}: insert needs "after" or "before" and "steps"`);
      continue;
    }
    const anchor = String(ins.after ?? ins.before);
    if (!known(anchor, 'insert')) continue;
    for (const s of ins.steps) {
      const id = stepId(s);
      if (id && indexOf(id) >= 0) errors.push(`${file}: inserted step "${id}" already exists`);
    }
    steps.splice(indexOf(anchor) + (ins.after !== undefined ? 1 : 0), 0, ...ins.steps);
  }
  return steps;
}

function resolveProcedure(own: unknown, file: string, families: Record<string, LessonFiles>, errors: string[], lint: string[]): unknown {
  if (!isObj(own) || own.extends === undefined) return own;
  const [familyName, name] = String(own.extends).split('/');
  const family = families[familyName];
  const base = family && Object.entries(family.procedures).find(([key]) => procedureName(key) === name)?.[1];
  if (!isObj(base)) {
    errors.push(`${file}: extends unknown base procedure "${String(own.extends)}"`);
    return own;
  }
  if (base.extends !== undefined) errors.push(`${file}: its base ${String(own.extends)} extends another procedure (one level only)`);
  const out = overlayFields(clone(base), own, file, lint, ['extends', 'steps']);
  if (Array.isArray(own.steps)) out.steps = own.steps;
  else if (isObj(own.steps)) out.steps = applyStepChanges(Array.isArray(base.steps) ? base.steps : [], own.steps, file, errors, lint);
  else if (own.steps !== undefined) errors.push(`${file}: "steps" must be a list or step operations`);
  return out;
}

/** An aircraft's controls and procedures with the overlays on its families' files applied. */
export function resolveLessonData(own: LessonFiles, families: Record<string, LessonFiles> = {}): ResolvedLessonData {
  const errors: string[] = [];
  const lint: string[] = [];
  const controls = resolveControls(own.controls, families, errors, lint);
  const procedures: Record<string, unknown> = {};
  for (const [key, json] of Object.entries(own.procedures))
    procedures[key] = resolveProcedure(json, `procedures/${procedureName(key)}.json`, families, errors, lint);
  return { controls, procedures, errors, lint };
}
