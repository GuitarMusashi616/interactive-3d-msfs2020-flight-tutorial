<img src="assets/icon.svg" width="64" height="64" alt="">

# Interactive 3D MSFS 2020 flight tutorial: CJ4 cockpit trainer

A personal 3D cockpit rehearsal trainer for the **Cessna Citation CJ4 in Microsoft Flight Simulator 2020**.
It renders the real CJ4 virtual cockpit from your own MSFS install, then walks you through procedures
step by step. It highlights each control, says how to operate it in MSFS, and checks that you click the right one.

> ⚠️ **Personal use only.** The 3D model and textures come from your local MSFS installation and are
> converted into `assets-local/`, which is **git-ignored and must never be committed or shared**.
> The procedures are **examples: verify them in the sim**. They are beginner sim targets, not real-world CJ4 data.

Created in [T3 Code](https://t3.codes).

## Setup

Requirements: Node.js ≥ 20 (Linux / WSL), and MSFS 2020 installed (default path `/mnt/d/MSFS 2020`).

```bash
npm install
npm run setup-assets              # builds assets-local/ from /mnt/d/MSFS 2020 (≈6 s)
npm run dev                       # http://localhost:5173
```

Options for the asset step:

```bash
npm run setup-assets -- --msfs "/mnt/e/Games/MSFS 2020"   # or MSFS_ROOT=... npm run setup-assets
npm run setup-assets -- --lod 1                            # lighter model (LOD00 is the default)
npm run setup-assets -- --max-size 2048                    # full-res textures (default 1024)
npm run setup-assets -- --no-exterior                      # cockpit only (no ✈ Outside view)
```

Other scripts: `npm run build` (type check + production build), `npm run typecheck`,
`npm run check-controls` (checks that every mapped node exists in the converted model, that procedure
targets, CDU key sequences and state paths are valid; `-- --quiet` prints only problems).

## Using the trainer

The trainer flies one example trip, **KJFK → KBOS**, from cold & dark to shutdown, in 12 procedures
grouped by phase (picker at the top of the panel):

| # | Procedure | Starts |
|---|---|---|
| 1 | Cold & dark → power up | at the gate, everything off |
| 2 | FMS setup (POS INIT, origin/dest, RW04L + TRNG1 departure, EX1 airway, PERF INIT, TAKEOFF V-speeds) | at the gate |
| 3 | Engine start (RUN + START buttons, watch N2 / ITT) | at the gate |
| 4 | Before taxi & taxi | at the gate |
| 5 | Before takeoff | lined up on RW04L |
| 6 | Takeoff (TO thrust, VR, rotate, gear, YD, flaps, CLB) | lined up on RW04L |
| 7 | Climb with the autopilot (HDG, FLC, speed, AP, NAV, ALTS → ALT) | 1,500 ft after takeoff |
| 8 | Cruise & arrival setup (CRU thrust, PROG, ILS 04R via PUT, APPROACH REF) | climbing to FL240 |
| 9 | VNAV descent (ALT SEL, VNAV, VPATH, IDLE) | FL240 before PUT |
| 10 | ILS approach (tune, LOC1, APPR, LOC/GS capture, gear, flaps) | 3,000 ft, intercept heading |
| 11 | Landing (minimums, AP off, idle, touchdown, speedbrake) | 3 NM final |
| 12 | After landing & shutdown | rolling out at KBOS |

Picking a procedure (or a step in the list) **fast-forwards** the aircraft: every earlier step is applied
in order from cold & dark, then the procedure's start position is set. So the FMS route, V-speeds,
engines and lights are already as you left them.

- **Learn mode**: the camera glides to each control, which gets a pulsing cyan outline. A callout
  shows the instruction, how to do it in MSFS and, for knobs, the live value ("ALT SEL 3000 → 5000").
  The callout is placed beside the target (for CDU steps, beside the whole CDU), so it never covers the
  key or button you have to press. CDU steps frame the whole CDU from above the pedestal (so the yoke never
  sits between you and the keys).
- **Check steps** that watch a display ("N2 rises", "V-speeds on the PFD", "FMA shows TO / TO") glide to that
  display in both modes, with a "Watch: …" callout beside it.
- **Button lamps follow the aircraft**: the lit legends on the exterior-light, RUN/STOP, START, IGN and
  pitot-heat buttons (the model's `*_SEQ1` / `*_SEQ2` decals) light up when that system is on and the battery
  is on (RUN on the RUN/STOP button; START while the engine is starting).
- **Practice mode**: you only get the instruction; press **Hint**, or make 2 wrong clicks, to reveal the target.
- **Steps are checked against the simulated aircraft**, not just against clicks: "Flaps 15" completes when the
  flaps are at 15, "HDG mode" when the FMA shows HDG, a CDU step when the FMS holds the entry. Steps that
  wait for the aircraft (engine spool-up, altitude capture, glideslope) complete on their own. If the state
  is already right when a step starts, you get **"Already set: continue"**. **Skip** does the step for you.
- A **wrong click** names the control you clicked and says where the right one is. It does not operate it.
- The **"i"** button on the step card shows *why it matters*, the MSFS how-to and the disclaimer.
  The **«** button collapses the panel.
- **⏱** speeds up the simulation (2×–16×) for climbs and descents.

### Mouse

| Action | Effect |
|---|---|
| Left-click | press / toggle a control; levers move **forward / down one notch** |
| Right-click (no drag) | levers move **back / up one notch** (flaps up, throttle back) |
| Right-drag | look around (seat view: drag right = look right, drag up = look up) or orbit (after a glide) |
| Wheel | zoom; **over a knob or lever** it turns the knob (Shift or fast spinning = big steps) |
| Middle-drag | pan (orbit view) |

The browser menu is disabled over the 3D view. **⌂ Seat** returns to the pilot's eye point.

### Keyboard: walking

| Key | Effect |
|---|---|
| ↑ / ↓ | walk forward / back (level with the floor, in the direction you are looking) |
| ← / → | sidestep left / right |
| Shift + arrows | walk twice as fast |
| Ctrl+Space | back to the pilot's seat (same as **⌂ Seat**) |

You can walk out of the cockpit and down the cabin aisle to the aft bulkhead; the camera stays inside the
cabin. In the **✈ Outside** view the arrow keys walk around the aircraft freely. (The arrow keys don't act
while a form field, such as the procedure picker, has focus.)

### Outside view

When `setup-assets` has converted the exterior model, **✈ Outside** flies the camera out to a three-quarter
view of the whole aircraft: the default livery, gear, flaps and speedbrakes, and the engine fans follow the
simulator, and the nav (red / green / white), beacon, strobe, landing and taxi lights glow when they are on.
Right-drag orbits and the wheel dollies. A patch of apron and a soft shadow are drawn under the aircraft on the
ground. Step callouts and target outlines are hidden from outside; **⌂ Seat** or Ctrl+Space gets you back in.
The exterior is also visible from the cockpit (wings, engines, nose), as in MSFS.

**Yokes** start at the neutral, level pose from the model's own animations (the middle of
`HANDLING_YOKE_Lever_StickLR` / `StickForeAft`, which is where `CJ4_Cockpit.xml` puts zero input). Click a
yoke column or its base to hide / show it, as in MSFS (`HANDLING_Yoke_Hider_1/2`, clickable
`…_Hider_1_Add_2` base). **Hide yokes** in the panel does both. Hiding is never a wrong click, and it stays
as you set it across steps and procedures. Only on steps that use the yoke (trim, rotate) is the pilot's
yoke shown, and it disappears again afterwards.

### CDU

The pilot's CDU is a working, simplified FMS: pages, line-select keys, a scratchpad, MOD/EXEC.
Enter data by clicking the 3D keys, using **CDU ⧉** (pop-out copy, like MSFS), or by clicking the CDU
screen and typing:

| Keyboard | CDU |
|---|---|
| letters, digits, `/` `.` `-` space | scratchpad |
| Backspace / Delete | CLR (on an empty scratchpad: `DELETE`) |
| F1–F6 / Shift+F1–F6 | LSK 1L–6L / 1R–6R |
| Enter | EXEC |
| PgUp / PgDn | PREV / NEXT |
| Esc | leave the CDU |

Pages: INDEX, STATUS, POS INIT, FPLN (origin, destination, origin runway, VIA/TO rows), LEGS (altitude
constraints, e.g. `11000A`, `FL240`), DEP/ARR (runways, SIDs, approaches, transitions), PERF menu /
PERF INIT / TAKEOFF REF / APPROACH REF (with SEND), PROG, TUN (NAV1 / COM1) and DIR.

**Navigation data is a tiny built-in example** ([`src/sim/navdb.ts`](src/sim/navdb.ts)): KJFK, KBOS,
a few VORs, a fictional SID (`TRNG1`), airway (`EX1`) and approach fixes (`CF04R`, `FF04R`). V-speeds come
from a made-up formula. None of it is real data.

### Displays and simulation

The PFDs, MFDs, standby and CDUs are drawn on canvases mapped onto the real screen meshes:

- **PFD**: flight-mode annunciator (lateral / AP-YD / vertical, active green, armed white, V-prefix with
  VNAV), attitude with FD cue, speed tape with V-speed bugs and speed target, altitude tape with the
  selected altitude, VSI, HSI with heading bug, FMS (magenta) or LOC1 (green) course and deviation,
  glideslope, radio altitude.
- **MFD 1**: engine indications (N1, N2, ITT, fuel, throttle detent), flaps / gear / trim, heading-up map
  with the route. **MFD 2**: a systems / flight-plan summary page (trainer-specific).
- Power: BATTERY powers the standby and the pilot's PFD / MFD; AVIONICS powers the right side and the CDUs
  (simplified).

[`src/sim/sim.ts`](src/sim/sim.ts) is a small state model: electrics, lights, engines (start sequence,
spool, ITT), throttle detents (IDLE / CRU / CLB / TO), flaps, gear, brakes, autopilot modes (ROL, HDG, NAV,
LOC, TO / PIT, FLC, VS, ALT, ALTS, VPATH, GS; AP, YD, FD, VNAV, APPR, ½ bank, NAV source) and a very simple
flight model that always follows the flight director. Levers in the cockpit model follow it (flaps at 15 =
the middle of the flap animation, gear, throttles, switches, knobs).

The **sky** is procedural: a gradient dome with a sun, an fbm cloud layer at about 5,500 ft, fbm terrain
and both airports (runway with markings, taxiway, apron, hangars, tower). It is rendered into a cube map
from the pilot's eye only when the aircraft moves, so it costs almost nothing while parked. Terrain and
airports share one distance-haze curve, so the runway fades into the horizon like the ground around it.

## Asset pipeline (`scripts/setup-assets.mjs`)

It reads from the game folder **read-only** and writes only to `assets-local/cj4/` (git-ignored; the
script refuses to run if `.gitignore` doesn't list `assets-local/`).

1. Copies `asobo-aircraft-cj4/.../model/CJ4_Cockpit_LOD00.gltf` + `.bin` and the exterior
   `CJ4_LOD00.gltf` + `.bin` (written as `cockpit.*` and `exterior.*`). The exterior's skinned meshes
   (ground crew, wires) are dropped.
2. **Un-optimizes the MSFS glTF** (`ASOBO_asset_optimized`). The original isn't standard glTF:
   - primitives share one big index buffer and use `extras.ASOBO_primitive` (`StartIndex`, `PrimitiveCount`,
     `BaseVertexIndex`), so the script re-bases them into per-primitive `uint32` index accessors;
   - triangles are wound clockwise (D3D), so the script flips them for three.js;
   - normals and tangents are int8 and UVs are half-floats, so the script de-quantizes them to float32;
     `COLOR_0` (MSFS masks) is dropped.
   The rewritten data goes in a second buffer, `cockpit-attr.bin` / `exterior-attr.bin`.
3. **Textures**: decodes every DDS (BC1 / BC3 / BC7 via `texture2ddecoder.js`, signed BC5 normal maps
   with a built-in decoder, green flipped DirectX→OpenGL) and saves WebP. Missing textures are looked up in the
   `texture.cfg` fallback folders (`fs-base/texture/*`). Any texture that can't be decoded is dropped,
   and that material falls back to flat colour.
4. Strips `MSFT_texture_dds` / `ASOBO_*` extensions and keeps the useful hints (`glass`, `invisible`, `decal`)
   in material `extras`. (The real PFD/MFD/FMS are HTML/JS gauges; the trainer draws its own, see above.)
5. Writes `meta.json` (pilot eye from `cameras.cfg`, texture reports, whether the exterior was converted)
   and `node-names.txt` (cockpit nodes).

Vite serves `assets-local/` at `/assets-local/` in dev/preview only. It is never copied into `dist/`.

## Adding a control mapping

Control ids map to glTF node names in [`src/data/controls.json`](src/data/controls.json):

```jsonc
"ap.appr": {
  "label": "APPR button",
  "panel": "Autopilot panel (glareshield)",
  "location": "on the glareshield autopilot panel, right of HDG",   // used in wrong-click feedback
  "nodes": ["AUTOPILOT_Push_Approach"],                             // a click on any of these (or their children) counts
  "msfs": "Click to push."                                           // shown in the callout
}
```

Find node names with the **Control inspector**, in `assets-local/cj4/node-names.txt`, or in the game's
`model/CJ4_Cockpit.xml` (`NODE_ID` / `ANIM_NAME` parameters and `<Component Node="…">`). Then run
`npm run check-controls`.

## Adding a procedure step

Procedures are JSON files in [`src/data/procedures/`](src/data/procedures). Every file there is loaded
automatically, sorted by `order`, and validated with zod ([`src/data/schema.ts`](src/data/schema.ts)).
Errors show in the app.

```jsonc
{
  "id": "approach", "title": "ILS approach", "phase": "Arrival", "order": 10,
  "start": "approach",           // optional start preset: gate, runway, climb, cruise, descent, approach, final, rollout
  "summary": "…", "disclaimer": "EXAMPLE PROCEDURE – verify in sim…",
  "steps": [ … ]
}
```

Three kinds of step:

```jsonc
// click: operate the target control(s); done when `expect` matches the simulator state
{ "id": "flaps15", "title": "Flaps 15", "instruction": "Set flaps 15.", "targets": ["flaps_lever"],
  "expect": { "flaps": 15 }, "why": "…", "detail": "optional, shown under i", "msfs": "optional how-to override" }

// check: verification; with `expect` it completes by itself, without it the user presses "Checked".
// `frame` (optional) glides the camera to what should be watched: display.pfd1 / mfd1 / mfd2 / pfd2 / stby,
// or any control.
{ "id": "gs", "kind": "check", "title": "Glideslope capture", "instruction": "Watch GS turn green.",
  "frame": ["display.pfd1"], "expect": { "fgc.vert": "GS" }, "why": "…" }

// cdu: an entry on the CDU, validated against the FMS state. Words that are not key names are typed.
{ "id": "origin", "kind": "cdu", "title": "Origin KJFK", "instruction": "Type KJFK, then LSK 1L.",
  "keys": ["KJFK", "L1"], "targets": ["cdu.l1"], "expect": { "fmsWork.origin": "KJFK" }, "why": "…" }
```

- `expect` maps a dotted state path to a value, `{ "min": …, "max": … }` (numbers or references such as
  `"vr"`, `"v2+15"`), `{ "in": [ … ] }` or `{ "includes": … }`. Paths: `elec`, `lights`, `eng.0`, `throttle.0`
  (0 IDLE … 3 TO), `flaps`, `gear`, `fgc` (autopilot), `flight`, `fms`, plus `fmsWork` (the plan being
  edited, MOD or active), `fmsMod`, `vr`, `v2`.
- `match: "all"` needs every target (e.g. both throttles). `set` writes extra state when the step is skipped
  or fast-forwarded (scalar `expect` values are applied automatically).
- `npm run check-controls` validates targets, key tokens and state paths.

## Project layout

```
scripts/setup-assets.mjs    MSFS → assets-local/ converter (personal use)
scripts/check-controls.mjs  mapping sanity check
src/data/                   controls.json, procedures/*.json (12 phases), zod schema
src/sim/                    simulation (sim.ts), FMS / CDU (fms.ts), example nav DB, step ↔ sim glue (flow.ts)
src/displays/               canvas PFD / MFD / standby / CDU drawn onto the screen meshes
src/store.ts                zustand trainer state (steps, modes, click checking, fast-forward)
src/scene/                  R3F scene: cockpit + exterior models and animations, sky, camera rig (walking),
                            highlight, step callout, dev hook
src/ui/                     side panel, pop-out CDU, toast / instruction bar, inspector
```
