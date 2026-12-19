# Plan: performance and architecture

Goal: make adding more aircraft and higher-detail graphics options cheap. Each plane, tutorial and simulated FMS
has its own adjustments, but most of the systems are shared.

The first findings came from reading the code (December 2026). The A380 was then profiled on 18 December 2026
(see [Measurements](#measurements-december-2026)): that found the worst problem, the display texture uploads, which
is now fixed, and changed the order of the rest. Phase 0 turns that one-off profiling into a repeatable tool.

**Progress (18 December 2026):** Phases 0, 1, 1b (partly), 2, 3, 4, 5 and 6 are done. See
[Progress](#progress) for what changed, what the measurements showed and what is left. The sections below
describe the state before that work.

## What we have now

### Code that differs per aircraft is spread across many files

Adding a fourth plane today means editing about 15 files.

- Separate per-aircraft tables: `PROFILES` (`src/aircraft.ts`), `MODELS` (`src/sim/sim.ts`), `COCKPITS`
  (`src/scene/cockpitConfig.ts`), `EXTERIORS` (`src/scene/Exterior.tsx`), `SAME_AS` and the drawing `switch` in
  `src/displays/displays.ts`, texture sizes in `src/scene/compactTextures.ts`, and a hardcoded
  `['cj4', 'a320', 'a380']` in `vite.config.ts`.
- About 40 checks like `isAirbus()` or `aircraft === 'a380'` in shared code:
  - sim presets: `applyPreset` in `src/sim/sim.ts` hardcodes the speeds of each type
  - FMS start page and keyboard mapping (`src/sim/fms.ts`)
  - displays, audio (fan Hz in `src/audio/engine.ts`), UI
  - `src/store.ts` (hardcoded `MAP_CONTROLS`)
- `SimState` combines every aircraft's fields in one object: `elec` and `map` are CJ4-only, `ab` is Airbus-only,
  and `fgc` mixes both. `throttle: [number, number]` relies on a special case where the A380's four levers move
  in pairs (`leverOf`).
- `src/sim/fms.ts` mixes the shared flight-plan code (plan, legs, direct-to, activate) with the CJ4 CDU pages.
  `src/sim/cdu.ts` chooses between the CJ4 CDU and the Airbus MCDU with `isAirbus`. The A380 MFD reuses the MCDU
  logic with a different drawing.
- The A320 and A380 procedures are about 90% the same JSON. For example, the takeoff files differ in 4 of 137
  lines and the climb files in 8. The two `controls.json` files are about 1,300 lines each, with mostly the same
  controls.

### Measurements (December 2026)

#### How it was measured

- **Browser:** the Windows Chrome, driven by `playwright-core` run with the Windows `node.exe` (WSL's Chromium
  lacks system libraries such as `libnspr4`, and with WSL's NAT networking a Windows Chrome debugging port can't
  be reached from WSL). Headless Chrome with `--enable-gpu --ignore-gpu-blocklist` still renders on the real GPU
  (ANGLE / Direct3D 11, RTX 4090). `--disable-gpu-vsync --disable-frame-rate-limit` uncaps the frame rate, so
  the numbers show headroom rather than a 60 fps ceiling. Use headless windows only: visible test windows get
  closed while you work. Close only the test's own Chrome, never all Chrome processes.
- **Numbers:** frame times from a `requestAnimationFrame` loop. Main-thread script time per frame from CDP
  `Performance.getMetrics` (`ScriptDuration`). Hot functions from the CDP `Profiler`. WebGL and 2D-canvas calls
  counted by wrapping `WebGL2RenderingContext.prototype` and `CanvasRenderingContext2D.prototype` in an init
  script. GPU timer queries (`EXT_disjoint_timer_query_webgl2`) are not available in Chrome, so GPU-side costs
  were found by switching things off one at a time.
- **Scenarios:** each lesson is opened through `__trainer.store.getState().selectProcedure(id)` and measured
  after about 10 s. The phone layout uses `?ui=mobile`. `__trainer` has no access to the renderer: a temporary
  `three: { gl, scene, camera }` entry was added to `DevHook` for these runs.
- **Before / after:** the previous commit ran from a `git worktree` with its own Vite server on another port.

#### Results (A380, 1280×720 window, frame rate uncapped)

| Scenario | Before the display fix | After |
|---|---|---|
| Cold and dark, overhead or seat view | 200–380 fps | same |
| Free flight on the ground, idle | ~350 fps | same |
| Free flight, pressing flight-control keys | ~120 fps | — |
| Cruise | ~165 fps | — |
| Taxi | ~12 fps | ~120 fps |
| Before takeoff / takeoff | 8–15 fps | ~135 fps |
| ILS approach | ~9 fps | ~83 fps |

The previous commit (A380 switch / lever fixes, quick zoom) gave the same numbers as the one before it in every
scenario, desktop and phone layout. The lag had been there since the A380 was added; it shows once its displays
are powered.

#### What the measurements showed

1. **Display texture uploads were the bottleneck (now fixed).** With the displays on, ~6 canvases a frame were
   copied into WebGL textures. A 2D canvas lives on the GPU by default, and Chrome stalls the GPU at each copy into
   WebGL. The time showed up inside unrelated GL calls (`uniformMatrix4fv`, `bindTexture`), not in
   `texSubImage2D`. The frame rate got worse the longer it ran (13 → 9 fps over 15 s). Blocking only the canvas
   uploads from page load took takeoff from 10 to 150 fps; skipping `generateMipmap` changed nothing. Fixed in
   `src/displays/displays.ts`:
   - canvases in main memory (`willReadFrequently: true`): an update is a plain upload, 10 → ~78 fps
   - `premultiplyAlpha = true` on the (opaque) display textures: Chrome skips a per-pixel conversion
   - a redraw that makes the same drawing calls as the picture already in the texture is not uploaded (the
     calls are noted by a proxy around the context; the drawing code uses no images, gradients or `Path2D`)
   - screens not drawn by the 3D view in the last 20 frames are not redrawn (`material.onBeforeRender`)

   In the approach, uploads still take ~6 % of the time (screens that really change: PFD, ND).
2. **Many experiments are misleading for this kind of stall.** Resizing the canvas, setting `scene.environment`
   to null, or hiding groups of meshes each "fixed" the frame rate for a while: they reset the stalled pipeline or
   forced recompiles. Only an experiment applied from page load is reliable.
3. **`AdaptiveResolution` lowered the pixel ratio to 1 during the stall** without helping: the stall did not
   depend on resolution. Lowering the resolution only helps when the GPU is fill-rate bound.
4. **Draw calls are not a problem.** The batching in `staticBatch.ts` works: ~141 draw calls a frame in the
   cockpit, ~146 at the runway, ~240 in the approach view. From the seat, 407 meshes and 2.9 M triangles are drawn
   out of 4,244 cockpit meshes (and 1,730 exterior meshes).
5. **Matrix updates are the main CPU cost once anything moves.** When any cockpit clip changes, `touch(scene)`
   makes the next frame recompute the matrices of the whole cockpit. With flight-control keys pressed,
   `updateMatrixWorld` was the top function (~20 % of the time), and the frame rate fell from ~380 to ~120 fps.
   Only the nodes moved by the clips need updating.
6. **Culling walks every object every frame.** `projectObject` and `intersectsObject` take ~10–15 % of the
   time. The thousands of original meshes kept on `PICK_LAYER` for clicking are still visited by the renderer,
   although it never draws them.
7. **Steps that change the view hitch.** Skipping through lessons gave 100–230 ms frames in both builds. The
   profile shows shader compilation (`getProgramInfoLog` ~440 ms across one lesson) and `setProgram`: materials
   are compiled the first time they come into view.
8. **The outside world costs nothing while the aircraft stands still.** `Sky` renders the world only when its key
   changes (0 renders a second at the holding point). It was not measured in motion.
9. **The display pacing feeds back on itself.** `drawDisplays` owes `screens × hz × dt` redraws, so at a low frame
   rate it redraws more screens per frame (up to all of them), making the frame slower still.
10. **The 2D drawing itself is cheap.** In takeoff the displays made ~3,700 `fillText`, ~2,900 `lineTo` and
    ~2,300 `stroke` calls a second; even drawn in main memory, the drawing doesn't show up in the profile.

Not measured: a real phone (the `?ui=mobile` runs used the desktop GPU), the A320 and CJ4 in flight, the outside
view while moving, and memory use over a long session.

### Performance problems

Status after the measurements. Ordered by measured cost.

1. **Display uploads (fixed).** See measurement 1. What's left: per-screen rates, and limiting redraws per frame
   (measurement 9).
2. **Whole-cockpit matrix updates whenever a lever, knob or stick moves** (measurement 5).
3. **Culling visits the click-only meshes** (measurement 6).
4. **Shader compiles on first view cause hitches on step changes** (measurement 7).
5. **`AdaptiveResolution` lowers the resolution whatever the cause of a slow frame** (measurement 3).
6. **The scene is drawn every frame, even when nothing moves.** On desktop this is cheap (200+ fps cold and
   dark), but it keeps the GPU busy and drains phone batteries.
7. **The post-processing pass is always on** (`src/scene/Highlight.tsx`). Every frame goes through a 4× MSAA
   `EffectComposer` and the outline effect, even when nothing is highlighted. Not measured separately; with only
   ~145 draw calls it is probably small on desktop but may matter on phones.
8. **Work and allocations repeat every frame even though the sim only changes at 10 Hz:**
   - `cfg.anims(s)` builds a new object covering 100+ clips (`src/scene/Cockpit.tsx`).
   - Every lamp predicate runs.
   - `Sky` builds a string key of about 40 numbers.
   - `displays.ts` creates a new array with `[...screens.values()].filter`.

   None of these showed up in the profiles; they matter mainly for phones.
9. **React re-renders on every sim tick:**
   - `FlightPad` subscribes to the whole store with `useSim()`, so it re-renders 10 times a second.
   - `progressLines` is recalculated by 3 or 4 separate subscriptions on each tick.
   - Each tick runs immer `produce` over the whole state, FMS included. At 1000× speed that is about 200 sub-steps
     inside one draft.
10. **The JS bundle is one 2.5 MB file**, containing every aircraft's data (eager `import.meta.glob`), all display
    code, postprocessing and the inspector.
11. **Models and textures are stored uncompressed.** The A320 `cockpit.bin` is 90 MB of raw floats. WebP textures
    become uncompressed RGBA8 in GPU memory, and on phones they are shrunk on the CPU while loading. This is the
    main obstacle to a high-detail graphics option.
12. **All 22 airports are built at startup** (`src/scene/Sky.tsx`), although at most a few are ever visible.

## Target architecture

```
src/core/          sim loop, flight model, lnav, navdb, procedure flow, schema, stores
src/systems/       shared system modules: electrical, turbofan, apu, adirs, autoflight, autothrust, brakes, lights
src/fms/           plan.ts (shared), perf.ts, ui/cdu-wt.ts, ui/mcdu-airbus.ts, ui/mfd-airbus.ts
src/displays/      scheduler + instrument library (tapes, attitude, rose, FMA, CDU text grid)
src/aircraft/
  families/airbus/ shared Airbus systems settings, displays, controls, base procedures
  cj4/ a320/ a380/ index.ts → AircraftDefinition, plus controls/, procedures/, cockpit.ts, exterior.ts, audio.ts
```

### One `AircraftDefinition` per plane

- Loaded with `import()`, so each plane's code and data is its own chunk.
- It covers the profile, systems list and settings, power rules, performance tables, preset speeds, FMS front
  end, display list, cockpit and exterior wiring, audio settings and graphics budgets.
- A single list of aircraft drives both the app and `vite.config.ts`.

### Shared code never checks aircraft ids

It reads traits from the definition instead (`autothrust`, `fms.kind`, `audio.fanHz`, `presets.speeds`). A grep
check added to `check-controls` fails the build if an id check comes back into shared code.

### Systems are built from shared modules with settings

- Each module declares its state slice, initial values, tick function and actions.
- An aircraft picks its modules and settings (`turbofan({ count: 4, idleN1: 19.5 })`), plus an `override` hook
  for the few real differences.
- State gets one section per module (`s.sys.apu`, `s.sys.adirs`).
- `throttle` becomes `levers[]` plus an `engineLever[]` map, which removes the A380 special case.

### Procedures and controls have a base and an overlay

- `a380/procedures/03-engine-start.json` declares `"extends": "airbus/03-engine-start"` and lists only its
  changes: replace, insert, or remove steps by id, or override single fields.
- Each control is split in two. The meaning (label, panel, instructions) is shared by the family. The model
  mapping (nodes, location) belongs to each plane.
- Control metadata gets a `kind` (for example `map`), replacing hardcoded id sets such as `MAP_CONTROLS`.
- `check-controls` and `test-procedures` resolve the overlays before validating.
- This removes about 2,000 duplicated lines now. A future Airbus would be mostly an overlay.

### Each display is declared once

```ts
{ id, size, hz, powered(s), draw(g, W, H, s), mirrorOf? }
```

A scheduler redraws a screen only when it is visible and powered, at that screen's own rate (PFD around 20 Hz, FCU
and LCDs around 2 Hz), with a fixed maximum of redraws per frame so a slow frame doesn't bring more work. Two parts
of this already exist in `drawDisplays`: visibility comes from the renderer (`material.onBeforeRender`), and
"changed" is found by comparing the drawing calls with the last uploaded picture. That replaces the per-display
`deps` function planned before: it cannot get out of date when a drawing starts using another field. It relies on
the drawing code not using images, gradients or `Path2D` objects; the instrument library has to keep it that way,
or include those objects in the comparison. Canvases stay in main memory (`willReadFrequently`). If drawing ever
becomes a cost, it can move to a worker with `OffscreenCanvas`.

`mirrorOf` replaces the `SAME_AS` table. Instruments shared by several aircraft (tapes, attitude, compass rose, FMA,
CDU text grid) go into a library.

### The FMS splits in two layers

- **Shared core:** plan, legs, SID / approach, direct-to, activate, and performance (speed formulas become
  per-aircraft data tables instead of `AB_SPECS` and the CJ4 functions).
- **Front ends:** page logic and keyboard mapping for each cockpit. The A320 and A380 share the MCDU logic; the
  A380 only adds its MFD view. `FmsState` becomes the core state plus one section for the front end.

## Graphics settings

- **A single `graphics` settings store** with presets (Low / Medium / High / Ultra) and individual overrides:
  - render scale and maximum DPR, MSAA
  - texture set (1k / 2k / 4k), display canvas resolution
  - environment-map resolution, world draw distance, cloud quality
  - shadows, bloom on lamps and screens, ambient occlusion
- **Every part of the renderer reads only its own settings.** Most changes take effect immediately; changing the
  texture set reloads the model.
- **A default tier is picked from the GPU's capabilities.** The existing `AdaptiveResolution` keeps adjusting
  within the chosen tier, but only lowers the resolution when that actually raises the frame rate (otherwise it
  costs sharpness for nothing, as during the display stall).
- **Display canvas sizes count twice:** in memory and in upload time for every change. The A380 FCU canvas
  (2048×1024) is the largest single upload; screens that change all the time (PFD, ND) are where resolution costs
  the most.

## Phases

| # | Work | Risk |
|---|---|---|
| 0 | **Baseline and safety net:** `__trainer.three` (renderer, scene, camera) in `DevHook`; a `scripts/perf.mjs` runner using the method in [Measurements](#how-it-was-measured), with the scenarios of the results table for every aircraft (plus free flight with control input and the phone layout), reporting fps, script time per frame, draw calls and canvas uploads, and comparing against another branch; a Node benchmark that runs the sim at 1000×; a reference snapshot of the sim state at the end of every procedure and aircraft, so later refactors can be shown to leave the state identical | none |
| 1 | **Measured performance fixes**, in this order: (a) done: display uploads (main-memory canvases, unchanged pictures and hidden screens skipped); (b) update only the moved nodes' matrices instead of the whole cockpit after `touch`; (c) keep the click-only meshes out of the renderer's traversal; (d) compile all materials (`renderer.compileAsync`) after a model loads, including lamp, unlit and display materials, so step changes don't hitch; (e) per-screen display rates and a cap on redraws per frame; (f) `AdaptiveResolution` only when lowering resolution helps | low |
| 1b | **Unmeasured fixes, mostly for phones** (measure on a real phone first): composer only while highlighting; render only when something changes; skip per-frame work when the sim hasn't changed; tighter `FlightPad` and `progressLines` subscriptions; lazy-load postprocessing, inspector and DevHook; build airports lazily | low |
| 2 | **`AircraftDefinition` list**, moving the existing tables and `isAirbus` branches into it, with code split per aircraft | low, mostly moving code |
| 3 | **Systems built from modules** and state split per module | medium |
| 4 | **FMS split** into the shared core and per-cockpit front ends | medium |
| 5 | **Procedure and control overlays**, with the A380 rewritten as an overlay of the Airbus base | medium |
| 6 | **Asset pipeline** in `setup-assets`: compressed meshes (meshopt) and GPU-compressed textures (KTX2/Basis) in 1k/2k/4k sets, replacing the runtime `compactTextures`; then the graphics settings | medium |
| 7 | **High-detail features** behind the tiers (sun shadows, bloom, environment lighting from the sky render, higher-resolution displays, top-detail exterior) | — |

Phase 1 doesn't depend on the others and gives a quick win; each fix in it is checked with the Phase 0 runner
against the branch before it. Phases 2–5 should come before plane #4. Phase 6 must come before any high-detail
graphics work. Every phase has to pass `npm test` and the Phase 0 state snapshots, and must not lower the Phase 0
frame rates.

## Progress

### Phase 0 (done)

- `npm run perf` (`scripts/perf.mjs`, `scripts/perf-browser.mjs`): the scenarios of the results table for every
  aircraft, plus `lessons` (a new lesson every second: hitches), free flight idle and with stick input, and
  `--mobile`. Reports fps, 95th-percentile and worst frame, frames over 50 ms, script time per frame, draw
  calls (counted at the WebGL level, so any commit can be measured) and canvas uploads. `--compare <refs>` /
  `--refs <refs>` measure other commits from temporary worktrees; `--profile` adds the hottest functions;
  `--shots` saves screenshots; `--eval` runs a probe script in the page.
- `npm run sim-snapshot` (part of `npm test`): the state after every procedure (start, all steps skipped, then
  10 minutes at 100×) against `scripts/sim-snapshot.json`; it also times the sim at 1000× (about 5 ms per
  0.1 s tick). Every refactor below left all 36 snapshots identical.
- `__trainer.three` gives the renderer, scene and camera.

### Phase 1 (done) and 1b (partly)

Done: only the nodes a changed clip moves get new matrices; the click-only branches are hidden from the
renderer; shaders and textures are prepared after loading; displays redraw at per-screen rates, only when
the sim changed, at most two a frame; `AdaptiveResolution` undoes a step that did not help; airports are
built when they come near; the Sky key is numeric; the cockpit skips its clip and lamp work while nothing
changes; tighter `FlightPad` and progress-text subscriptions; postprocessing and the dev hook load lazily.

Found on the way:

- **Lights and the outline pass.** The outline effect draws its selection with the camera on another layer,
  where the lights (on layer 0) are not collected. three.js then saw a new light set twice a frame and set up
  the shader choice of every lit material again (`getParameters` / `getProgram`, ~12 % of the frame). The
  lights are now on every layer.
- **Don't put accessors on `visible`.** A getter on a few hundred objects' `visible` made `projectObject`
  slower for every object (the property lookups stop being monomorphic) and cost more than it saved. The
  click-only branches are hidden with a plain `visible = false` and `userData.pickOnly`; `shown()`,
  `drawnAgain()` and `revealPickOnly()` (for the outline) handle them.
- Materials drawn by meshes that need different shader variants (merged without tangents, moving parts with
  them) get their own copy.

Results (`npm run perf -- --refs 251fa7e,1ca1eb6 --mobile`; phase 0 commit → phase 1 commit, fps, RTX 4090):

| Scenario | CJ4 | A320 | A380 | A380 phone layout |
|---|---|---|---|---|
| lessons | 292 → 419 | 134 → 217 | 89 → 147 | 131 → 234 |
| cold and dark | 491 → 613 | 228 → 394 | 183 → 296 | 240 → 466 |
| taxi | 422 → 620 | 192 → 333 | 137 → 287 | 242 → 516 |
| takeoff | 417 → 586 | 158 → 280 | 112 → 225 | 179 → 350 |
| cruise | 396 → 465 | 262 → 271 | 151 → 205 | 305 → 306 |
| approach | 291 → 466 | 118 → 210 | 94 → 187 | 156 → 291 |
| free flight, idle | 743 → 764 | 291 → 363 | 166 → 300 | 317 → 575 |
| free flight, stick input | 587 → 682 | 174 → 341 | 82 → 275 | 130 → 517 |

Script time per frame roughly halved (A380 approach 9.8 → 4.6 ms). Single runs vary by ±15 %: compare in
one run, and repeat a surprising result (the A320 phone cruise once showed 346 → 245; repeated: 397 → 402).

Still open in Phase 1: the `lessons` scenario has 1–4 frames over 50 ms per 13 s (down from 7); what is left
there is not shader compiles. Not done in 1b, because it changes how phones render and needs a real phone
to judge: the composer only while highlighting (needs `antialias` on the canvas instead), rendering only when
something changes, and the immer draft at 1000× (5 ms a tick is acceptable).

### Phase 2 (done)

- `src/aircraft/ids.ts` is the one aircraft list (`AircraftId` comes from it; `vite.config.ts` reads it).
- `src/aircraft/<id>/profile.ts`: the facts and **traits** shared code reads (`family`, `fms.kind`,
  `fms.startPage`, `fms.directEngagesNav`, `managedSpeed`, `autothrust`, `altSelInit`, `engineIdle`,
  `presetSpeeds`, `mapControls`, `audio.*`, `phoneTextures`). The profiles are the only aircraft code in the
  main bundle (`src/aircraft/index.ts`).
- `src/aircraft/<id>/index.ts` exports the plane's **`AircraftDefinition`**: `model` (systems, controls,
  speeds: `sim.ts`), `fms` (the front end's `press` / `render`), `displays`, `cockpit`, `exterior`,
  `lessonVars` (template variables only its lessons use) and, for the Airbus types, `airbus` (an
  `AirbusSpec`: weights, speeds, climb table, autobrake). Each definition is its own chunk, loaded by
  `loadAircraft(id)` (`src/aircraft/load.ts`, together with the lesson data); shared code reaches it only
  through `definitionOf(id)` (`src/aircraft/definitions.ts`). The `MODELS`, `COCKPITS`, `DISPLAYS`,
  `EXTERIORS` and `SAME_AS` tables are gone.
- The family code moved under `src/aircraft/`: `cj4/sim.ts`, `cj4/draw.ts`; `airbus/sim.ts` (`makeAirbus`),
  `airbus/mcdu.ts`, `airbus/draw.ts`, `airbus/vars.ts`; `a380/draw.ts` (MFD, FCU). What differed between
  the A320 and the A380 inside the family code (`AB_SPECS`, `abTypeOf`, `type === 'a380'` branches) is now
  data in `a320/sim.ts` and `a380/sim.ts` (`A320_SPEC`, `A380_SPEC`).
- Shared drawing: `src/displays/lib.ts` (fonts, colours, text and box helpers: the start of the instrument
  library) and `src/displays/cdu.ts` (the CDU / MCDU text grid). `src/displays/displays.ts` is only the
  scheduler. The map helpers for `s.map` are in `src/sim/map.ts`.
- `check-controls` fails on an aircraft id check outside `src/aircraft/` and `src/data/` (no exceptions
  left), and on a static import of a plane's code (`src/aircraft/<folder>/…` other than `profile.ts`) from
  shared code or from the profiles, which would pull it back into the main bundle.
- Bundle: the app's main path went from 1,803 KB (index + App) to 1,706 KB (index + App + the three.js /
  sim chunk shared with the aircraft chunks). An aircraft adds its code chunk (CJ4 26 KB; A320 7 KB and
  A380 12 KB, plus the 61 KB Airbus family chunk) and its lesson data (77–92 KB).
- Sim snapshots unchanged; frame rates unchanged within run-to-run noise (A320 approach 180 → 173 fps and
  script time 4.85 → 5.05 ms/frame in one run, the other direction in another).

Left for Phase 3: a few shared places still branch on `profile.family` where the state itself is per family
(`s.ab`, `s.map`); the sim store starts with a bare `baseState` until the aircraft's code has loaded
(`main.tsx` renders only after `loadAircraft`).

### Phase 3 (done)

- **`src/systems/`**: a `SystemModule` declares its state section (`key`, `init()`), `tick`, `actions`
  (control id → handler) and optional hooks: `patched` (after a lesson step wrote state), `touchdown`,
  `preset`, plus `settings` that displays and UI read through `settingsOf(s, key)`. `buildSystems(list,
  override?)` puts an aircraft's list together: ticks in list order, an error if two modules claim a state
  section or a control; `override` can add / replace / remove actions or wrap the tick (no aircraft needs it
  yet). `withSystemActions()` merges the modules' controls with the aircraft's own and fails on a clash.
- **Shared modules:** `batterySwitch` (CJ4), `electrical` (batteries, external power, generators),
  `apu`, `adirs`, `airConditioning`, `groundSpoilers`, `autobrake` (buttons or selector + RTO), 
  `lightSelectors`, `movingMap` (CJ4 MFD map and Airbus ND: ranges, formats, auto range, which knobs).
  **Family modules:** `fadecEngines`, `airbusGuidance` (autothrust from the levers, takeoff / climb mode
  changes, ILS autotune, FMS phase) and `ecam` in `src/aircraft/airbus/systems.ts`; the CJ4 engines in
  `cj4/sim.ts`. Each type lists its modules with settings in its `sim.ts` (the A380 differs from the A320 only
  in its electrical, engine and autobrake settings); the autobrake fields left `AirbusSpec`.
- **State:** `s.sys.<module>` replaces `s.ab`, `s.elec` and `s.map` (`sys.apu.avail`, `sys.adirs.modes.0`,
  `sys.power.battery`, `sys.map.range`…); an aircraft has only its modules' sections. The two shared fields
  that were in `ab` moved: `fgc.apDiscAt`, `flight.vrNow`. `throttle` became `levers[]` with the profile's
  `engineLever` (A380 `[0, 0, 1, 1]`), so `leverOf` has no A380 case. Lesson JSON paths, the progress
  labels, `check-controls` sections and the README were updated.
- **Phase 2 leftovers:** no shared code branches on `profile.family` any more (map buttons read the map
  module's settings, the APU sound reads `sys.apu?.n`, the CDU pop-out text is the `fms.unpowered` trait,
  `applyPatch`'s APU / ADIRS fix-ups are module `patched` hooks); `check-controls` now also rejects
  `.family ===` in shared code. The placeholder state before the aircraft's code loads has `sys: {}`
  (shared code reads sections with `?.`); `initTrainer()` replaces it before anything renders.
- **Proof the sim is unchanged:** the snapshot format changed with the state shape, so a copy of
  `sim-snapshot.mjs` mapped every new state back to the old shape and hashed it: all 36 snapshots
  identical to the old reference. Only then was `sim-snapshot.json` regenerated; its digest now has one
  entry per module section (`sys.apu`, …). The same control ids (with the same click / right-click / wheel
  handlers) exist for each aircraft as before; `test-procedures` skips exactly the same steps.
- **Measurements:** sim at 1000×: 6.45 / 6.80 ms a tick vs 6.59 / 6.48 before (alternating runs). Bundle:
  main path 1,705.9 → 1,706.6 KB; aircraft chunks ±0.5 KB. Frame rates (`npm run perf -- --compare
  d2b47b1`, before → after, fps):

  | Scenario | A380 | A320 | CJ4 |
  |---|---|---|---|
  | cold and dark | 274 → 291 | 399 → 414 | 983 → 986 |
  | takeoff | 185 → 189 | 268 → 260 | 851 → 866 |
  | approach | 169 → 182 | 209 → 204 | 622 → 633 |
  | free flight, stick input | 245 → 245 | 344 → 315 | 1063 → 1057 |

  The A320 stick-input drop did not repeat (second run: takeoff 261 → 259, approach 210 → 212, stick
  input 316 → 313).

Left for later phases: autoflight (FCU / EFIS actions, `fgc`) and the flight controls are still family
action tables, not modules; the CJ4 and Airbus engine spools are separate family modules rather than one
`turbofan` with settings (their start sequences differ more than settings can say); `s.fms.ab` stays until
the FMS split (Phase 4); `profile.mapControls` still lists the map knobs separately from the map module.

### Phase 4 (done)

- **FMS core, `src/fms/`:** `types.ts` (plan, leg and screen types, `CDU_KEYS`, `FmsState`, the
  `FmsFrontEnd` interface), `plan.ts` (plan → legs, distance, the modified plan, runway / SID /
  approach / transition selection, direct-to index, `startDirect`, `activatePlan`), `perf.ts` (speed and
  fuel formulas over per-aircraft **tables**), `unit.ts` (scratchpad and page helpers, screen building
  blocks, the keyboard keys all units share, `pressFms` / `renderFms` / `initialFms`, which replace
  `src/sim/cdu.ts`). `src/sim/fms.ts` is gone.
- **Front ends** (one per cockpit, in the aircraft chunks): `cj4/cdu.ts` (`WT_CDU`: Working Title CDU
  pages and keyboard) and `airbus/mcdu.ts` (`AIRBUS_MCDU`, used by the A320 and the A380);
  `a380/mfd.ts` is the A380's MFD view of the same MCDU (moved out of `a380/draw.ts`). A front end
  declares its state section key, `init`, `press`, `render`, `keyboard`, its pop-out key `pad` (function
  rows, number row, help line) and `scratchBox`. The definition's `fms` is the front end; the pop-out
  and the CDU text grid read it instead of `profile.fms.kind`.
- **Performance tables:** each definition has `perf: PerfTables` (takeoff V1 as a linear function of
  weight plus VR / V2 / VT offsets; VLS / VREF linear plus a per-flap-setting addition, VAPP offset, F / S
  factors and green dot; managed climb speed; trip and taxi fuel). `CJ4_PERF` (cj4/sim.ts),
  `A320_PERF`, `A380_PERF` replace the CJ4 `takeoffSpeeds` / `approachSpeeds` functions and the
  `takeoffSpeeds` / `approachSpeeds` / `climbSpeed` / `trip` / `taxi` members of `AirbusSpec`. The
  tables evaluate the same arithmetic in the same order, so every speed is bit-identical.
- **State:** `FmsState` is the core (`page`, `pageNum`, `scratch`, `msg`, `act`, `mod`, `pendingDirect`,
  `activeLeg`, `direct`, `crzAlt`, `nav1`, `com1`) plus the front end's section: `fms.wt` (POS INIT, the
  ARRIVAL selection and the PERF entries that were `fms.perf.*` / `fms.posLoaded`) or `fms.mcdu` (what
  was `fms.ab`, plus the ARRIVAL selection). An aircraft has only its own section (`wtOf()` /
  `mcduOf()` read it); `fms.perf.crzAlt` became `fms.crzAlt`. Page ids are the front end's own
  (`WtPage`, `McduPage`); the core stores a string. Lesson JSON paths and the README were updated.
- **Proof the sim is unchanged:** as in Phase 3, a copy of `sim-snapshot.mjs` mapped every new FMS
  state back to the old shape (wt → `perf` / `posLoaded` / `pos` / `arrSelApproach`, mcdu → `ab`,
  `crzAlt` → `perf.crzAlt`, the old defaults for the section the aircraft does not have) and hashed it
  against the old reference: all 36 snapshots identical (and 108 differences when those defaults were
  perturbed, so the check bites). Only then was `sim-snapshot.json` regenerated; its digest now has
  `fms` (core) and `fms.wt` / `fms.mcdu` entries. Also identical to the previous commit: the rendered
  screens (24,694: every page × page 1–3 at every step of every procedure), the keyboard mappings of
  each aircraft, and the steps `test-procedures` skips.
- **Measurements:** sim at 1000×: 5.57 / 5.58 ms a tick vs 5.66 / 5.71 before (alternating runs).
  Bundle: the main path (index + App + the shared three.js / sim chunk) went from 1,706.6 to 1,689.4 KB,
  as the CJ4 CDU pages left it (CJ4 code chunk 25.6 → 42.3 KB; Airbus family chunk 62.2 → 62.8 KB).
  Frame rates (`npm run perf -- --compare 989d85d`, before → after, fps):

  | Scenario | A380 | A320 | CJ4 |
  |---|---|---|---|
  | cold and dark | 312 → 320 | 428 → 435 | 969 → 995 |
  | takeoff | 202 → 209 | 268 → 280 | 854 → 869 |
  | approach | 179 → 184 | 221 → 227 | 619 → 634 |
  | free flight, stick input | 255 → 258 | 330 → 351 | 1040 → 1072 |

  (No FMS code runs per frame; the differences are run-to-run noise.)

Left for later: `profile.fms.kind` and `fms.startPage` stay in the profiles (the placeholder state
before an aircraft's code loads needs the start page); `CDU_KEYS` is still one list for all units (the
`cdu.<key>` control ids and `check-controls` use it); the WT CDU's empty weight (`bow`) is in its section's
initial values rather than in `CJ4_PERF`; the MCDU's own message strings and the two front ends'
scratchpad rules (DELETE vs CLR, 24 vs 22 characters) stay in each front end.

### Phase 5 (done)

- **Overlays, `src/data/overlay.ts`:** `resolveLessonData(files, families)` turns an aircraft's lesson
  files into plain controls and procedures. A procedure with `"extends": "<family>/<name>"` is the family's
  base with the overlay's other top-level fields on top (`null` removes one) and `steps` either a full list
  or step operations by id: `remove`, `replace`, `change` (single fields; `null` removes one) and `insert`
  (`after` / `before` a step, in order), applied in that order. A controls file with `"extends":
  "<family>"` lists every control the plane has, in its own order; each is the family's entry with the
  plane's fields on top. Unknown families, bases or step ids are errors (shown in the app like other data
  errors); an entry equal to the base is reported as lint by `check-controls`. One level of `extends`
  only. Plain TypeScript without imports, so Node loads it directly (Node 26 strips the types).
- **Family data, `src/data/families/airbus/`:** `controls.json` holds what each Airbus control means
  (`label`, `panel`, `instructions`, `kind`); `procedures/` holds the twelve base lessons. The A320 and
  A380 `controls.json` extend it with their model mapping (`nodes`, `location`) and the fields their
  cockpits word differently (the A380 rewords 77 of its 145 controls in at least one field: MFD fields
  instead of MCDU keys, four engines, ENG START on the overhead…). The base lessons are the A320's, so
  the A320 procedures are just `{ "extends": "airbus/<name>" }`; the A380 procedures list only their
  differences (disclaimer and summary, reworded instructions, the third and fourth engine's steps
  inserted, the BAT ESS / BAT APU steps, the autobrake selector).
- **Resolved at load time, in the data chunk:** each `src/data/<id>/index.ts` exports `lessons`, already
  resolved, so `schema.ts` and the main bundle are unchanged (338.0 KB either way). The A320 / A380 data
  chunks import the family's `index.ts`, which Rollup puts in a chunk the two share. Lesson data chunks
  (raw / gzip KB): A320 85.7 / 18.1 → 19.0 / 3.4, A380 92.7 / 18.8 → 47.9 / 7.9, plus the shared Airbus
  chunk 71.2 / 16.2 and the 2.8 KB resolver chunk; CJ4 unchanged.
- **`kind` on controls:** `kind: "map"` marks the map knobs (`efis.nd_mode` / `efis.nd_range` in the
  Airbus family, the seven DCP / CCP map knobs on the CJ4). `profile.mapControls` and its type field are
  gone; `store.ts` reads `DATA.controls[id].kind`. The zod `ControlSchema` has the optional `kind`;
  `ControlsFileSchema` became `ControlsSchema` (the resolved id → control map).
- **Checks:** `check-controls` resolves the overlays first (`scripts/lesson-files.mjs` reads the files
  as the data chunks bundle them), then validates as before, and also fails on overlay errors and lint, a
  family control no aircraft uses, and a base procedure no aircraft extends. `test-procedures`,
  `test-flying` and `sim-snapshot` load the data through the app loader, so they see the resolved data
  (and report overlay errors through `DATA.errors`).
- **Proof nothing changed:** `node scripts/compare-lesson-data.mjs --ref 8bd0637 --allow-map-kind`
  compares every aircraft's resolved controls (ids, order, fields) and procedures (fields, step ids and
  order, each step) with the files at the commit before this phase: identical, apart from the one
  intentional change, `kind: "map"` on 11 controls (2 A320, 2 A380, 7 CJ4), which `--allow-map-kind`
  accepts (without it the script lists exactly those 11). `npm test` passes with all 36 sim snapshots
  identical, and the `test-procedures` output (including which steps it skips) is byte-identical to the
  previous commit's.
- **Lines:** Airbus procedure files 4,318 → 2,615 (−1,703: A320 2,110 → 36, A380 2,208 → 469, family
  base 2,110). Airbus controls 2,675 → 2,797 (+122): only 63 labels / 68 instructions were the same in
  both planes, and `nodes` / `location` stay with each plane, so splitting meaning from mapping adds a
  family entry per control without removing much. In all, 5,148 lines removed and 739 added outside the
  family folder; with it, about −1,580 lines of data, plus 150 lines of resolver and 94 of scripts.
- **Measurements:** frame rates (`npm run perf -- --compare 8bd0637`, before → after, fps):

  | Scenario | A380 | A320 | CJ4 |
  |---|---|---|---|
  | lessons | 173 → 163 | 242 → 242 | 562 → 566 |
  | cold and dark | 322 → 303 | 420 → 421 | 857 → 875 |
  | takeoff | 213 → 203 | 272 → 278 | 743 → 755 |
  | approach | 196 → 169 | 222 → 228 | 624 → 622 |
  | free flight, stick input | 271 → 242 | 348 → 351 | 1066 → 1039 |

  No code that runs per frame changed, but the A380 came out lower in two runs, so it was measured again
  in the other order and then old / new / old (`--refs`): new first 179 / 332 / 217 / 193 / 272 against
  the old commit's 183 / 340 / 225 / 196 / 287 run second; then cold / takeoff / approach old 324 / 207 /
  190, new 314 / 208 / 187, old 312 / 203 / 183. The new build falls between two runs of the old one: the
  gap is drift between runs (the A380 varies more than the others). Sim at 1000×: 5.38 ms a tick.

Left for later: the base lessons and control meanings are the A320's wording, so a third Airbus would
override what reads A320-specific (the disclaimer names the A320 and iniBuilds); the A380 overlays repeat
their disclaimer in all twelve files (a per-aircraft default for top-level fields would remove that); the
CJ4 is a family of one and has no base; other id sets in shared code (`YOKE_TARGETS`, the yoke hiders,
`COVERING` in `cockpitConfig.ts`, `profile.cduFrame`) could become control kinds too; `location` stays per
plane even where the A320 and A380 texts are the same (10 controls).

### Phase 6 (done)

- **Meshes: meshoptimizer** (`EXT_meshopt_compression`, written by the repack step of
  `scripts/setup-assets.mjs`). Positions and UVs go through the exponential filter, so they are plain
  floats again once decoded (20 / 16 bits of mantissa: no node transforms change, which the clips,
  picking and batching rely on); normals and tangents are 8-bit octahedral (`KHR_mesh_quantization`);
  indices use the triangle codec (16-bit where they fit); animation data is lossless. The `.bin` files
  hold only compressed bytes, behind a data-less fallback buffer. Decoded in workers
  (`MeshoptDecoder.useWorkers`).
- **Textures: KTX2 / Basis Universal** (`KHR_texture_basisu`, `scripts/assets/textures.mjs`), one file
  per texture set: `tex-1k/`, `tex-2k/`, `tex-4k/` (at most 1024 / 2048 / 4096 px, never above the
  source). ETC1S for everything: colour maps (base colour, emissive; picked by material slot, not by
  file name) sRGB at quality 192, normal and occlusion / roughness / metal maps linear at quality 255
  without RDO; `--uastc-data` switches the linear maps to UASTC (sharper, ~5× larger; ETC1S measured
  PSNR ≈ 28 dB on a packed comp map vs. 41 for UASTC, 42 dB on normal maps). Encoded with the Khronos
  `ktx` tool (KTX-Software 4.4.2: `npm run setup-ktx` downloads it into `.tools/ktx/` and checks its
  SHA-256; the npm WASM encoders cap at 12 Mpix and were ~5× slower), cached in `.cache/ktx2/` by source,
  kind, size and codec, so a re-run only copies. Textures only an `ASOBO_*` extension used are no longer
  converted. DDS decoding moved to `scripts/assets/dds.mjs` (signed BC5 without BigInt: 4K normal maps
  decode in a fraction of the time).
- **Runtime** (`src/scene/models.ts`): `useModel()` replaces `compactTextures` (deleted, with
  `profile.phoneTextures`). The KTX2 loader (transcoder found by Vite through `import.meta.url`)
  transcodes in up to 8 workers to BC7 on desktops, ASTC / ETC2 on phones; the textures' data is dropped
  from main memory once uploaded. The glTF names the 1k files; the loading manager's URL modifier
  (`localModels.ts`) loads the chosen set, or the nearest smaller one that exists (`textureSets()`,
  `textureSetFor()`). The 8-bit normals are 3 components in 4 bytes, not a Direct3D vertex format:
  handed to WebGL as 4 components of the same bytes (`nativeNormals`).
- **Graphics settings** (`src/graphics.ts`, Flight setup → Graphics, `src/ui/GraphicsSettings.tsx`): one
  zustand store, persisted, with Low / Medium / High / Ultra presets plus per-setting overrides: render
  scale and highest DPR (`Scene`), MSAA (the outline composer and the outside world's render target),
  texture set (reloads: the `Scene` key includes the effective set, and the old set's models are dropped
  from the loader cache), display canvas scale (`displays.ts` rebuilds canvases and textures; the drawing
  code keeps its sizes through a `scale()`), environment-map size, airport draw distance and cloud slices
  (`Sky`, with the slice opacity scaled so density stays the same). Each part subscribes to its own
  setting only. Shadows, bloom and AO are in the store (on in Ultra) but nothing reads them yet (Phase
  7). The default tier comes from the GPU (`detectTier`): High for desktop GPUs, Medium for phones and
  integrated graphics, Low for software renderers, no compressed texture format or phones with < 4 GB;
  Ultra only by choice. Medium is the phone layout's old fixed settings, High the desktop's plus 2k
  textures. `?graphics=<tier>` and `?textures=<set>` force them for a visit (`perf --graphics`,
  `--query`). `AdaptiveResolution` now works between the tier's pixel ratio and its floor (render scale ×
  1 CSS px), still undoes a step that did not help, and steps back up while the frame rate is above 100.
- **Hosting and the repository:** the models and the 1k and 2k sets are committed; `tex-4k/` is in
  `.gitignore` and built locally. `HOSTED_TEXTURE_SETS` in `vite.config.ts` limits the hosted build (and
  its manifest) to the committed sets, so a local 4k set never gets deployed. A hosted download fetches
  the models plus one set (the one the graphics setting asks for); `?v=` cache cleanup keeps the other
  sets' cached files.
- **Perf runner:** reports load time (flight start → cockpit ready) and the estimated graphics memory of
  the model textures (from sizes and formats); `outside` scenario; `--graphics`, `--query`; `--compare`
  checks out a ref's own models when they differ from the working tree (old code cannot read the new
  ones).

Sizes (MB; meshes = `.bin` + `.gltf`):

| | CJ4 | A320 | A380 |
|---|---|---|---|
| meshes before → after | 34.6 → 11.6 | 149.3 → 46.5 | 198.4 → 92.3 |
| WebP 1k before | 8.7 | 38.5 | 40.5 |
| KTX2 1k / 2k / 4k | 7.3 / 20.7 / 20.7 | 35.8 / 86.0 / 127.8 | 44.3 / 143.3 / 507.8 |
| hosted download, High (models + 2k) before → after | 43.3 → 32.4 | 188.0 → 132.8 | 239.2 → 235.8 |
| hosted download, Medium / phones (models + 1k) | 19.0 | 82.6 | 136.9 |

`assets-local/` in the repository: 470 → 488 MB (models + 1k + 2k; the new files add up to that much
history, less the textures that are the same file in both sets); the 4k sets add 656 MB locally. First full `setup-assets` run (32 threads, all sets): CJ4 32 s, A320 + A380 16 min; re-runs
hit the cache.

Measurements (`npm run perf -- --compare 0b05260`, RTX 4090 via ANGLE/D3D11, default tier High,
means of 3 runs for the cockpit scenarios; run-to-run noise is about ±8 %):

| fps, 0b05260 → now | cold | takeoff | approach | free-input | outside |
|---|---|---|---|---|---|
| CJ4 | 653 → 654 | 615 → 608 | 544 → 541 | 720 → 771 | 566 → 514 |
| A320 | 413 → 407 | 288 → 273 | 247 → 238 | 341 → 319 | 151 → 143 |
| A380 | 349 → 336 | 240 → 238 | 226 → 221 | 290 → 280 | 73 → 74 |
| A380 phone (`--mobile`) | 531 → 531 | 376 → 362 | 376 → 356 | 401 → 350 | |

| | load time (s) | model texture memory (MB, estimate) |
|---|---|---|
| CJ4 | 3.3 → 3.5 | 365 → 316 |
| A320 | 5.2 → 6.0 | 1933 → 1413 |
| A380 | 6.4 → 8.0 | 1767 → 1738 |
| A380 phone | 6.6 → 4.9 | 241 → 315 (the old phone path halved some textures below 1k) |

Draw calls and GL calls per frame are identical. The Airbus cockpits are still 1–6 % slower than
before (mostly within noise, but consistently so). New code with the old assets measured the same as
before, so the cost is in the mesh data (quantized attributes). 4-component int8 normals
(`nativeNormals` in `src/scene/models.ts`) halved the gap; the rest was not tracked down. Screenshots of
every aircraft (cold, takeoff, approach, lessons, free flight, outside, A380 phone) match the old
build; mean brightness differs by < 1/255. Decals on the A380 overhead have slightly less contrast
(ETC1S). `npm test`: 36 snapshots, 0 differences.

Left for later: Phase 7 features behind the tiers (shadows, bloom, AO are settings only); a
quality pass on ETC1S comp maps (UASTC for them would roughly double the 1k / 2k sizes); the A380 load
time (+1.6 s, KTX2 transcode); the remaining 1–6 % Airbus frame-rate gap; the hosted site does not download another texture set when the setting changes (it then loads
that set from the network, uncached); the graphics settings were not tried on a real phone; the
main bundle grew by ~92 KB (KTX2 loader, zstd and meshopt decoders) and could load them lazily.

### Phase 7 (done, minimal)

Done (all three were already settings in the Phase 6 store; on in Ultra, off in Low / Medium / High, and
each can be switched on alone in Flight setup → Graphics):

- **Sun shadows** (`SunShadows` in `src/scene/Scene.tsx`): the main directional light casts a 2048² PCF
  soft shadow map fitted to the cockpit's bounds (the exterior keeps its ground shadow). While on, the light
  comes in through the windshield (ahead and above) rather than from behind, where the roof would shade the
  whole panel. Glass (transparent materials) casts none. The map is redrawn every 8th frame
  (`shadowMap.autoUpdate = false`): the cockpit hardly moves, a lever's shadow lags by a few frames.
- **Bloom** (`TargetHighlight.tsx`, in the existing composer): mipmap bloom, luminance threshold 0.9, so
  only lamp legends, display pixels and the target outline glow.
- **Ambient occlusion**: `N8AO` from `@react-three/postprocessing` (already a dependency), half
  resolution, 0.12 m radius. It is the expensive one, hence Ultra only.

Deferred: environment lighting from the sky render, higher-resolution displays beyond Ultra's
`displayScale` 1.5, top-detail exterior items; tuning the shadow direction per aircraft and against
the sky's sun.

Measurements (A380, RTX 4090, 1280×720, fps; single runs, noise about ±8 %):

| | takeoff | approach |
|---|---|---|
| High (default tier), b6fc42b → now | 233 → 220 | 216 → 215 |
| High + shadows only | 200 | 205 |
| High + bloom only | 238 | 215 |
| High + AO only | 116 | 110 |
| Ultra (all three, plus 8× MSAA, DPR 3, 4k, displays 1.5×) | 92 | 81 |

Shadows cost ~5–10 % and bloom nothing measurable, so either could move into High later; AO roughly
halves the frame rate. Screenshots (A380 takeoff and approach, Ultra vs. High): AO deepens creases and the
pedestal, bloom widens the target outline's glow and lamp legends, the shadows are subtle from the
seat. `npm test`: 36 snapshots, 0 differences.

## Adding a plane after Phases 2–5

1. Convert the models with `setup-assets` (add the aircraft to its source list).
2. Create `src/aircraft/<id>/index.ts`: profile, systems with their settings, performance tables, FMS front end,
   display list, cockpit / exterior wiring, audio.
3. Create `src/data/<id>/`: an `index.ts` like the A380's (it resolves the overlays), and a `controls.json`
   with `"extends": "<family>"` that maps each of the family's controls the plane has to its model
   (`nodes`, `location`), rewords what differs, and adds the controls only this plane has. A new family puts
   its control meanings and base lessons in `src/data/families/<family>/` (or, as the CJ4, plain files).
4. Write one procedure file per lesson: `{ "extends": "<family>/<name>" }` plus the changes (see
   `src/data/overlay.ts`), or full procedures for a new family.
5. Add the id to the aircraft list. `npm test` covers it automatically (`check-controls` resolves the
   overlays and reports changes equal to the base).
