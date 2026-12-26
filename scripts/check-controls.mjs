#!/usr/bin/env node
/**
 * Cross-checks the data files of every aircraft (src/data/<aircraft>/) against its converted model, after
 * resolving the overlays on its family's files (src/data/families/<family>/, see src/data/overlay.ts):
 *  - every overlay applies (known family, base procedure and step ids) and changes something
 *  - every family control is used by an aircraft, every family base procedure is extended by one
 *  - every node in controls.json exists in assets-local/<aircraft>/node-names.txt
 *  - every procedure step target / frame is a known control id
 *  - CDU steps have a key sequence made of valid tokens and an `expect`
 *  - `expect` / `set` paths start with a known simulator section
 *  - procedures have unique `order` values
 * (Full schema validation runs in the app with zod; this is a quick CLI check.)
 * Route-dependent values are `{template}` variables (see src/data/vars.ts); they are accepted here.
 * Use --quiet to print only problems and the summary; --aircraft cj4|a320|a380 to check one aircraft.
 * Also: shared code (outside the aircraft and family files below) never compares aircraft ids or families; it
 * reads the aircraft's traits (src/aircraft/<id>/profile.ts) or its system modules' settings instead.
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPO, aircraftFolders, readFamilies, resolvedLessonData } from './lesson-files.mjs';

const quiet = process.argv.includes('--quiet');
const only = process.argv.includes('--aircraft') ? process.argv[process.argv.indexOf('--aircraft') + 1] : null;
const ALL_AIRCRAFT = aircraftFolders();
const AIRCRAFT = ALL_AIRCRAFT.filter((d) => !only || d === only);
const FAMILIES = readFamilies();
let problems = 0;
const bad = (msg) => {
  problems++;
  console.log(`✗ ${msg}`);
};

// Keep in sync with src/fms/types.ts CDU_KEYS and src/sim/sim.ts (state sections + derived values).
const CDU_KEYS = new Set([
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split(''),
  ...['L', 'R'].flatMap((s) => [1, 2, 3, 4, 5, 6].map((n) => `${s}${n}`)),
  'IDX', 'FPLN', 'LEGS', 'DEPARR', 'PERF', 'DIR', 'TUN', 'PREV', 'NEXT', 'EXEC', 'MSG',
  'CLR', 'DIV', 'DOT', 'SP', 'PLUSMINUS', 'MFDADV', 'MFDDATA', 'DSPLMENU', 'BRTDIM',
  'INIT', 'PROG', 'DATA', 'RADNAV', 'FUELPRED', 'SECFPLN', 'ATCCOMM', 'MENU', 'AIRPORT', 'UP', 'DOWN', 'OVFY',
  'PROC',
  'MFD_DEP', 'MFD_FUEL', 'PERFAPPR', 'ENT', 'BACK', 'HOME', 'PFDHOME',
  'CURSOR', 'INNER_UP', 'INNER_DOWN', 'OUTER_UP', 'OUTER_DOWN',
]);
const SECTIONS = new Set([
  'sys', 'lights', 'eng', 'levers', 'flaps', 'gear', 'parkBrake', 'speedbrake', 'pitot', 'trim', 'fgc', 'flight', 'fms', 'yokeHidden',
  't', 'fmsWork', 'fmsMod', 'legs', 'vr', 'v2', 'vapp', 'powered', 'running', 'taxi',
]);
/** Stand-in for a route template variable: LSK names ("…Lower" → "l2"), else typeable text. */
const expand = (v) =>
  v.replace(/\{([A-Za-z0-9]+)\}/g, (_, name) => (name.endsWith('Lower') ? 'l2' : name.endsWith('Lsk') || name.endsWith('Keys') ? 'L2' : name.endsWith('Target') ? 'cdu.l2' : 'X'));
/** Step groups ({ "steps": [ … ] }, with "each" / "when") in place of their steps. */
const flatSteps = (steps) => (steps ?? []).flatMap((s) => (Array.isArray(s.steps) ? flatSteps(s.steps) : [s]));
let grand = { controls: 0, procedures: 0, steps: 0 };

const usedFamilyControls = new Set();
const extendedBases = new Set();
for (const aircraft of ALL_AIRCRAFT) {
  const own = JSON.parse(fs.readFileSync(path.join(REPO, 'src/data', aircraft, 'controls.json'), 'utf8'));
  if (own.extends) for (const id of Object.keys(own.controls)) usedFamilyControls.add(`${own.extends}:${id}`);
  for (const f of fs.readdirSync(path.join(REPO, 'src/data', aircraft, 'procedures'))) {
    const ext = JSON.parse(fs.readFileSync(path.join(REPO, 'src/data', aircraft, 'procedures', f), 'utf8')).extends;
    if (ext) extendedBases.add(ext);
  }
}

for (const aircraft of AIRCRAFT) {
console.log(`── ${aircraft} ──`);
const resolved = resolvedLessonData(aircraft, FAMILIES);
for (const e of [...resolved.errors, ...resolved.lint]) bad(`${aircraft}/${e}`);
const controls = resolved.controls;
const namesFile = path.join(REPO, 'assets-local', aircraft, 'node-names.txt');
const names = fs.existsSync(namesFile) ? new Set(fs.readFileSync(namesFile, 'utf8').split('\n')) : null;

if (!names) console.warn(`assets-local/${aircraft}/node-names.txt not found: run \`npm run setup-assets -- --aircraft ${aircraft}\` to check node names.`);
let cduControls = 0;
for (const [id, c] of Object.entries(controls)) {
  // Click boxes the app generates (the A380 MFD's MFD_CPT_LSK*; touch-screen fields of a cockpit's
  // addParts, named TOUCH_* on the King Air and GEN_* on the TBM 930) are not model nodes.
  const missing = names ? c.nodes.filter((n) => !names.has(n) && !/^MFD_CPT_LSK\d_[LR]$|^TOUCH_[A-Z0-9_]+$|^GEN_/.test(n)) : [];
  if (missing.length) bad(`${id}: node(s) not in model: ${missing.join(', ')}`);
  else if (id.startsWith('cdu.')) cduControls++;
  else if (!quiet) console.log(`✓ ${id.padEnd(18)} ${c.nodes.join(', ')}`);
}
if (!quiet) console.log(`✓ ${cduControls} CDU keys (cdu.*) found`);

const orders = new Map();
let total = 0;
for (const [key, proc] of Object.entries(resolved.procedures)) {
  const f = key.replace('./procedures/', '');
  if (orders.has(proc.order)) bad(`${f}: order ${proc.order} also used by ${orders.get(proc.order)}`);
  orders.set(proc.order, f);
  const kinds = { click: 0, check: 0, cdu: 0 };
  for (const s of flatSteps(proc.steps)) {
    if (!s.id) bad(`${f}: a step has no id`);
    kinds[s.kind ?? 'click']++;
    for (const t of [...(s.targets ?? []), ...(s.frame ?? [])].map(expand)) if (!controls[t]) bad(`${f}: step "${s.id}" targets unknown control "${t}"`);
    if ((s.kind ?? 'click') === 'click' && !s.targets?.length) bad(`${f}: click step "${s.id}" has no targets`);
    if (s.kind === 'cdu') {
      if (!s.keys?.length || !s.expect) bad(`${f}: CDU step "${s.id}" needs keys and expect`);
      for (const k of (s.keys ?? []).map(expand)) {
        const isKey = k.length > 1 && CDU_KEYS.has(k);
        if (!isKey && !/^[A-Z0-9./ -]+$/.test(k)) bad(`${f}: step "${s.id}" key token "${k}" is neither a key nor typeable text`);
      }
    }
    for (const p of [...Object.keys(s.expect ?? {}), ...Object.keys(s.set ?? {})])
      if (!SECTIONS.has(p.split('.')[0])) bad(`${f}: step "${s.id}" uses unknown state path "${p}"`);
  }
  total += flatSteps(proc.steps).length;
  if (!quiet) console.log(`✓ ${f.padEnd(26)} ${String(flatSteps(proc.steps).length).padStart(2)} steps (click ${kinds.click}, check ${kinds.check}, cdu ${kinds.cdu})`);
}
console.log(`${aircraft}: ${Object.keys(controls).length} controls, ${orders.size} procedures, ${total} steps.`);
grand = { controls: grand.controls + Object.keys(controls).length, procedures: grand.procedures + orders.size, steps: grand.steps + total };
}
if (!only) {
  for (const [family, files] of Object.entries(FAMILIES)) {
    for (const id of Object.keys(files.controls.controls)) if (!usedFamilyControls.has(`${family}:${id}`)) bad(`families/${family}: control ${id} is used by no aircraft`);
    for (const key of Object.keys(files.procedures)) {
      const name = `${family}/${key.replace('./procedures/', '').replace(/\.json$/, '')}`;
      if (!extendedBases.has(name)) bad(`families/${family}: base procedure ${name} is extended by no aircraft`);
    }
  }
}
// Shared code reads traits, never aircraft ids.
const AIRCRAFT_CODE = [/^src\/aircraft\//, /^src\/data\//];
const ID_CHECK = new RegExp(`([!=]==\\s*'(${AIRCRAFT.join('|')})'|'(${AIRCRAFT.join('|')})'\\s*[!=]==|case\\s+'(${AIRCRAFT.join('|')})'|\\bisAirbus\\(|\\.family\\s*[!=]==)`);
const walk = (dir) => fs.readdirSync(path.join(REPO, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
for (const file of walk('src').filter((f) => /\.tsx?$/.test(f) && !AIRCRAFT_CODE.some((r) => r.test(f)))) {
  fs.readFileSync(path.join(REPO, file), 'utf8').split('\n').forEach((line, i) => {
    if (ID_CHECK.test(line)) bad(`${file}:${i + 1}: aircraft id / family check in shared code (use a trait from the aircraft profile, or a system module's settings): ${line.trim()}`);
  });
}

// Each aircraft's code is its own chunk (src/aircraft/<id>/index.ts, loaded by loadAircraft): shared code
// reaches it through definitionOf(), and only the profiles (src/aircraft/index.ts) are in the main bundle.
const FOLDER_IMPORT = /^\s*(?:import|export)\s+(?!type\b)[^'"]*from\s+'([^']*\/aircraft\/[a-z0-9]+\/[^']*|\.\.?\/[a-z0-9]+\/[^']*)'/;
for (const file of walk('src').filter((f) => /\.tsx?$/.test(f))) {
  const shared = !file.startsWith('src/aircraft/');
  if (!shared && file !== 'src/aircraft/index.ts' && !/\/profile\.ts$/.test(file)) continue;
  fs.readFileSync(path.join(REPO, file), 'utf8').split('\n').forEach((line, i) => {
    const m = FOLDER_IMPORT.exec(line);
    if (!m) return;
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1]));
    if (/^src\/aircraft\/[a-z0-9]+\//.test(target) && !/\/profile$/.test(target))
      bad(`${file}:${i + 1}: imports aircraft code statically (use definitionOf()): ${line.trim()}`);
  });
}

console.log(`${AIRCRAFT.length} aircraft, ${grand.controls} controls, ${grand.procedures} procedures, ${grand.steps} steps, ${problems} problem(s).`);
process.exit(problems ? 1 : 0);
