// Explicit opt-in only. Keep running independent suites after a failure.
import { aircraftFolders } from './lesson-files.mjs';
import { spawnSync } from 'node:child_process';

const aircraft = aircraftFolders();
const options = process.argv.slice(2);
const resume = options.length > 0;
const start = resume ? aircraft.indexOf(options[1]) : 0;
if (resume && (options.length !== 2 || options[0] !== '--from' || start < 0)) {
  console.error('Usage: npm run bug-sweep [-- --from ' + aircraft.join('|') + ']');
  process.exit(1);
}
const failed = [];
const review = new Set();
const shared = [
  ['check-controls', '--quiet'],
  ['sweep-trainer'],
  ['test-a380-mfd'],
  ['test-a310-preparation'],
];
// A crash loading one aircraft must not hide the remaining flight cases.
const flights = aircraft.slice(start).flatMap(id => [
  ['test-procedures', '--aircraft', id, '--sweep'],
  ['test-flying', '--aircraft', id],
]);
if (resume) console.log('Partial sweep. Skipping shared checks and starting at', aircraft[start]);
for (const [name, ...args] of [...(resume ? [] : shared), ...flights]) {
  const label = [name, ...args].join(' ');
  console.log('\n---', label, '---');
  const result = spawnSync(process.execPath, [`scripts/${name}.mjs`, ...args], {
    encoding: 'utf8', timeout: 600_000, maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) console.error(result.error);
  if (result.status !== 0) failed.push(label);
  let context = '';
  for (const line of (result.stdout + '\n' + result.stderr).split('\n')) {
    if (line.startsWith('===')) context = line;
    if (/skip \(wait timed out\)|node-names.txt not found/.test(line))
      review.add(`${context} ${line.trim()}`);
    else if (line.trim() && (result.status !== 0 || !/^\s*(✓|===)/.test(line))) console.log(line);
  }
}
if (resume) console.log('Partial results only for', aircraft.slice(start).join(', '));
console.log('\nFailed suites:', failed.join(', ') || 'none');
console.log('Requires investigation:', review.size);
const groups = new Map();
for (const item of review) {
  const match = item.match(/^=== (\S+) (\S+) \S+ → (\S+) .*?=== ~ (.+?) \(skip/);
  if (!match) {
    console.log(item);
    continue;
  }
  const [, aircraft, origin, dest, step] = match;
  const key = aircraft + ' ' + step;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(origin + '-' + dest);
}
for (const [step, routes] of groups) console.log('Wait timed out:', step, routes.join(', '));
console.log('Visual and input checks remain separate. See docs/bug-sweep.md.');
process.exitCode = failed.length ? 1 : review.size ? 2 : 0;
