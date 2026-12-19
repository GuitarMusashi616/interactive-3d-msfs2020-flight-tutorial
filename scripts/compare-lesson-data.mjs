#!/usr/bin/env node
/**
 * Compares every aircraft's fully resolved lesson data (overlays applied, src/data/overlay.ts) with the
 * plain files of an earlier commit: the same control ids in the same order with the same fields, and the
 * same procedures with the same steps. Used to show that rewriting lesson files as overlays changed nothing.
 *   node scripts/compare-lesson-data.mjs [--ref <commit>] [--allow-map-kind]
 * --allow-map-kind accepts the one intentional change of that rewrite: `kind: "map"` on the map knobs.
 */
import { execFileSync } from 'node:child_process';
import { REPO, aircraftFolders, readFamilies, resolvedLessonData } from './lesson-files.mjs';

const args = process.argv.slice(2);
const ref = args.includes('--ref') ? args[args.indexOf('--ref') + 1] : '8bd0637';
const allowMapKind = args.includes('--allow-map-kind');
const git = (...a) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20 });
const atRef = (file) => JSON.parse(git('show', `${ref}:${file}`));
/** JSON with object keys sorted (field order in an object does not matter; array order does). */
const canon = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

let diffs = 0;
const diff = (msg) => {
  diffs++;
  console.log(`  ✗ ${msg}`);
};
const families = readFamilies();
for (const aircraft of aircraftFolders()) {
  const now = resolvedLessonData(aircraft, families);
  for (const e of now.errors) diff(`overlay error: ${e}`);
  const oldControls = atRef(`src/data/${aircraft}/controls.json`).controls;
  const ids = Object.keys(now.controls);
  if (ids.join() !== Object.keys(oldControls).join()) diff(`${aircraft}: control ids or their order differ`);
  let allowed = 0;
  for (const id of ids) {
    const c = { ...now.controls[id] };
    if (allowMapKind && c.kind === 'map' && !oldControls[id]?.kind) {
      delete c.kind;
      allowed++;
    }
    if (canon(c) !== canon(oldControls[id])) diff(`${aircraft}: control ${id} differs`);
  }
  const files = git('ls-tree', '--name-only', `${ref}:src/data/${aircraft}/procedures`).split('\n').filter(Boolean);
  const names = Object.keys(now.procedures).map((k) => k.replace('./procedures/', ''));
  if (names.join() !== files.join()) diff(`${aircraft}: procedure files differ: ${names.join()} vs ${files.join()}`);
  let steps = 0;
  for (const f of files) {
    const old = atRef(`src/data/${aircraft}/procedures/${f}`);
    const cur = now.procedures[`./procedures/${f}`];
    steps += old.steps.length;
    if (canon(cur) === canon(old)) continue;
    for (const k of new Set([...Object.keys(old), ...Object.keys(cur ?? {})]))
      if (k !== 'steps' && canon(old[k]) !== canon(cur?.[k])) diff(`${aircraft}/${f}: "${k}" differs`);
    const curSteps = cur?.steps ?? [];
    if (old.steps.map((s) => s.id).join() !== curSteps.map((s) => s.id).join()) diff(`${aircraft}/${f}: step ids or order differ`);
    for (const s of old.steps) if (canon(s) !== canon(curSteps.find((x) => x.id === s.id))) diff(`${aircraft}/${f}: step "${s.id}" differs`);
  }
  console.log(`${aircraft}: ${ids.length} controls${allowed ? ` (${allowed} with the new kind "map")` : ''}, ${files.length} procedures, ${steps} steps compared with ${ref}`);
}
console.log(diffs ? `${diffs} difference(s).` : 'Resolved lesson data identical.');
process.exit(diffs ? 1 : 0);
