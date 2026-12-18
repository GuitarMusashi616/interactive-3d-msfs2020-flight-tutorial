# Plan: performance and architecture

Goal: make adding more aircraft and higher-detail graphics options cheap. Each plane, tutorial and simulated FMS
has its own adjustments, but most of the systems are shared.

The findings below come from reading the code (December 2026), not from profiling. Phase 0 measures them before
anything changes.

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

### Possible performance problems

1. **The post-processing pass is always on** (`src/scene/Highlight.tsx`). Every frame goes through a 4× MSAA
   `EffectComposer` and the outline effect, even when nothing is highlighted.
2. **The scene is drawn every frame, even when nothing moves.** A cold-and-dark cockpit at the gate uses the GPU
   at full refresh rate.
3. **All displays are redrawn and re-uploaded at 12 Hz** whether or not anything changed or the screen is in view
   (`drawDisplays`). That includes the A320 FCU canvas at 1664 px and the 768² screens, and it continues in the
   outside view.
4. **Work and allocations repeat every frame even though the sim only changes at 10 Hz:**
   - `cfg.anims(s)` builds a new object covering 100+ clips (`src/scene/Cockpit.tsx`).
   - Every lamp predicate runs.
   - `Sky` builds a string key of about 40 numbers.
   - `displays.ts` creates a new array with `[...screens.values()].filter`.
5. **React re-renders on every sim tick:**
   - `FlightPad` subscribes to the whole store with `useSim()`, so it re-renders 10 times a second.
   - `progressLines` is recalculated by 3 or 4 separate subscriptions on each tick.
   - Each tick runs immer `produce` over the whole state, FMS included. At 1000× speed that is about 200 sub-steps
     inside one draft.
6. **The JS bundle is one 2.5 MB file**, containing every aircraft's data (eager `import.meta.glob`), all display
   code, postprocessing and the inspector.
7. **Models and textures are stored uncompressed.** The A320 `cockpit.bin` is 90 MB of raw floats. WebP textures
   become uncompressed RGBA8 in GPU memory, and on phones they are shrunk on the CPU while loading. This is the
   main obstacle to a high-detail graphics option.
8. **All 22 airports are built at startup** (`src/scene/Sky.tsx`), although at most a few are ever visible.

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
{ id, size, hz, powered(s), draw(g, W, H, s), mirrorOf?, deps?(s) }
```

A scheduler redraws a screen only when it is visible, powered and changed (`deps`), at that screen's own rate
(PFD around 20 Hz, FCU and LCDs around 2 Hz). `mirrorOf` replaces the `SAME_AS` table. Instruments shared by
several aircraft (tapes, attitude, compass rose, FMA, CDU text grid) go into a library.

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
  within the chosen tier.

## Phases

| # | Work | Risk |
|---|---|---|
| 0 | **Baseline and safety net:** an in-browser stats probe through `__trainer` (frame time, draw calls, GPU memory from `renderer.info`); a Node benchmark that runs the sim at 1000×; a reference snapshot of the sim state at the end of every procedure and aircraft, so later refactors can be shown to leave the state identical | none |
| 1 | **Quick performance fixes:** composer only while highlighting; display scheduler (visibility, change detection, per-screen rates); skip per-frame work when the sim hasn't changed; tighter `FlightPad` and `progressLines` subscriptions; lazy-load postprocessing, inspector and DevHook; build airports lazily; try rendering only when something changes | low |
| 2 | **`AircraftDefinition` list**, moving the existing tables and `isAirbus` branches into it, with code split per aircraft | low, mostly moving code |
| 3 | **Systems built from modules** and state split per module | medium |
| 4 | **FMS split** into the shared core and per-cockpit front ends | medium |
| 5 | **Procedure and control overlays**, with the A380 rewritten as an overlay of the Airbus base | medium |
| 6 | **Asset pipeline** in `setup-assets`: compressed meshes (meshopt) and GPU-compressed textures (KTX2/Basis) in 1k/2k/4k sets, replacing the runtime `compactTextures`; then the graphics settings | medium |
| 7 | **High-detail features** behind the tiers (sun shadows, bloom, environment lighting from the sky render, higher-resolution displays, top-detail exterior) | — |

Phase 1 doesn't depend on the others and gives a quick win. Phases 2–5 should come before plane #4. Phase 6 must
come before any high-detail graphics work. Every phase has to pass `npm test` and the Phase 0 state snapshots.

## Adding a plane after Phases 2–5

1. Convert the models with `setup-assets` (add the aircraft to its source list).
2. Create `src/aircraft/<id>/index.ts`: profile, systems with their settings, performance tables, FMS front end,
   display list, cockpit / exterior wiring, audio.
3. Map the family's controls to the model's nodes; add the controls only this plane has.
4. Write procedure overlays on the family base (or full procedures for a new family).
5. Add the id to the aircraft list. `npm test` covers it automatically.
