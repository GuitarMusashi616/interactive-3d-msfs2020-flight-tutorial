# Architecture

How the trainer is put together today, the rules that keep it that way, and how to add work, a new
aircraft in particular. The [README](../README.md) covers using the app, the lesson file format and the
script options; this document covers the structure behind them.

## Overview

The app is a React + three.js (react-three-fiber) single-page app built with Vite. It loads an aircraft's
real cockpit and exterior models (converted from a local MSFS 2020 install), runs a small simulation of
that aircraft's systems, FMS and flight, draws its displays onto the screen meshes, and walks the user
through lessons (procedures) step by step.

Most of the code is shared. Each aircraft adds:

- a **profile**: static facts and *traits*. It is small and in the main bundle.
- a **definition**: its systems, FMS front end, displays, cockpit and exterior wiring. It is its own
  lazily loaded chunk.
- its **lesson data**: controls and procedures. This is also its own chunk, and usually an overlay on
  its family's data.

Picking an aircraft calls `loadAircraft(id)` (`src/aircraft/load.ts`), which loads the definition chunk
and the data chunk in parallel. `main.tsx` renders only after that.

## Directory layout

```
src/aircraft/   ids.ts            the one aircraft list (AIRCRAFT_IDS → AircraftId)
                types.ts          AircraftProfile (traits) and AircraftDefinition
                index.ts          PROFILES (the only aircraft code in the main bundle), profileOf()
                definitions.ts    import.meta.glob('./*/index.ts'): one chunk per aircraft; definitionOf()
                load.ts           loadAircraft(): definition + lesson data
                <id>/             profile.ts, index.ts (the definition), sim.ts, displays.ts, draw.ts,
                                  cockpit.ts, exterior.ts, plus its FMS front end if it has its own
                airbus/           family code shared by the A320 / A380 / A310 (not an aircraft: no index.ts)
src/systems/    shared system modules and buildSystems()
src/fms/        FMS core (plan, perf, unit dispatch); front ends live in the aircraft folders
src/displays/   display scheduler (displays.ts), instrument library (lib.ts), CDU text grid (cdu.ts)
src/data/       <id>/ controls.json + procedures/*.json + index.ts; families/<family>/ base data;
                overlay.ts (resolver), schema.ts (zod + loader), vars.ts (route templates)
src/sim/        sim loop and state (sim.ts, state.ts), flight model (flying.ts), lnav, nav DB, routes, taxi
src/scene/      R3F scene: cockpit, exterior, sky / world, camera rig, picking, highlight, batching
src/audio/      Web Audio engine driven by sim events and the profile's audio traits
src/ui/         setup menu (with its Controls / Graphics / Sound pages), side panel, phone layout, CDU pop-out,
                flight pad, Move pad
src/graphics.ts graphics settings store and tiers
src/keybindings.ts  keyboard bindings (two keys per action, localStorage), held-key tracking
src/localModels.ts  finds / downloads / caches the model files and picks the texture set
scripts/        setup-assets, tests, sim snapshots, perf runner, deploy
assets-local/<id>/  converted models (committed: models + tex-1k + tex-2k; tex-4k is local only)
```

### Aircraft: ids, profiles, definitions

- `src/aircraft/ids.ts` is the single list of aircraft. The app, `vite.config.ts` (asset serving and
  hosted manifests) and `sim-snapshot` all read it.
- `<id>/profile.ts` exports an `AircraftProfile`. It holds names, asset folder, family, FMS kind and
  start page, detents, flaps, fuel unit, engine count and `engineLever`, preset speeds, walk limits,
  `cduFrame`, audio settings and so on. Shared code reads these **traits** instead of asking which
  aircraft it is. A family can share a partial profile (`airbus/profile.ts`: `AIRBUS`, `AIRBUS_AUDIO`).
- `<id>/index.ts` exports `definition: AircraftDefinition`, which contains:
  - `model` (`AircraftModel`, `src/sim/model.ts`): the systems, every control action, power rules,
    V-speeds, flight-model settings, presets, touchdown and fuel.
  - `fms`: the front end.
  - `perf`: performance tables.
  - `displays`, `cockpit` and `exterior`.
  - optional `lessonVars` (extra template variables) and `airbus` (an `AirbusSpec` for the family code).
- Shared code reaches a definition only through `definitionOf(id)`. Each definition is one chunk.
  Family code (`airbus/`) ends up in a chunk shared by its members.

### Systems (`src/systems/`)

A `SystemModule` declares:

- `key`: its state section, `s.sys.<key>`
- `init()`, `tick(s, dt)`, and `actions` (control id → handler)
- optional hooks: `patched` (after a lesson step wrote state), `touchdown`, `preset`
- optional `settings`, which displays and UI read through `settingsOf(s, key)`

An aircraft lists its modules with their settings in its `sim.ts`, in tick order:

```ts
buildSystems([electrical({ batteries: [...], generators: [...] }), apu(AIRBUS_APU), adirs(AIRBUS_ADIRS), ...])
```

`buildSystems` throws if two modules claim the same state section or control. The optional `override`
can add, replace or remove actions, or wrap the tick. `withSystemActions()` merges the modules' controls
with the aircraft's own.

- **Shared modules:** `batterySwitch`, `electrical`, `apu`, `adirs`, `airConditioning`,
  `groundSpoilers`, `autobrake`, `lightSelectors`, `movingMap`, `turboprop` (free-turbine PT6A engines:
  condition and propeller levers, starter, auto-ignition, generators, autofeather; the King Air), and `cabin`
  (`cabin.ts`, section `cabin`, every aircraft): passenger signs, cockpit lighting (dome, annunciator TEST / DIM,
  integral and flood dimmers), cabin lights, display brightness knobs (settings: knob → screens), the cockpit
  door and the PA briefing counter. Its controls have `kind: 'cabin'`: like `'map'` controls they work in any
  step. `cabinClips()` gives a cockpit config the clip fractions of its knobs, `screenBrightness()` dims the
  screen materials (`displays.ts`), and `Cockpit.tsx` turns the panel backlight / lamp / dome / flood state into
  emissive intensities and two point lights.
- **Family modules:** `fadecEngines`, `airbusGuidance` and `ecam` (`airbus/systems.ts`). The CJ4
  engines are in `cj4/sim.ts`. `fadecEngines` takes `startButtons` for a manual start (the A310).
- **Aircraft modules:** the A310's thrust rating panel (`a310/systems.ts`, section `trp`); the TBM 930's
  PT6A engine (`pt6Engine` in `tbm930/sim.ts`, section `pt6`) and its source / generator electrics (section `srcElec`).

State sections are typed in `SysState`, and readable settings in `SysSettings` (`src/systems/types.ts`).
An aircraft has only its own modules' sections, so shared code reads them with `?.`.

Autoflight (`fgc`, FCU / EFIS actions) and flight controls are still per-family action tables, not
modules.

### FMS (`src/fms/`)

- **Core**, shared by every unit:
  - `plan.ts`: plan → legs, modified plan, runway / SID / STAR / approach and transition selection, the
    procedure lists the DEPARTURE / ARRIVAL pages show (`runwayItems`, `sidItems`, `starItems`,
    `approachItems`), airway checks (`airwayStartsAt`, `airwayReaches`), same-name fixes (`resolveFix`,
    `fixChoices`), direct-to, activation
  - `lessons.ts`: helpers for the lesson variables: where the route's procedures are in each unit's lists
    and the key sequences that choose them, and the route entries to type
  - `perf.ts`: speed and fuel formulas over each aircraft's `PerfTables`
  - `descent.ts`: the top of descent (3° path to the first arrival constraint), for the NDs and the lesson variables
  - `unit.ts`: scratchpad and page helpers, `pressFms` / `renderFms` / `initialFms`, and the shared
    **SELECT DESIRED WPT** page (`SELWPT`): an entry whose fix name is not unique opens it (nearest
    first); choosing a line replays the key that made the entry, with the choice
  - `types.ts`: `FmsState`, `CDU_KEYS`, the `FmsFrontEnd` interface
- **Front ends** implement `FmsFrontEnd`: `key` (their section of `FmsState`), `init`, `press`,
  `render`, `keyboard`, the pop-out `pad`, and `scratchBox`. There are four today:
  - `cj4/cdu.ts` (`WT_CDU`, section `fms.wt`), also used by the 747-8i through its CDU adapter
    with widebody payload inputs and the 747 keypad mappings
  - `airbus/mcdu.ts` (`AIRBUS_MCDU`, section `fms.mcdu`), used by the A320, the A380 and the A310. The A380's MFD
    is a different *view* of the same MCDU (`a380/mfd.ts`), not a separate front end.
  - `kingair/g3x.ts` (`G3X`, section `fms.g3x`): the King Air's G3X Touch flight plan pane on the MFD.
    Its touch rows are the line-select keys L1–R6 (no MOD / EXEC); `kingair/layout.ts` places them, and
    the cockpit lays invisible `TOUCH_*` click boxes over them (`addParts`).
  - `tbm930/gtc.ts` (`GTC`, section `fms.gtc`): the G3000 touch controller. Its touch buttons are the
    line-select keys L1–R6 and its keypad the usual key names; `tbm930/layout.ts` places them on the
    screen, and the cockpit lays invisible `GEN_GTC_*` click boxes over them (`addParts`).
- `profile.fms.kind` and `fms.startPage` stay in the profile, because the placeholder state needs them
  before the aircraft's code has loaded.

### Navigation data and routes (`src/sim/`)

- `scripts/setup-navdata.mjs` (reader: `scripts/navdata/bgl.mjs`) converts the MSFS 2020 BGL files into
  `public/navdata/`: `fixes.bin` (every fix and airport, 20-byte records sorted by ident), `airways.bin`
  (airway pieces as fix-index lists) and `airports.json` (the menu airports' runways, ILS, SIDs, STARs and
  approaches, legs simplified to fixes). Re-run it after adding a menu airport.
- `navdata.ts` loads them (fetch in the browser, `fs` under Vite SSR in the scripts; `loadAircraft`
  awaits it) and binary-searches `fixes.bin` in place.
- `navdb.ts`: the menu airports (real runways and ILS once `applyNavData` ran), `SIDS` / `STARS` /
  `APPROACHES`, `findFixes` / `findFix` (airport, runway, terminal fixes, generated fixes, then the world)
  and `airwaySegment`. Without the files it keeps the old generated example data.
- `route.ts`: the flight's route (`setRoute` / `currentRoute`): runways, SID + transition, airways
  (`routefind.ts`: A* over the airway graph, with a penalty per airway change and for direct legs), STAR +
  transition, ILS approach + transition; or the pilot's route string (`parseRouteString`). `finish`
  derives the landmarks the lessons and presets use (`sidEnd`, `cruiseFix`, `iaf`, `cf`, `ff`).
  `scripts/show-routes.mjs KLAX-RJTT …` prints what it builds.

### Displays (`src/displays/`)

- `displays.ts` is a scheduler:
  - every screen has a main-memory canvas (`willReadFrequently`) and a `CanvasTexture` on the screen mesh
  - it redraws screens at per-screen rates (`SCREEN_HZ`), the most overdue first, at most
    `MAX_PER_FRAME` (2) a frame, and only when the sim changed
  - it skips screens the renderer hasn't drawn in the last 20 frames (`material.onBeforeRender`)
  - a redraw whose recorded drawing calls match the picture already in the texture is not uploaded
  - canvas sizes are scaled by the graphics `displayScale`
- An aircraft supplies a `DisplaySet` (`types.ts`): `sameAs` (screens that mirror another screen's
  canvas), `powered(id, s)` and `draw(id, g, W, H, s)`. Screen ids are the `ScreenId` union. Its
  `cockpit.ts` maps screen meshes to those ids.
- `lib.ts` holds fonts, colours and text / box helpers: the start of the instrument library. `cdu.ts`
  draws the CDU / MCDU text grid from a front end's `render()`. Airbus drawing is in `airbus/draw.ts`
  (shared) plus `a380/draw.ts`; `airbusDisplays()` builds a family `DisplaySet` with per-aircraft
  overrides.

### Lesson data (`src/data/`)

- Each aircraft has `controls.json` (control id → `label`, `panel`, `instructions`, `nodes`,
  `location`, optional `kind`) and `procedures/NN-name.json` (the 12 lessons). The format is in the
  README.
- **Families and overlays** (`overlay.ts`):
  - `families/<family>/` holds the control *meanings* and base procedures.
  - An aircraft's `controls.json` with `"extends": "<family>"` lists every control it has, in its own
    order. Each entry is the family's, plus the aircraft's model mapping (`nodes`, `location`) and any
    rewording.
  - A procedure with `"extends": "<family>/<name>"` overrides top-level fields (`null` removes one) and
    either gives a full `steps` list or step operations by id (`remove`, `replace`, `change`, `insert`).
  - Only one level of `extends` is allowed.
  - The A320 procedures are bare `extends` (the base *is* the A320's wording). The A380 lists only its
    differences. The CJ4 is a family of one: plain files, no base.
- `<id>/index.ts` resolves the overlays at load time, so the app and `schema.ts` (zod) only ever see
  plain data. Overlay errors appear in `DATA.errors` like other data errors.
- `kind: "map"` marks map knobs; `store.ts` reads it instead of keeping a hardcoded list.
- **Templating** (`vars.ts`): `{name}` variables come from the route (`routeVars`) plus the aircraft's
  `lessonVars`. Because routes differ, steps can also be:
  - conditional: `"when": "{hasSid}"` (or `"!{name}"`) leaves the step or group out when false / empty;
  - groups: `{ "id": …, "steps": [ … ] }`, and `"each": "route"` repeats a group per route entry with
    that entry's variables (`{i}`, `{via}`, `{to}`, `{viaKeys}`, …); step ids get `-<i>`;
  - key lists: an item `"{sidKeys}"` of a list variable is replaced by its items (`["NEXT", "L2"]`).
  Object keys are templated too (`"fmsWork.route.{i}.to"`).

### Scene and rendering (`src/scene/`)

- `Cockpit.tsx` loads `assets-local/<id>/cockpit.gltf` through `useModel()` (`models.ts`). It then
  applies the aircraft's `CockpitConfig`:
  - hidden nodes, hitboxes, `addParts`
  - screen materials, lamps, unlit legends
  - clip fractions (`anims`), `instant` knobs and `slow` parts (the cockpit door swings at its own pace)
  - `extraClips`: made-up clips for parts the model only moves from its own code (`rotationClips()` turns a node
    about an axis; the A310's toggles, IRS and start selectors and fuel levers)
- `Exterior.tsx` does the same with `ExteriorConfig`: hidden parts, `anims`, `spin`, gear, lights.
- `Cabin.tsx` (menu option `cabin` in `config.ts`, aircraft with a profile `cabin` trait) loads the optional
  `cabin.gltf` in its own Suspense and error boundary, after the cockpit. It is not clickable and is drawn only
  while the cockpit door is open (or still swinging shut) or the camera is in it (`registry.inCabin`, which also
  makes the PA louder). Its shaders, textures and geometry are sent to the GPU ahead (`warmUp`), so opening the
  door does not stall. The trait's mesh patterns pick out the light strips and signs. Its `walk` box joins the cockpit's in the camera rig
  while the door is open.
- `liveries.ts`: `useLivery()` swaps the textures of the cockpit, exterior and cabin for the chosen livery's
  (matched by image name through the glTF parser's associations; originals restored on change), and
  `LiveryParts` adds a livery's extra models to the exterior.
- Performance rules that are now built in:
  - `staticBatch.ts` merges static meshes. The original meshes stay hidden as pick-only (`userData.pickOnly`).
  - Only the nodes moved by changed clips get new matrices.
  - Shaders and textures are compiled and prepared after loading (`warmUp.ts`).
  - Lights are on every layer, so the outline pass doesn't trigger shader re-setup.
  - Don't put accessors on `visible`.
- `Sky.tsx` and `world/` render the outside: terrain, airports (built when they come near), clouds and
  other planes. `TargetHighlight.tsx` holds the composer: outline, plus bloom and AO when enabled.
  `Scene.tsx` sets up DPR, `AdaptiveResolution` and sun shadows.

### Graphics settings and tiers (`src/graphics.ts`)

- One persisted zustand store with the presets Low / Medium / High / Ultra plus per-setting overrides:
  - render scale and maximum DPR, MSAA
  - texture set (1k / 2k / 4k), display canvas scale
  - environment-map size, airport draw distance, cloud slices
  - shadows, bloom, AO (on in Ultra only)
- `detectTier()` picks the default:
  - **High** for desktop GPUs
  - **Medium** for phones and integrated graphics
  - **Low** for software renderers, devices without compressed textures, and phones with < 4 GB
  - **Ultra** only by choice
- `?graphics=<tier>` and `?textures=<set>` force a tier or texture set for one visit.
- Each part of the renderer subscribes only to its own setting. Changing the texture set reloads the
  model.
- `AdaptiveResolution` works between the tier's DPR and its floor, and undoes a step that didn't help.

### Asset pipeline (`scripts/setup-assets.mjs`)

For each aircraft in its `AIRCRAFT` table, `setup-assets` reads the cockpit and exterior glTF from the
sim's package folders (layered: the most specific package wins). It then:

1. drops skinned meshes and anything aft of `keepForwardOfZ`
2. un-optimizes the MSFS glTF and repacks it with meshoptimizer (`EXT_meshopt_compression`,
   `KHR_mesh_quantization`)
3. decodes the DDS textures and encodes KTX2 / Basis texture sets into `tex-1k/`, `tex-2k/` and `tex-4k/`.
   This needs the `ktx` tool: `npm run setup-ktx`. Results are cached in `.cache/ktx2/`.
4. writes `meta.json` (pilot eye from `cameras.cfg`), `node-names.txt` and `anim-names.txt` (plus
   `exterior-anim-names.txt`)
5. optional parts (`--parts`): the passenger `cabin` (interior model aft of `cabin.keepAftOfZ`, its own textures in
   `cabin/tex-*/`) and the `liveries` (texture pool `liveries/tex-*/`, extra models, `liveries.json`)

The sim folder is treated as read-only.

At runtime, `localModels.ts` picks the chosen texture set, or the nearest one there is. KTX2 is
transcoded in workers (BC7 on desktop, ASTC / ETC2 on phones), and meshopt is decoded in workers.

### Hosting and deploy

- **Local:** `npm run dev`. Vite serves `assets-local/` at `/assets-local/` (the plugin in
  `vite.config.ts`).
- **Hosted:** GitHub Pages, deployed by hand with `npm run deploy` (`scripts/deploy.mjs`). It needs a
  clean tree. It runs `npm test`, runs `build:pages` (`VITE_HOSTED=1`) and pushes `dist/` to `gh-pages`.
  - from `main`, it replaces the site
  - from any other branch, it publishes under `preview/<branch>/`
- The hosted build copies the models and `HOSTED_TEXTURE_SETS` (1k, 2k) and writes a manifest. A local
  4k set is never deployed.
- The browser downloads the models plus one texture set and caches them (Cache Storage). The optional parts
  (`cabin*`, `liveries*`: `optionalPart()` in `localModels.ts`) are in the manifest but not in that download;
  they are fetched when used.

## Rules and invariants

- **No aircraft-id checks in shared code.** Outside `src/aircraft/` and `src/data/`, code must not
  compare against an aircraft id (`=== 'a380'`, `case 'cj4'`), call `isAirbus()`, or compare
  `.family`. Read a profile trait or a module's settings instead. If a new difference shows up, add a
  trait to `AircraftProfile`, a field to a module's settings, or a member to the definition.
- **No static imports of plane code from shared code.** Shared code (and the profiles, and
  `src/aircraft/index.ts`) may import `src/aircraft/<folder>/profile.ts` and `import type` anything.
  Everything else goes through `definitionOf()`. A static import would pull the plane back into the main
  bundle.
- **Display drawing:** no images, gradients, patterns or `Path2D` objects in drawing code. The "picture
  unchanged" check compares the recorded call arguments, and those objects would compare as equal when
  they aren't. Draw with paths, `fillText` and plain colours (`lib.ts`). Keep canvases in main memory.
- **State per system module:** a module owns `s.sys.<key>` and nothing outside it writes that section.
  The exception is lesson `set` / `expect` paths, after which the module's `patched` hook repairs
  consistency. New aircraft-specific state goes in a module section or an FMS front-end section, not
  as new top-level `SimState` fields.
- **What `check-controls` enforces** (it runs in `npm test`):
  - overlays resolve (known family, base and step ids), and no overlay entry merely repeats its base
  - every family control is used by some aircraft, and every family base is extended by some aircraft
  - every control's `nodes` exist in `assets-local/<id>/node-names.txt` (click boxes a cockpit's `addParts` generates are exempt: the A380's `MFD_CPT_LSK*`, the King Air's `TOUCH_*`, the TBM's `GEN_*`)
  - step targets and frames are known controls; CDU steps have valid key tokens and an `expect`
  - `expect` / `set` paths start with a known state section; procedure `order` values are unique
  - the two code rules above (id checks, static imports)

  Its `CDU_KEYS` and `SECTIONS` lists must be kept in sync with `src/fms/types.ts` and the state.

## Testing and performance workflow

- **`npm test`** must pass before every commit. It runs:
  - `typecheck`
  - `check-controls --quiet`
  - `test-procedures`: every procedure of every aircraft on several routes, reporting steps that can't
    be completed
  - `test-flying`: taxi, takeoff, climb, turns and taxi-in by hand, with per-aircraft climb checks
  - `sim-snapshot`
- **Sim snapshots** (`scripts/sim-snapshot.mjs`, reference in `scripts/sim-snapshot.json`):
  - For every procedure it hashes the state at the start, after each skipped step, and after 10 min at
    100×, then compares with the reference. It also times the sim at 1000×.
  - A refactor must leave every snapshot identical.
  - Regenerate with `npm run sim-snapshot -- --update` **only** after an intended behaviour change, or
    when adding an aircraft or procedure. Say so in the commit.
  - When a refactor changes the *state shape*, first prove equivalence: map the new state back to the
    old shape in a throwaway copy of the script and compare with the old reference. Only then update.
- **`node scripts/compare-lesson-data.mjs --ref <commit>`** compares every aircraft's resolved
  controls and procedures with the plain files of an earlier commit. Use it when rewriting lesson files
  as overlays, to show nothing changed.
- **`npm run perf`** (`scripts/perf.mjs` + `perf-browser.mjs`) runs every aircraft in headless Chrome
  on the real GPU, with the frame rate uncapped (`--disable-gpu-vsync --disable-frame-rate-limit`).
  - Scenarios: lessons, cold, taxi, takeoff, cruise, approach, free-idle, free-input, outside.
  - It reports fps, p95 / worst frame, frames over 50 ms, script time per frame, draw calls, canvas
    uploads, load time and texture memory.
  - `--compare <ref>` measures another commit side by side from a temporary worktree. Other flags:
    `--mobile`, `--graphics <tier>`, `--profile`, `--shots <dir>`, `--eval <script>`.
  - Under WSL it drives the **Windows** Chrome through the Windows `node.exe`. Elsewhere, set `CHROME`.
  - Use headless only.
  - **Never kill Chrome by image name** (`taskkill /IM chrome.exe`, `pkill chrome`). The runner closes
    only the Chrome it launched. Do the same in any ad-hoc test.
  - Single runs vary by about ±8–15 %. Compare in one run, and repeat a surprising result.
- **Frame-rate rule:** a change must not lower the frame rates of the existing aircraft. Measure any
  change to per-frame code, rendering, assets or displays with `npm run perf -- --compare <base>`, and
  put the numbers in the commit or PR. A new aircraft should be measured too, especially its displays.

## How to add a new plane

The King Air 350i, the TBM 930 and the A310-300 were added this way (the table below records where their
models came from). All three are installed in the MSFS 2020 install on D:. Under WSL, the install root is `/mnt/d/MSFS 2020`. Official packages are
in `Updates/Official/Steam/`, add-ons in `Updates/Community/`.

| Aircraft | Package(s), most specific first | Models found |
|---|---|---|
| King Air 350i | `asobo-aircraft-kingair350/SimObjects/Airplanes/Asobo_KingAir350` | `model/KINGAIR_350I_interior_LOD0.gltf`, `model/KINGAIR_350I_LOD0.gltf` (one-digit LODs) |
| TBM 930 | `workingtitle-aircraft-tbm930-enhanced/…/Asobo_TBM930` (panel overlay), then `asobo-aircraft-tbm930/SimObjects/Airplanes/Asobo_TBM930` | `model/TBM930_interior_LOD00.gltf`, `model/TBM930_LOD00.gltf` |
| Boeing 747-8i | `asobo-aircraft-b7478i/SimObjects/Airplanes/Asobo_B747_8i` | `model/747_8I_INTERIOR_LOD00.gltf`, `model/747_8I_LOD01.gltf` (static bake for skinned wings and nacelles) |
| A310-300 | `microsoft-aircraft-a310-300/SimObjects/Airplanes/microsoft_a310_300` | `model.Interior/A310_INTERIOR_LOD01.gltf` (LODs start at 01); the exterior is only in livery folders such as `model.aviatorsclub/A310_EXTERIOR_LOD1.gltf` |

Their ids are `kingair`, `tbm930`, `a310` (lowercase letters and digits only: the import checks
assume `[a-z0-9]+`).

### 1. Convert the models

1. Add an entry to `AIRCRAFT` in `scripts/setup-assets.mjs`, using the CJ4 / A320 entries as examples:
   - `title` and `dirs` (package folders, most specific first)
   - `cockpit` / `exterior`: `{ folder, file: (lod) => …, lod }`. Map the LOD string to each package's
     naming.
   - `textureFolders`
   - if needed: `keepForwardOfZ` (cut the cabin), `keepSkins` (skinned parts to keep baked) and `lean`
     (for very large models)
2. Run `npm run setup-ktx` once. Then run
   `npm run setup-assets -- --aircraft <id> --source "/mnt/d/MSFS 2020"`. The script's default
   `--source` is `/mnt/d/Flight Simulator`, so pass it, or set `SIMULATOR_ROOT`.
3. Check `assets-local/<id>/`: `cockpit.gltf/.bin`, `exterior.gltf/.bin`, `tex-1k`, `tex-2k`, `tex-4k`,
   `meta.json` (the eye position), `node-names.txt`, `anim-names.txt` and
   `exterior-anim-names.txt`. These name lists are what you
   map controls and clips against.
4. Keep each file under 100 MB (GitHub's limit). Large `.bin` files are split into parts under 64 MB automatically. Commit the
   models and the 1k / 2k sets; `tex-4k/` is git-ignored. Aircraft in `LOCAL_ONLY_AIRCRAFT_IDS`, including the 747-8i, keep all converted assets local and use the same developer server or the folder picker on hosted builds.

### 2. Add the id and the profile

1. Add the id to `AIRCRAFT_IDS` in `src/aircraft/ids.ts`. The type checker then lists the
   `Record<AircraftId, …>` literals that need an entry: `PROFILES` in `src/aircraft/index.ts` and
   `useModels` in `src/localModels.ts`.
2. Create `src/aircraft/<id>/profile.ts`. Copy the closest existing profile and fill in every trait.
   Spread a family partial if one fits.
3. Widen union types in `types.ts` where the plane doesn't fit them, rather than special-casing it:
   - `family` (for example a new `'turboprop'` family)
   - `cduName`, `fms.kind`
   - `engines: 2 | 4`: the TBM needs `1`. Then grep for code that assumes two or more engines.

### 3. Systems and model (`<id>/sim.ts`)

- Build the systems list with `buildSystems([...])`, reusing the shared modules with settings:
  - `batterySwitch` or `electrical`
  - `apu` (none on the turboprops)
  - `lightSelectors`, `movingMap`, `autobrake`, and so on
- Write a new module only for a real system the existing ones can't express through settings. Put it in
  `src/systems/` if more than one plane will use it (both turboprops, for example a turboprop engine /
  propeller module). Otherwise put it in a family folder. Add its section to `SysState`, and its readable
  settings to `SysSettings`.
- Export the `AircraftModel`: `actions` (`withSystemActions(sys, own)`), the `power*` rules,
  `vspeeds`, `performance`, `wheelbase`, `pitchSpeed`, `groundForces`, `speedLimits`, `touchdown`,
  `preset`, `tripFuelLb` and `burnScale`.
- Export the `PerfTables` (`src/fms/perf.ts`).
- Use EXAMPLE values and label them as such: this is a trainer, not performance data.
- The A310 is an Airbus, but its cockpit is a conventional one with a CDU (no fly-by-wire, no FCU in the
  A320 sense). Decide early which parts of `airbus/` (`makeAirbus`, `AirbusSpec`, the ECAM module)
  really fit. Reuse those through settings and keep the rest A310-specific, instead of adding A310
  branches to the family code.
  (Done this way: the A310 uses `makeAirbus`, the family modules, the MCDU and the Airbus lesson base as
  overlays; its FCU, control column, TRP module, displays and the manual engine start are its own or settings.)

### 4. FMS front end

- If the plane's unit behaves like an existing one, reuse it: `WT_CDU` or `AIRBUS_MCDU`.
- Otherwise write a new `FmsFrontEnd` in the aircraft or family folder, with its own `FmsSections`
  entry. The TBM 930's Garmin touch controller is an example that will probably need one.
- Build it on the core (`plan.ts`, `perf.ts`, `unit.ts` helpers). Don't copy plan logic.
- New key names go into `CDU_KEYS` (`src/fms/types.ts`) **and** the copy in `check-controls.mjs`.

### 5. Displays

- Create `<id>/displays.ts`, exporting a `DisplaySet` (`sameAs`, `powered`, `draw`), and `<id>/draw.ts`
  with the drawing.
- Reuse `lib.ts` and `cdu.ts`. Move an instrument into `lib.ts` once a second aircraft needs it (the two
  turboprops are likely to share PFD parts).
- Follow the drawing constraints above.
- New screen ids go into the `ScreenId` union. Give them a rate in `SCREEN_HZ` and, if needed, a size in
  `DEFAULT_SIZES` (`displays.ts`).

### 6. Cockpit and exterior wiring

- Create `<id>/cockpit.ts` (`CockpitConfig`):
  - which meshes are screens (mesh name → `ScreenId`, using `screenMaterial`)
  - lamps (lamp mesh → `(s) => boolean`)
  - `anims`: clip name → fraction, from `anim-names.txt`
  - hidden nodes, hitboxes, `instant` knobs, `addParts` for generated click boxes
  - `extraClips` (with `rotationClips()`) for switches the model has no clip for
- Create `<id>/exterior.ts` (`ExteriorConfig`): hidden parts, gear / flaps / surface clips, `spin` (the
  propellers on the turboprops), lights, `gearClipSeconds`.
- Create `<id>/index.ts` with `export const definition: AircraftDefinition = { model, fms, perf,
  displays, cockpit, exterior, lessonVars? }`.
- If the plane has a yoke that covers other controls, `COVERING` in `cockpitConfig.ts` may need its
  control id.

### 7. Controls and procedures

- Create `src/data/<id>/index.ts` like the A380's (with a family) or the CJ4's (without).
- **Overlay of a family base:** this fits when the plane is a close variant of a family member (a
  future A320-family type, for example).
  - `controls.json` uses `"extends": "<family>"` and maps each control to `nodes` / `location`,
    rewording only what differs.
  - Procedures are `{ "extends": "<family>/<name>" }` plus step operations.
  - Note that the Airbus base wording is the A320's (the disclaimer names the A320 and iniBuilds), so
    a new member overrides those fields.
- **New family:** when two new planes share most of their meaning, create
  `src/data/families/<family>/` with `controls.json`, `procedures/` and an `index.ts` like the Airbus
  one. The King Air and TBM are candidates if their procedures turn out to be close. Otherwise write
  plain files, as the CJ4 does.
- Write the 12 procedures (`01-power-up` … `12-shutdown`), each with unique `order` values. Use the
  route template variables (`{origin}`, `{sid}`…, `src/data/vars.ts`). Use `lessonVars` for
  plane-specific ones.
- Mark map knobs `kind: "map"`. Run `npm run check-controls -- --aircraft <id>` until it is clean.

### 8. Tests, snapshots, perf

1. Add the id to the hardcoded lists in `scripts/test-procedures.mjs` and `scripts/test-flying.mjs`
   (and its `airbus` helper, or better, a trait-based check). Add a climb check for the new type. Also
   add it to the default `--aircraft` list in `scripts/perf.mjs`, and to the folder hint in
   `src/ui/LoadModels.tsx`.
2. Run `npm test`. Then run `npm run sim-snapshot -- --update` to add the new aircraft's snapshots, and
   check that the diff only *adds* entries, leaving every existing aircraft's unchanged.
3. Run `npm run perf -- --aircraft <id>`, and run `--compare <base>` for the others, to confirm they
   didn't change.
4. Update the README (aircraft list, `setup-assets` options) and this document if the structure changed.

## Known limitations and deferred work

- **Performance:**
  - The `lessons` scenario still has 1–4 frames over 50 ms per 13 s.
  - The Airbus cockpits are 1–6 % slower since the meshopt assets (quantized attributes).
  - The A380 load time is +1.6 s (KTX2 transcode).
  - The main bundle carries the KTX2, zstd and meshopt decoders (~92 KB), which could load lazily.
- **Phones:** nothing was measured on a real phone, and the graphics tiers weren't tried on one. Not
  done for phones yet: composer only while highlighting, rendering only on change, the immer draft at
  1000×.
- **Hosting:** changing the texture set on the hosted site loads the new set from the network,
  uncached.
- **Textures:** ETC1S comp maps lose some quality (UASTC would roughly double the 1k / 2k sizes), and
  A380 overhead decals have slightly less contrast.
- **Graphics:** not done yet:
  - environment lighting from the sky render
  - displays above Ultra's 1.5× scale
  - top-detail exterior items
  - per-aircraft shadow direction and matching the sky's sun
  - shadows could move into High (~5–10 % cost)
- **Systems:** autoflight and flight controls are family action tables, not modules. The CJ4 and Airbus
  engines are separate family modules, not one `turbofan` module. The TBM 930's PT6A (`tbm930/sim.ts`,
  section `pt6`) predates the shared `turboprop` module the King Air uses and is not built on it yet.
- **Navigation data:** procedures are simplified (no holds, arcs or course-to-intercept legs; a climb to
  an altitude is a point along the course); procedures only for the menu airports; magnetic variation is
  not applied to displayed courses (deferred); the NDs don't show nearby waypoints off the route yet.
  `test-flying` measures off-track only on en-route legs: real procedures turn tighter than an aircraft at
  climb speed can follow.
- **FMS:** `CDU_KEYS` is one list for every unit (and duplicated in `check-controls`). `sim-snapshot`'s
  `FMS_SECTIONS` lists only `wt` and `mcdu`, so the G3X / GTC sections are hashed inside `fms`. The WT CDU's empty
  weight is in its state section rather than `CJ4_PERF`. Scratchpad rules and messages stay per front
  end.
- **Data:**
  - The Airbus base wording is the A320's.
  - The A380 repeats its disclaimer in all 12 overlays (a per-aircraft default for top-level fields
    would fix that).
  - The CJ4 has no family base.
  - `YOKE_TARGETS`, the yoke hiders, `COVERING` and `profile.cduFrame` could become control kinds.
  - `location` is repeated per plane where the texts are the same.
- **Not measured:** the A320 and CJ4 in flight, the outside view in motion, and memory use over a long
  session.
