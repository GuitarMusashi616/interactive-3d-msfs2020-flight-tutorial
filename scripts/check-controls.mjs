#!/usr/bin/env node
/**
 * Cross-checks the data files against the converted model:
 *  - every node in src/data/controls.json exists in assets-local/cj4/node-names.txt
 *  - every procedure step target / frame is a known control id
 *  - CDU steps have a key sequence made of valid tokens and an `expect`
 *  - `expect` / `set` paths start with a known simulator section
 *  - procedures have unique `order` values
 * (Full schema validation runs in the app with zod; this is a quick CLI check.)
 * Use --quiet to print only problems and the summary.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const quiet = process.argv.includes('--quiet');
const controls = JSON.parse(fs.readFileSync(path.join(REPO, 'src/data/controls.json'), 'utf8')).controls;
const namesFile = path.join(REPO, 'assets-local/cj4/node-names.txt');
const names = fs.existsSync(namesFile) ? new Set(fs.readFileSync(namesFile, 'utf8').split('\n')) : null;
let problems = 0;
const bad = (msg) => {
  problems++;
  console.log(`✗ ${msg}`);
};

// Keep in sync with src/sim/fms.ts CDU_KEYS and src/sim/sim.ts (state sections + derived values).
const CDU_KEYS = new Set([
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split(''),
  ...['L', 'R'].flatMap((s) => [1, 2, 3, 4, 5, 6].map((n) => `${s}${n}`)),
  'IDX', 'FPLN', 'LEGS', 'DEPARR', 'PERF', 'DIR', 'TUN', 'PREV', 'NEXT', 'EXEC', 'MSG',
  'CLR', 'DIV', 'DOT', 'SP', 'PLUSMINUS', 'MFDADV', 'MFDDATA', 'DSPLMENU', 'BRTDIM',
]);
const SECTIONS = new Set([
  'elec', 'lights', 'eng', 'throttle', 'flaps', 'gear', 'parkBrake', 'speedbrake', 'pitot', 'trim', 'fgc', 'flight', 'fms', 'yokeHidden',
  'fmsWork', 'fmsMod', 'legs', 'vr', 'v2', 'powered',
]);

if (!names) console.warn('assets-local/cj4/node-names.txt not found: run `npm run setup-assets` to check node names.');
let cduControls = 0;
for (const [id, c] of Object.entries(controls)) {
  const missing = names ? c.nodes.filter((n) => !names.has(n)) : [];
  if (missing.length) bad(`${id}: node(s) not in model: ${missing.join(', ')}`);
  else if (id.startsWith('cdu.')) cduControls++;
  else if (!quiet) console.log(`✓ ${id.padEnd(18)} ${c.nodes.join(', ')}`);
}
if (!quiet) console.log(`✓ ${cduControls} CDU keys (cdu.*) found`);

const procDir = path.join(REPO, 'src/data/procedures');
const orders = new Map();
let total = 0;
for (const f of fs.readdirSync(procDir).filter((f) => f.endsWith('.json')).sort()) {
  const proc = JSON.parse(fs.readFileSync(path.join(procDir, f), 'utf8'));
  if (orders.has(proc.order)) bad(`${f}: order ${proc.order} also used by ${orders.get(proc.order)}`);
  orders.set(proc.order, f);
  const kinds = { click: 0, check: 0, cdu: 0 };
  for (const s of proc.steps) {
    kinds[s.kind ?? 'click']++;
    for (const t of [...(s.targets ?? []), ...(s.frame ?? [])]) if (!controls[t]) bad(`${f}: step "${s.id}" targets unknown control "${t}"`);
    if ((s.kind ?? 'click') === 'click' && !s.targets?.length) bad(`${f}: click step "${s.id}" has no targets`);
    if (s.kind === 'cdu') {
      if (!s.keys?.length || !s.expect) bad(`${f}: CDU step "${s.id}" needs keys and expect`);
      for (const k of s.keys ?? []) {
        const isKey = k.length > 1 && CDU_KEYS.has(k);
        if (!isKey && !/^[A-Z0-9./ -]+$/.test(k)) bad(`${f}: step "${s.id}" key token "${k}" is neither a key nor typeable text`);
      }
    }
    for (const p of [...Object.keys(s.expect ?? {}), ...Object.keys(s.set ?? {})])
      if (!SECTIONS.has(p.split('.')[0])) bad(`${f}: step "${s.id}" uses unknown state path "${p}"`);
  }
  total += proc.steps.length;
  if (!quiet) console.log(`✓ ${f.padEnd(26)} ${String(proc.steps.length).padStart(2)} steps (click ${kinds.click}, check ${kinds.check}, cdu ${kinds.cdu})`);
}
console.log(`${Object.keys(controls).length} controls, ${orders.size} procedures, ${total} steps, ${problems} problem(s).`);
process.exit(problems ? 1 : 0);
