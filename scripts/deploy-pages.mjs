#!/usr/bin/env node
// Builds the hosted copy (no MSFS assets) and force-pushes it to the `gh-pages` branch of `origin`.
// Usage: npm run deploy-pages
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: root, ...opts });
const out = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8' }).trim();

const remote = out('git', ['remote', 'get-url', 'origin']);
const repo = path.basename(remote).replace(/\.git$/, '');

run('npx', ['tsc', '--noEmit', '-p', '.']);
run('npx', ['vite', 'build', `--base=/${repo}/`], { env: { ...process.env, VITE_HOSTED: '1' } });

// Never publish converted game assets.
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const bad = walk(dist).filter((f) => /assets-local|\.(gltf|glb|bin|dds|ktx2?)$/i.test(path.relative(dist, f)));
if (bad.length) {
  console.error('Refusing to deploy, MSFS-derived files found in dist/:\n' + bad.join('\n'));
  process.exit(1);
}

fs.writeFileSync(path.join(dist, '.nojekyll'), '');
const sha = out('git', ['rev-parse', '--short', 'HEAD']);
// Commit as the same identity as the source repository.
const ident = Object.fromEntries(['name', 'email'].flatMap((k) => {
  try { const v = out('git', ['config', `user.${k}`]); const K = k.toUpperCase(); return [[`GIT_AUTHOR_${K}`, v], [`GIT_COMMITTER_${K}`, v]]; }
  catch { return []; }
}));
const git = (...args) => run('git', args, { cwd: dist, env: { ...process.env, ...ident } });
git('init', '-q', '-b', 'gh-pages');
git('add', '-A');
git('commit', '-q', '-m', `Deploy ${sha}`);
git('push', '-q', '-f', remote, 'gh-pages');
fs.rmSync(path.join(dist, '.git'), { recursive: true, force: true });
console.log(`Deployed ${sha} to https://${out('gh', ['api', 'user', '-q', '.login']).toLowerCase()}.github.io/${repo}/`);
