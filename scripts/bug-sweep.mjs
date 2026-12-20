// Explicit opt-in only. Keep running independent suites after a failure.
import { aircraftFolders } from './lesson-files.mjs';
import { spawnSync } from 'node:child_process';

const failed = [];
const review = new Set();
for (const [name, ...args] of [
  ['check-controls', '--quiet'],
  ['sweep-trainer'],
  ['test-a380-mfd'],
  ['test-a310-preparation'],
  // A crash loading one aircraft must not hide the remaining flight cases.
  ...aircraftFolders().flatMap(id => [
    ['test-procedures', '--aircraft', id, '--sweep'],
    ['test-flying', '--aircraft', id],
  ]),
]) {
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
