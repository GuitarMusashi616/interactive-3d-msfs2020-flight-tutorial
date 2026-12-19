/**
 * Browser half of scripts/perf.mjs (it may run under Windows node.exe, so it only uses playwright-core).
 * Input: env PERF_JOB (JSON: { url, chrome, aircraft, scenarios, seconds, settle, mobile }).
 * Output: one line `RESULT <json>` on stdout.
 */
import { chromium } from 'playwright-core';

const job = JSON.parse(process.env.PERF_JOB);
const log = (...a) => console.error(`[${job.aircraft}${job.mobile ? ' phone' : ''}]`, ...a);

const browser = await chromium.launch({
  executablePath: job.chrome,
  // Headless still renders on the real GPU with these; no vsync and no frame cap shows the headroom.
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--use-angle=default'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => log('page error:', e.message));
  await page.addInitScript((aircraft) => {
    try {
      localStorage.setItem('cockpit-trainer-config-v1', JSON.stringify({ flight: { aircraft }, sound: { enabled: false } }));
    } catch {}
    // Canvas → texture uploads (the display screens).
    const perf = (window.__perf = { uploads: 0, calls: 0 });
    // Draw calls, counted at the WebGL level (works on any version of the app).
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements']) {
      const orig = WebGL2RenderingContext.prototype[name];
      WebGL2RenderingContext.prototype[name] = function (...a) {
        perf.calls++;
        return orig.apply(this, a);
      };
    }
    for (const name of ['texImage2D', 'texSubImage2D']) {
      const orig = WebGL2RenderingContext.prototype[name];
      WebGL2RenderingContext.prototype[name] = function (...a) {
        if (a[a.length - 1] instanceof HTMLCanvasElement) perf.uploads++;
        return orig.apply(this, a);
      };
    }
  }, job.aircraft);
  const query = [job.mobile && 'ui=mobile', job.graphics && `graphics=${job.graphics}`, job.query].filter(Boolean).join('&');
  await page.goto(job.url + (query ? `?${query}` : ''));
  // The picker comes first: start the flight through the app's own config store (same module as the app's).
  await page.waitForFunction(() => document.querySelector('#root')?.childElementCount, null, { timeout: 60000 });
  const loadStart = Date.now();
  await page.evaluate(async () => {
    const { useConfig } = await import('/src/config.ts');
    const c = useConfig.getState();
    c.applyFlight(c.flight);
  });
  await page.waitForFunction(() => window.__trainer, null, { timeout: 120000 });
  const gpu = await page.evaluate(() => {
    const c = document.createElement('canvas').getContext('webgl2');
    const d = c.getExtension('WEBGL_debug_renderer_info');
    return d ? c.getParameter(d.UNMASKED_RENDERER_WEBGL) : '?';
  });
  log('GPU:', gpu);
  await page.waitForFunction(() => window.__trainer.store.getState().modelStatus === 'ready', null, { timeout: 180000 });
  const loadSeconds = (Date.now() - loadStart) / 1000;
  log(`cockpit ready after ${loadSeconds.toFixed(1)} s`);
  await page.waitForTimeout(3000);
  /**
   * Graphics memory of the model textures (estimate from sizes and formats: compressed BC1 / ETC1 / ETC2 RGB
   * 4 bits a pixel, other compressed formats 8, uncompressed RGBA 32; a third more for the mipmaps).
   * Display canvases are counted separately.
   */
  const textureMemory = () => page.evaluate(() => {
    const scene = window.__trainer.three?.scene;
    if (!scene) return null;
    const seen = new Set();
    let model = 0, displays = 0, count = 0;
    scene.traverse((o) => {
      for (const m of [o.material ?? []].flat())
        for (const t of Object.values(m)) {
          if (!t?.isTexture || seen.has(t.source ?? t)) continue;
          seen.add(t.source ?? t);
          const img = t.image ?? {};
          const w = img.width ?? 0, h = img.height ?? 0;
          if (t.isCanvasTexture) { displays += w * h * 4; continue; }
          const bpp = t.isCompressedTexture ? ([33776, 33777, 36196, 37492].includes(t.format) ? 4 : 8) : 32;
          model += (w * h * bpp) / 8 * (t.generateMipmaps || t.mipmaps?.length > 1 || t.isCompressedTexture ? 4 / 3 : 1);
          count++;
        }
    });
    return { modelMB: model / 1e6, displaysMB: displays / 1e6, textures: count };
  });
  const memAtLoad = await textureMemory();

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const scriptTime = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'ScriptDuration').value;

  /** Each scenario: set-up in the page, then optional work during the measurement. */
  const SETUP = {
    lessons: null, // measured while it runs (step changes: shader compiles)
    cold: (T) => T.store.getState().selectProcedure('power-up'),
    taxi: (T) => T.store.getState().selectProcedure('taxi'),
    takeoff: (T) => T.store.getState().selectProcedure('takeoff'),
    cruise: (T) => T.store.getState().selectProcedure('cruise'),
    approach: (T) => T.store.getState().selectProcedure('approach'),
    'free-idle': (T) => T.store.getState().startFree('runway'),
    'free-input': (T) => T.store.getState().startFree('runway'),
    // The ✈ Outside view (loads the exterior model on phones), from free flight so no lesson step
    // steers the camera back to its target.
    outside: async (T) => {
      T.store.getState().startFree('runway');
      await new Promise((r) => setTimeout(r, 1500));
      T.store.getState().viewExterior();
    },
  };

  // --eval: run a script (an expression, may be a promise) in the page and print its result.
  if (job.evalFile) {
    const fs = await import('node:fs');
    console.log('RESULT ' + JSON.stringify({ gpu, eval: await page.evaluate(fs.readFileSync(job.evalFile, 'utf8')), results: {} }));
    process.exit(0);
  }
  const results = {};
  for (const sc of job.scenarios) {
    if (!(sc in SETUP)) {
      log('unknown scenario', sc);
      continue;
    }
    if (SETUP[sc]) {
      await page.evaluate(`(${SETUP[sc].toString()})(window.__trainer)`);
      await page.waitForTimeout(job.settle * 1000);
    }
    if (job.profile) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
      await cdp.send('Profiler.start');
    }
    const s0 = await scriptTime();
    await page.evaluate((sc) => {
      const T = window.__trainer;
      const m = (window.__measure = { times: [], calls0: window.__perf.calls, uploads0: window.__perf.uploads, on: true, timers: [] });
      let last = performance.now();
      const loop = (t) => {
        if (!m.on) return;
        m.times.push(t - last);
        last = t;
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      if (sc === 'free-input') {
        // Like holding the stick keys: the stick, yoke and surfaces keep moving.
        let i = 0;
        m.timers.push(setInterval(() => {
          const st = T.store.getState();
          st.fly('roll', i % 8 < 4 ? 1 : -1, 5);
          st.fly('pitch', i % 6 < 3 ? 1 : -1, 2);
          i++;
        }, 100));
      }
      if (sc === 'lessons') {
        const ids = T.DATA.procedures.map((p) => p.id);
        let i = 0;
        m.timers.push(setInterval(() => T.store.getState().selectProcedure(ids[i++ % ids.length]), 1000));
      }
    }, sc);
    const seconds = sc === 'lessons' ? 13 : job.seconds;
    await page.waitForTimeout(seconds * 1000);
    const s1 = await scriptTime();
    let hot;
    if (job.profile) {
      const { profile } = await cdp.send('Profiler.stop');
      // Self time per function (name + file:line), top 15.
      const self = new Map();
      const dt = new Map();
      profile.samples.forEach((id, i) => dt.set(id, (dt.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)));
      let total = 0;
      for (const n of profile.nodes) {
        const t = dt.get(n.id) ?? 0;
        total += t;
        const f = n.callFrame;
        if (['(idle)', '(program)', '(garbage collector)', '(root)'].includes(f.functionName) && f.functionName !== '(garbage collector)') continue;
        const k = `${f.functionName || '(anon)'} ${f.url.split('/').pop().split('?')[0]}:${f.lineNumber + 1}`;
        self.set(k, (self.get(k) ?? 0) + t);
      }
      hot = [...self].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, t]) => `${((t / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
    }
    const r = await page.evaluate(() => {
      const m = window.__measure;
      m.on = false;
      m.timers.forEach(clearInterval);
      const times = m.times.slice(1).sort((a, b) => a - b);
      const total = times.reduce((a, b) => a + b, 0);
      const n = times.length;
      return {
        frames: n,
        fps: (n / total) * 1000,
        p95: times[Math.floor(n * 0.95)] ?? 0,
        max: times[n - 1] ?? 0,
        long: times.filter((t) => t > 50).length,
        calls: (window.__perf.calls - m.calls0) / (m.times.length - 1),
        uploadsPerS: ((window.__perf.uploads - m.uploads0) / total) * 1000,
      };
    });
    r.scriptMsPerFrame = ((s1 - s0) * 1000) / r.frames;
    if (job.shots) await page.screenshot({ path: `${job.shots}/${job.tag}-${job.aircraft}${job.mobile ? '-phone' : ''}-${sc}.png` });
    if (hot) r.hot = hot;
    results[sc] = r;
    log(`${sc}: ${r.fps.toFixed(0)} fps`);
  }
  const memAtEnd = await textureMemory();
  log('texture memory:', JSON.stringify(memAtEnd));
  console.log('RESULT ' + JSON.stringify({ gpu, results, load: { seconds: loadSeconds, memAtLoad, memAtEnd } }));
} finally {
  await browser.close();
}
