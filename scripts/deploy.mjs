#!/usr/bin/env node
/**
 * Publishes the site by hand: tests, builds and pushes dist/ as a new commit on the gh-pages branch,
 * which GitHub Pages serves. Nothing is pushed if a test or the build fails.
 *   npm run deploy
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BRANCH = 'gh-pages';
const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' });
const git = (args, env = {}) => execFileSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();

if (git(['status', '--porcelain'])) {
  console.error('There are uncommitted changes: commit them first, so the site matches a commit.');
  process.exit(1);
}
const repo = path.basename(git(['remote', 'get-url', 'origin']), '.git');
run('npm', ['test']);
run('npm', ['run', 'build:pages', '--', `--base=/${repo}/`]);
fs.writeFileSync(path.join(dist, '.nojekyll'), ''); // serve the files as they are

// Commit dist/ through a temporary index: the checkout and the current branch are not touched.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-'));
try {
  const env = { GIT_INDEX_FILE: path.join(tmp, 'index') };
  git(['--work-tree', dist, 'add', '--all', '--force', '.'], env);
  const tree = git(['write-tree'], env);
  const parents = [];
  if (git(['ls-remote', '--heads', 'origin', BRANCH])) {
    git(['fetch', '--quiet', 'origin', BRANCH]);
    parents.push('-p', git(['rev-parse', 'FETCH_HEAD']));
  }
  const commit = git(['commit-tree', tree, ...parents, '-m', `Deploy ${git(['rev-parse', '--short', 'HEAD'])}`]);
  run('git', ['push', 'origin', `${commit}:refs/heads/${BRANCH}`]);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('Pushed. GitHub Pages shows the new version in a minute or two.');
