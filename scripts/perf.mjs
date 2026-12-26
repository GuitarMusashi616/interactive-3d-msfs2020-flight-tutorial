#!/usr/bin/env node
/**
 * Frame-rate check in a real browser on the real GPU (see docs/architecture.md, "Testing and performance workflow").
 * Starts a Vite server, opens each aircraft in headless Chrome with the frame rate uncapped, and measures
 * the scenarios: fps, 95th-percentile and worst frame, frames over 50 ms, main-thread script time per
 * frame, draw calls per frame and canvas → texture uploads per second.
 *
 *   node scripts/perf.mjs [--aircraft a380,cj4] [--scenarios taxi,approach] [--seconds 5] [--mobile]
 *                         [--compare <ref>[,<ref>…] | --refs <ref>[,<ref>…]] [--json out.json] [--shots <dir>] [--profile] [--eval <page script>]
 *                         [--graphics low|medium|high|ultra] [--query <extra page query, e.g. textures=1k>]
 *
 * Scenarios: lessons, cold, taxi, takeoff, cruise, approach, free-idle, free-input (default) and outside.
 * --shots saves a screenshot per scenario; --profile adds the top functions by self time (CDP Profiler);
 * --eval runs a script in the page once the cockpit is ready and prints its result (no measurements).
 * --graphics forces a graphics tier (otherwise the one detected for the GPU). Each run also reports the load time
 * (flight start → cockpit ready) and the estimated graphics memory of the model textures.
 *
 * --compare also measures git refs (each from a temporary git worktree with its own Vite server) and shows
 * them side by side; --refs measures only those refs, not the working tree.
 * Under WSL it drives the Windows Chrome through the Windows node.exe (WSL's Chromium lacks libraries, and
 * a Windows Chrome debugging port cannot be reached from WSL). Elsewhere set CHROME to a Chrome binary.
 * Only the Chrome it launched is closed.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const ROOT = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const AIRCRAFT = opt('--aircraft', 'cj4,a320,a380,a310,kingair,tbm930,b747,c172').split(',');
const SCENARIOS = opt('--scenarios', 'lessons,cold,taxi,takeoff,cruise,approach,free-idle,free-input').split(',');
const seconds = +opt('--seconds', 5);
// --compare a,b: also measure these refs; --refs a,b: only these refs (the working tree can change meanwhile).
const compare = (opt('--refs') ?? opt('--compare'))?.split(',') ?? [];
const withCurrent = !args.includes('--refs');
const jsonOut = opt('--json');
const shots = opt('--shots');
if (shots) mkdirSync(shots, { recursive: true });
const layouts = args.includes('--mobile') ? [false, true] : [false];

const wsl = !!process.env.WSL_DISTRO_NAME && existsSync('/mnt/c/Windows');
const winChrome = '/mnt/c/Program Files/Google/Chrome/Application/chrome.exe';
const chrome = process.env.CHROME ?? (wsl ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
if (!chrome || (wsl && !process.env.CHROME && !existsSync(winChrome))) {
  console.error('No Chrome found: set CHROME to a Chrome / Chromium binary.');
  process.exit(1);
}
const winPath = (p) => execFileSync('wslpath', ['-w', p], { encoding: 'utf8' }).trim();

async function serve(root, port, cacheDir) {
  const server = await createServer({
    root,
    configFile: path.join(root, 'vite.config.ts'),
    cacheDir,
    logLevel: 'error',
    server: { host: '127.0.0.1', port, strictPort: false, hmr: false, fs: { strict: false } },
  });
  await server.listen();
  return { server, url: server.resolvedUrls.local[0] };
}

/**
 * A checkout of `ref`. Its models are linked from this tree when they are the same; otherwise (another
 * asset format, e.g. before the KTX2 / meshopt pipeline) the ref's own committed models are checked out.
 */
function worktree(ref) {
  const dir = mkdtempSync(path.join(tmpdir(), 'perf-ref-'));
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
  let sameAssets = true;
  try {
    execFileSync('git', ['diff', '--quiet', ref, '--', 'assets-local'], { cwd: ROOT });
  } catch {
    sameAssets = false;
  }
  git('worktree', 'add', '--detach', '--no-checkout', dir, ref);
  if (sameAssets) execFileSync('git', ['sparse-checkout', 'set', '--no-cone', '/*', '!/assets-local/'], { cwd: dir });
  else console.error(`${ref}: its models differ from this tree's, checking them out`);
  execFileSync('git', ['checkout', '--quiet'], { cwd: dir });
  symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  if (sameAssets) symlinkSync(path.join(ROOT, 'assets-local'), path.join(dir, 'assets-local'));
  return {
    dir,
    remove: () => {
      try {
        execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: ROOT });
      } catch {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

function runBrowser(job) {
  const script = path.join(ROOT, 'scripts/perf-browser.mjs');
  const env = { ...process.env, PERF_JOB: JSON.stringify(job) };
  const [cmd, argv] = wsl && !process.env.CHROME ? ['node.exe', [winPath(script)]] : [process.execPath, [script]];
  if (cmd === 'node.exe') env.WSLENV = [process.env.WSLENV, 'PERF_JOB'].filter(Boolean).join(':');
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, argv, { env, cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('error', reject);
    p.on('close', (code) => {
      const line = out.split('\n').find((l) => l.startsWith('RESULT '));
      if (!line) return reject(new Error(`browser run failed (exit ${code}): ${out.slice(-500)}`));
      resolve(JSON.parse(line.slice(7)));
    });
  });
}

const targets = withCurrent ? [{ name: 'current', root: ROOT }] : [];
const trees = compare.map(worktree);
targets.unshift(...compare.map((name, i) => ({ name, root: trees[i].dir })));

const all = {};
const loads = {};
try {
  for (const [i, t] of targets.entries()) {
    const { server, url } = await serve(t.root, 5191 + i, path.join(t.root === ROOT ? ROOT : t.root, 'node_modules/.vite-perf-' + i));
    t.url = url;
    try {
      for (const aircraft of AIRCRAFT)
        for (const mobile of layouts) {
          const key = `${aircraft}${mobile ? ' phone' : ''}`;
          const shotDir = shots && (wsl && !process.env.CHROME ? winPath(path.resolve(shots)) : path.resolve(shots));
          const tag = t.name.replace(/[^\w.-]/g, '_');
          const evalFile = opt('--eval') && (wsl && !process.env.CHROME ? winPath(path.resolve(opt('--eval'))) : path.resolve(opt('--eval')));
          const r = await runBrowser({ url, chrome, aircraft, scenarios: SCENARIOS, seconds, settle: 5, mobile, shots: shotDir, tag, profile: args.includes('--profile'), evalFile, graphics: opt('--graphics'), query: opt('--query') });
          if (evalFile) {
            console.log(`${t.name} ${key}:`, JSON.stringify(r.eval, null, 1));
            continue;
          }
          ((all[key] ??= {})[t.name] = r.results);
          ((loads[key] ??= {})[t.name] = r.load);
          all.gpu = r.gpu;
        }
    } finally {
      await server.close();
    }
  }
} finally {
  trees.forEach((t) => t.remove());
}

if (opt('--eval')) process.exit(0);
const f = (v, d = 0) => (v === undefined ? '—' : v.toFixed(d));
console.log(`\nGPU: ${all.gpu}\n`);
const cols = ['fps', 'p95 ms', 'max ms', '>50ms', 'script ms/f', 'calls/f', 'uploads/s'];
const cells = (r) => (r ? [f(r.fps), f(r.p95, 1), f(r.max, 0), f(r.long), f(r.scriptMsPerFrame, 2), f(r.calls), f(r.uploadsPerS)] : cols.map(() => '—'));
for (const [key, byTarget] of Object.entries(all)) {
  if (key === 'gpu') continue;
  console.log(`## ${key}\n`);
  const names = targets.map((t) => t.name);
  // The last one gets all the columns; the others their fps.
  const last = names[names.length - 1];
  const refs = names.slice(0, -1);
  console.log(`| scenario | ${refs.map((n) => `${n} fps | `).join('')}${cols.join(' | ')} |`);
  console.log(`|---|${refs.map(() => '---|').join('')}${cols.map(() => '---').join('|')}|`);
  for (const sc of SCENARIOS) {
    const cur = byTarget[last]?.[sc];
    const before = refs.map((n) => `${f(byTarget[n]?.[sc]?.fps)} | `).join('');
    console.log(`| ${sc} | ${before}${cells(cur).join(' | ')} |`);
  }
  const l = (n) => loads[key]?.[n];
  const mem = (m) => (m ? `${f(m.modelMB)} MB (${m.textures} textures; displays ${f(m.displaysMB)} MB)` : '—');
  for (const n of names) if (l(n)) console.log(`${n}: cockpit ready in ${f(l(n).seconds, 1)} s; model textures at load ${mem(l(n).memAtLoad)}, at the end ${mem(l(n).memAtEnd)}`);
  console.log();
  for (const sc of SCENARIOS)
    for (const n of names) if (byTarget[n]?.[sc]?.hot) console.log(`${n} ${sc}:\n  ${byTarget[n][sc].hot.join('\n  ')}\n`);
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ ...all, loads }, null, 1));
