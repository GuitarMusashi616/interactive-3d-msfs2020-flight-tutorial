<img src="assets/icon.svg" width="64" height="64" alt="">

# Interactive 3D flight tutorial: CJ4, A320neo, A380, A310, King Air, TBM 930, Cessna 172 G1000 and 747-8i cockpit trainer

A 3D cockpit rehearsal trainer for seven aircraft: the
**Cessna Citation CJ4**, the **Airbus A320neo V2 (iniBuilds)**, the **Airbus A380X (FlyByWire)**, the
**Airbus A310-300 (iniBuilds)**, the **Beechcraft King Air 350i** (Asobo), the **Daher TBM 930**
(Garmin G3000, single-engine turboprop), the **Cessna 172 G1000**, and the **Boeing 747-8 Intercontinental** (stock MSFS 2020). It renders the real virtual cockpit
from local aircraft models, then walks you through a whole flight step by step, between any two airports
you pick. It highlights each control, explains how to operate it, checks that you click the right one,
and plays synthesized cockpit sounds.

> Procedures are examples for simulator training. They are not real-world flight guidance.

Created in [T3 Code](https://t3.codes).

## Run it locally

You need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 22 or newer. Aircraft download from Cloudflare R2 on selection. A shallow clone skips historical aircraft binaries.

```bash
git clone --depth 1 https://github.com/guitarmusashi616/interactive-3d-msfs2020-flight-tutorial.git
cd interactive-3d-msfs2020-flight-tutorial
npm install
npm run dev
```

Open <http://localhost:5173>, select a plane to download it, then select it again to start. Stop the server with
Ctrl+C.

- To try a branch: `git fetch origin <branch> && git switch --detach FETCH_HEAD` before `npm install`.
- To use it from a phone on the same network: `npm run dev -- --host`, then open the "Network" address it prints.
- Faster start-up, without the development tools: `npm run build`, then `npm run preview` (<http://localhost:4173>).

## Live version (GitHub Pages)

**<https://guitarmusashi616.github.io/interactive-3d-msfs2020-flight-tutorial/>**

It is deployed by hand: commit your changes, then run `npm run deploy`. The script
([`scripts/deploy.mjs`](scripts/deploy.mjs)) runs `npm test`, builds for the `/<repo>/` sub-path and pushes `dist/` to
the `gh-pages` branch, which GitHub Pages serves. A failing test or build leaves the current site up. Pushing to
`main` does not change the site.

On `main` the script replaces the site. On any other branch it publishes a **preview** at
`…/interactive-3d-msfs2020-flight-tutorial/preview/<branch>/` and leaves the site itself alone.

The deployment includes a catalog of R2 assets with 1k and 2k textures. Select a plane to download it: the models plus the texture set your graphics
setting uses (see [Graphics settings](#graphics-settings)).
The illustration and progress bar fill with color during the download. Select the ready plane to
start the tutorial. Your browser reuses cached files on later visits unless site data is cleared
or evicted. You can also choose **Open assets-local folder** to use files from disk for this visit.

### Resuming a flight

The trainer saves one active flight in this browser every two seconds and when the page is hidden.
Reload to resume the aircraft, route, switches, instruments and lesson. Starting a new flight replaces
the save. Missing model files can be fetched again independently. Clearing site data, private browsing
or storage restrictions may remove the save. Keep only one active trainer tab per site.

## Rebuilding the aircraft files (optional)

Only needed to convert the models again, or to build the 4k texture set (not in the repository). It takes Node.js ≥ 22
(Linux / WSL), a compatible aircraft installation and the Khronos KTX-Software `ktx` encoder:

```bash
npm run setup-ktx                 # downloads KTX-Software 4.4.2 into .tools/ktx/ (Linux x86-64; SHA-256 checked)
npm run setup-assets              # builds assets-local/<aircraft>/ for every installed aircraft
```

Elsewhere, install [KTX-Software 4.4](https://github.com/KhronosGroup/KTX-Software/releases) and set `KTX` to its
`ktx` binary. A first run with all three texture sets takes about 1 min for the CJ4 and several minutes for each
Airbus (32 threads); encoded textures are cached in `.cache/ktx2/`, so later runs only re-encode what changed.

Options for the asset step:

```bash
npm run setup-assets -- --source "/path/to/flight-simulator"
npm run setup-assets -- --aircraft a320                    # one aircraft only (cj4 | a320 | a380 | a310 | kingair | tbm930 | b747 | c172 | all)
npm run setup-assets -- --lod 1                            # lighter cockpit model (LOD00 is the default)
npm run setup-assets -- --ext-lod 1                        # exterior LOD (CJ4, A380, King Air and TBM 930 default 00, A320 default 02, A310 1, 747-8i 01)
npm run setup-assets -- --texture-sets 1k,2k               # texture sets to build (default 1k,2k,4k)
npm run setup-assets -- --uastc-data                       # normal / occlusion-roughness-metal maps as UASTC (sharper, ~5× larger)
npm run setup-assets -- --no-exterior                      # cockpit only (no ✈ Outside view)
npm run setup-assets -- --parts cabin,liveries             # rebuild only these parts (cockpit, exterior, cabin, liveries; default all)
npm run setup-assets -- --livery-source "/path/to/liveries" # another folder of livery packages (repeatable)
```

The simulator folder defaults to the first of `/mnt/d/Flight Simulator`, `/mnt/d/MSFS 2020` and `/mnt/c/MSFS 2020`
that exists. **Liveries** are looked up in the aircraft's own package (its `texture.*` folders) and in every package
under `Updates/Community`, `Community`, `Updates/Official/Steam` and the `--livery-source` folders whose `aircraft.cfg`
names the aircraft as its `base_container`. **The passenger cabin** (A320neo, A380) is the part of the interior model
behind the cockpit wall.

An aircraft that is not installed is skipped. The A320 needs the base `microsoft-aircraft-a320neo` package;
the iniBuilds V2 update (`microsoft-aircraft-a320neo-enhanced`) is used on top of it when present. The A380 is the
FlyByWire community package (`flybywire-aircraft-a380-842`, in `Community` or `Updates/Community`). Its cockpit and
exterior are big: their `.bin` files are split into parts under 64 MB, and normals are stored compactly, so every file
stays well below GitHub's 100 MB limit. The A310-300 is the iniBuilds aircraft in the sim's base package
(`microsoft-aircraft-a310-300`): its cockpit LODs start at 01, and its exterior exists only in the livery folders
(the Airbus house livery, `model.Pax` with `texture.Airbus`, is used).
The King Air 350i is the default Asobo package
(`asobo-aircraft-kingair350`, in `Official`); its models use one-digit LOD names (`KINGAIR_350I_interior_LOD0.gltf`).
The 747-8i uses models from the stock `asobo-aircraft-b7478i` package. Run
`npm run setup-ktx`, then `npm run setup-assets -- --aircraft b747 --source "/mnt/d/MSFS 2020"`.
The hosted trainer downloads the published conversion on demand.
On the hosted site, use **Open assets-local folder** below the aircraft cards and select your `assets-local` folder.
The 747 lessons cover a four-engine start, TO/GA, the MCP, CDU route entry, and landing with autobrakes
and reverse thrust. They use a simplified MOD/EXEC CDU and example performance values. The package's
flight-deck model has no separate walkable passenger cabin. The conversion includes wing and engine texture replacements from the two
Aviators Club liveries and bakes the skinned outer-wing and nacelle geometry in its rest pose.

The TBM 930 is the Asobo package (`asobo-aircraft-tbm930`), with the Working
Title G3000 update (`workingtitle-aircraft-tbm930-enhanced`) layered on top; its pilot eye point allows for the
`reference_datum_position` of its `flight_model.cfg`.

Other scripts:

- `npm run build`: type check + production build. `npm run typecheck`: types only.
- `npm run check-controls`: for each aircraft, checks that every mapped node exists in the converted model and
  that procedure targets, CDU / MCDU key sequences and state paths are valid. `-- --aircraft a320` checks
  one aircraft; `-- --quiet` prints only problems. It also fails if shared code compares aircraft ids
  instead of reading the aircraft's traits.
- `npm run test-procedures`: runs every procedure of every aircraft against the simulation, on several
  routes, and reports steps that can't be completed.
- `npm run test-flying`: flies by hand: taxi out, takeoff, climb, turns, taxi in; prints the climb rates.
- `npm run sim-snapshot`: compares the simulator state after every procedure with the reference in
  `scripts/sim-snapshot.json` (a refactor must leave it identical; `-- --update` writes a new one after an
  intended change) and times the simulation at 1000×.
- `npm test`: all of the above.
- `npm run perf`: frame rate of every aircraft in a set of scenarios, in headless Chrome on the real GPU
  (fps, worst frames, script time, draw calls, display uploads). `-- --compare main` measures another git
  ref side by side; `-- --aircraft a380 --scenarios taxi,approach`, `--mobile`, `--profile`, `--shots dir`.
  Under WSL it drives the Windows Chrome; elsewhere set `CHROME`. See the header of
  [`scripts/perf.mjs`](scripts/perf.mjs).
- `npm run build:pages`: the hosted build, as `npm run deploy` runs it (see [Live version](#live-version-github-pages)).

## Choosing the aircraft and the flight

Each launch opens **Plan your flight**. Search the fleet, choose a livery and use the prefilled
KJFK → KBOS route or your last saved route. **Resume** continues a saved flight.
In flight, **☰** opens settings. Choose **Back to main menu** to plan another flight.

- **Aircraft**: CJ4, A320neo, A380, A310, King Air 350i, TBM 930, Cessna 172 G1000 or 747-8i. Choose an aircraft and livery before downloading.
- **Livery**: the paint schemes `setup-assets` found for the selected aircraft (its own and installed community
  liveries); **Default** is the model's own. The trainer remembers the choice per aircraft and loads replacement textures directly when starting the flight.
- **Passenger cabin** (A320neo and A380; **off by default**): shows the cabin behind the cockpit door. Open the
  door (`door.cockpit`: click the door behind you; it swings open) and walk back with the arrow keys. It is a large extra download
  (about 60–80 MB) and several million more triangles, so slower computers may stutter.
- **From / To**: 47 built-in airports, grouped by region: North America (KJFK, KBOS, KLAX, KSFO, KORD, KATL, KDEN,
  KSEA, KMIA, CYYZ), Europe (EGLL, LFPG, EHAM, EDDF, LEMD), Alaska (PANC Anchorage, PAFA Fairbanks, PAJN Juneau,
  PAKT Ketchikan, PABE Bethel, PAOM Nome, PABR Utqiagvik), Hawaii (PHNL Honolulu, PHOG Kahului, PHKO Kona, PHTO Hilo,
  PHLI Lihue), Japan (RJTT Haneda, RJAA Narita, RJBB Kansai, RJOO Itami, RJGG Chubu, RJCC New Chitose, RJFF Fukuoka,
  ROAH Naha, RJNO Oki on Okinoshima in Shimane), Korea (RKSI Incheon, RKSS Gimpo, RKPK Gimhae, RKPC Jeju), Thailand
  (VTBS Suvarnabhumi, VTBD Don Mueang, VTSP Phuket, VTCC Chiang Mai) and Vietnam (VVTS Tan Son Nhat, VVNB Noi Bai,
  VVDN Da Nang), with a departure and an arrival runway each ("Auto" picks the one best aligned with
  the route). The route must be at least 100 NM and within the aircraft's range (CJ4 2,000 NM,
  A320 3,400 NM, A380 8,000 NM, A310 4,800 NM, King Air 1,800 NM, TBM 930 1,700 NM, 747-8i 7,700 NM).
- **Cruise level**: from 6,000 ft up to what the route length allows (at most FL450 for the CJ4, FL390 for
  the A320, FL430 for the A380, FL410 for the A310, FL350 for the King Air, FL300 for the TBM 930, and FL430 for the 747-8i). The
  length allows for an airliner's ~300 ft per NM of climb; the TBM climbs steeper per mile (~500 ft/NM), so
  it gets higher levels on short trips (FL300 from about 210 NM).
- **Sound**: see [Sound](#sound).

**Start flight** reloads the cockpit and restarts the lessons for the new aircraft and route. Your choice is
saved in the browser.

- **Route** (optional): a flight plan string such as `SUMMR2.MCKEY Q480 IGN DCT ORW CREAM.POLI1C`: a SID
  (with its transition after a dot or as the next word) first, then airways with their exit fixes and fixes
  (a fix alone, or after `DCT`, is a direct leg), then a STAR (`TRANS.STAR`). Leave it empty and the
  trainer picks a route; an entry it can't fly is reported and the automatic route is used.

Routes are **real** (see [Navigation data](#navigation-data)): the trainer picks the departure runway and a
SID with its transition, finds airways to the STAR, and picks the STAR, its transition and an ILS approach
([`src/sim/route.ts`](src/sim/route.ts), airways by [`src/sim/routefind.ts`](src/sim/routefind.ts)).
The procedures are templates (`{origin}`, `{sid}`, `{crzAlt}`, `{vr}`…, filled by
[`src/data/vars.ts`](src/data/vars.ts)), and the FMS lessons repeat their route steps for each airway or
fix of the route, so every lesson works on any route.

### Navigation data

The FMS units use the **MSFS 2020 navigation data**, converted once into `public/navdata/` by
`npm run setup-navdata` (it reads the BGL files of the sim's `fs-base-nav` and `fs-base-genericairports`
packages; `-- --source <folder>` points it at another install):

- `fixes.bin`: every waypoint, VOR, NDB and airport in the world (about 145,000), looked up by name with
  a binary search. Typing `PRETY` finds it; when several fixes share a name the **SELECT DESIRED WPT** page
  lists them, nearest first.
- `airways.bin`: every airway (about 31,000 pieces), for airway entries (`Q480 IGN`) and the route finder.
- `airports.json`: the menu airports' real runways and ILS, and their SIDs, STARs and approaches with
  transitions. Simplified: fix legs are kept, a climb to an altitude becomes a point such as `(640)`, a leg
  that ends in radar vectors is followed by a discontinuity; holds and arcs are left out.

Without the files (or for an airport without an ILS approach) the trainer falls back to a **generated**
example (fictional SID, direct legs, approach fixes and ILS). The data is frozen at the sim's AIRAC
cycle: never use it for real navigation.

## Using the trainer

The trainer flies the chosen trip (by default **KJFK → KBOS**) from cold & dark to shutdown, in 12
procedures grouped by phase (picker at the top of the panel). For the CJ4 they are:

| # | Procedure | Starts |
|---|---|---|
| 1 | Cold & dark → power up | at the gate, everything off |
| 2 | FMS setup (POS INIT, origin/dest, departure runway, SID and en-route legs, PERF INIT, TAKEOFF V-speeds) | at the gate |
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

For the A320neo, the same 12 phases follow the Airbus flow:

| # | Procedure | Highlights |
|---|---|---|
| 1 | Cold & dark → power up | BAT 1/2, EXT PWR, ADIRS to NAV, APU MASTER / START / BLEED, seat belts |
| 2 | MCDU setup (FMGC) | INIT (FROM/TO, flight number, CRZ FL), F-PLN lateral revisions (runway, SID, airway), INIT B fuel, PERF TAKE OFF (V1 / VR / V2, FLEX) |
| 3 | Engine start | ENG MODE IGN/START, ENG 2 then ENG 1 MASTER, APU off |
| 4 | Before taxi & taxi | flight directors, flaps 1, ground spoilers ARM, auto brake MAX, T.O CONFIG, park brake off |
| 5 | Before takeoff | FCU altitude, NAV armed, strobes, landing lights |
| 6 | Takeoff | FLX detent, FMA check, rotate, gear up, thrust reduction |
| 7 | Climb | CL detent, AP 1, flaps 0, FCU altitude, managed climb |
| 8 | Cruise & arrival setup | ARRIVAL (ILS, VIA), PERF APPR (QNH, minimums, VAPP) |
| 9 | Managed descent | FCU altitude, push the ALT knob, top of descent |
| 10 | ILS approach | LS, APPR, LOC / G/S capture, flaps 1–FULL, gear, auto brake |
| 11 | Landing | minimums, AP off, "RETARD", reverse, 70 kt |
| 12 | After landing & shutdown | spoilers / flaps up, APU, engines off, park brake, ADIRS off, APU and batteries off (cold & dark) |

The A380 follows the same Airbus flow, with its differences:

| # | Procedure | Differences from the A320 |
|---|---|---|
| 1 | Cold & dark → power up | four batteries (BAT 1, BAT ESS, BAT 2, APU BAT), EXT PWR 1 |
| 2 | FMS setup (MFD) | the same pages on the captain's MFD, typed on the KCCU keyboard; the fields at the screen edges are clicked |
| 3 | Engine start | ENG START selector on the overhead, ENG 4, 3, 2, then 1 MASTER |
| 4 | Before taxi & taxi | RTO pushbutton armed instead of auto brake MAX |
| 10 | ILS approach | AUTO BRK selector to LO |
| 11 | Landing | reversers on the inner engines only |
| 12 | After landing & shutdown | four ENG MASTER switches, then APU and all four batteries off (cold & dark) |

The A310 is an Airbus of the first generation: control columns instead of sidesticks, no fly-by-wire, an FCU
with PROFILE, LVL/CH, HDG SEL and NAV pushbuttons, a thrust rating panel (TRP), CRT EFIS (EADI / EHSI) and
ECAM, and electromechanical engine gauges. It follows the Airbus flow with these differences:

| # | Procedure | Differences from the A320 |
|---|---|---|
| 1 | Cold & dark → power up | three batteries, IRS (not ADIRS) to NAV |
| 2 | MCDU setup | INIT page 2 for the weights, TAKE OFF page without FLAPS/THS (the slats / flaps lever sets them) |
| 3 | Engine start | manual start: start selector to START, ENG START pushbutton (start valve), fuel lever ON above 15 % N2 |
| 4 | Before taxi & taxi | slats / flaps 15/15 |
| 5 | Before takeoff | TRP: FLX TO and the TEMP knob; NAV pushbutton armed for after takeoff |
| 6–7 | Takeoff, climb | control column; AP 1 CMD, PROFILE pushbutton for the climb |
| 9 | Descent | PROFILE pushbutton |
| 10 | ILS approach | LAND pushbutton; slats / flaps 15/0, 15/15, 15/20, 30/40 |
| 12 | After landing & shutdown | fuel levers off, three batteries off |

The King Air 350i has its own flow (two PT6A-60A turboprops, the Garmin G3X Touch flight plan pane on the MFD,
no autothrottle and no speedbrakes):

| # | Procedure | Highlights |
|---|---|---|
| 1 | Cold & dark → power up | BATTERY, standby and pilot's PFD, AVIONICS MASTER, NAV lights |
| 2 | Flight plan setup (G3X Touch) | FPL: origin / destination, DEPARTURE (runway, SID), airway, cruise altitude; V-SPD / W&B: passengers, cargo, takeoff bugs. Entries go into the active plan at once (no EXEC) |
| 3 | Engine start | BEACON (the AVIONICS stay on: the MFD shows the engine strip), power levers IDLE, propeller levers full forward, condition levers CUT OFF; right engine first: IGNITION & ENGINE START ON, condition lever LOW IDLE at 12 % Ng, watch ITT, starter OFF, GEN ON; then the left engine |
| 4 | Before taxi & taxi | pitot heat, flaps APPROACH, trim, FD, taxi light |
| 5 | Before takeoff | ALT / HDG, AUTOFEATHER and AUTO IGNITION ARM, V-speed bugs, lights |
| 6 | Takeoff | power levers TO, VR, gear, YD, flaps UP, CLB power, propellers 1,600 RPM |
| 7 | Climb | HDG, FLC at 160 / 170 kt, AP, NAV |
| 8 | Cruise & arrival setup | CRZ power, 1,500 RPM, PROC → approach and transition, landing bugs |
| 9 | VNAV descent | ALT, VNAV, power levers back (you hold the speed) |
| 10 | ILS approach | RADIOS (NAV1), CDI to LOC1 on the PFD, APPR, flaps APPROACH, gear, propellers full forward, flaps DOWN |
| 11 | Landing | AP DISC, IDLE, touchdown, BETA / reverse, IDLE below 40 kt |
| 12 | After landing & shutdown | AUTOFEATHER / AUTO IGNITION off, propellers FEATHER, condition levers CUT OFF, generators, BATTERY off |

The TBM 930 has its own twelve lessons, in the same order (cold & dark through shutdown), written for a single
PT6A-66D and the G3000:

| # | Procedure | TBM 930 |
|---|---|---|
| 1 | Cold & dark → power up | crash lever up, SOURCE to BATT, NAV lights |
| 2 | Flight plan setup (GTC) | on the touch controller: origin, destination, runway and departure, airway and exit, cruise altitude, weight and fuel, takeoff speed bugs |
| 3 | Engine start | FUEL SEL AUTO, AUX BP ON, STARTER, power lever to LO IDLE at 13 % Ng, HI IDLE, GENERATOR MAIN |
| 4 | Before taxi & taxi | pitot heat, flaps TO, AP / TRIMS, FD, power lever to FLT IDLE |
| 5–9 | Before takeoff … VNAV descent | the CJ4 flow with the GMC 710 autopilot panel: FLC speed on the UP / DN wheel, power by hand (no autothrottle), approach, landing bugs and minimums on the GTC |
| 10 | ILS approach | starts in NAV on the approach fixes (a few NM before the first one with an altitude constraint, VNAV on): NAV1 tuned on the GTC, NAV SRC softkey to LOC1 (NAV keeps flying the fixes, LOC armed), APR, flaps TO / LDG |
| 11–12 | Landing, shutdown | power lever to FLT IDLE, then CUT OFF; AUX BP, GENERATOR, SOURCE off and the crash lever down |

Picking a procedure (or a step in the list) **fast-forwards** the aircraft: every earlier step is applied
in order from cold & dark, then the procedure's start position is set. So the FMS route, V-speeds,
engines and lights are already as you left them.

- **Learn mode**: the camera glides to each control, which gets a pulsing cyan outline. A callout
  shows the instruction, how to operate it and, for knobs, the live value ("ALT SEL 3000 → 5000").
  The callout is placed beside the target (for CDU steps, beside the whole CDU), so it never covers the
  key or button you have to press. CDU steps frame the whole CDU from above the pedestal.
- **CDU steps outline the next key** (K, then S, E, A for KSEA), on the 3D CDU and on the pop-out. Click it, or
  click the CDU's screen and type on your keyboard: both do the same, and the outline moves on.
- **Yokes get out of the way**: when the camera glides to a control and a yoke would fill the view (the CJ4
  parking brake), that yoke is hidden until the camera leaves.
- **The takeoff run** (accelerate to VR, positive climb) is seen from the seat, with the runway ahead and the
  speed on the PFD below it.
- **Check steps** that watch a display ("N2 rises", "V-speeds on the PFD", "FMA shows TO / TO") glide to that
  display in Learn mode, with a "Watch: …" callout beside it.
- **Button lamps follow the aircraft**: the lit legends on the exterior-light, RUN/STOP, START, IGN and
  pitot-heat buttons (the model's `*_SEQ1` / `*_SEQ2` decals) light up when that system is on and the battery
  is on (RUN on the RUN/STOP button; START while the engine is starting). On the A320 the overhead Korry
  buttons do the same (BAT OFF, EXT PWR AVAIL / ON, GEN FAULT, APU MASTER / AVAIL, APU BLEED, PACK OFF,
  ADIRS ON BAT), as do the FCU AP1 / A/THR / LOC / APPR bars, AUTO BRK, the gear lights and the ECAM page keys.
- **Practice mode**: you only get the instruction; press **Hint**, or make 2 wrong clicks, to reveal the target.
  The camera never moves by itself: look around and walk as you like. **Show me** (after a hint) glides to the
  target, **⌂ Seat** goes back to the pilot's eye point. Jumping to another step or lesson (the step list, **Skip**, the
  next lesson) leaves the cockpit and the aircraft exactly as you left them.
- **Menu → Lessons** sets, separately for Learn and Practice, whether a jump **sets up the cockpit for you** (switches,
  levers, engines, autopilot, FMS as that step expects) and whether it **moves the aircraft** to where that step starts.
  By default Learn does both and Practice neither. **Restart** always puts everything back to the start of the lesson.
- **After takeoff** the climb lesson carries on from where you are, with the stick, rudder and thrust where you hold them.
- **Steps are checked against the simulated aircraft**, not just against clicks: "Flaps 15" completes when the
  flaps are at 15, "HDG mode" when the FMA shows HDG, a CDU step when the FMS holds the entry. Steps that
  wait for the aircraft (engine spool-up, altitude capture, glideslope) complete on their own. If the state
  is already right when a step starts, it shows **"✓ Already set"** and checks itself off after a few seconds (in
  both modes). Click the control to confirm it sooner (that does not operate it), or press **Stay here** to keep
  the step open. The list marks such steps "already set". A step you pick from the list yourself waits for you.
  **Skip** does the step for you.
- **Clicks don't have to be exact**: a click just beside the outlined control counts, as does one through glass, a
  panel decal, or a yoke or sidestick in front of it.
- **All controls work** (the tick box above the progress bar): operate anything at any time, whatever the step asks for. For
  example, let the A320 land itself after the ILS lesson and pull the throttles to idle; the steps you have done already check
  themselves off. The flight controls below always work.
- **After the last procedure** the aircraft stays as you left it. Nothing restarts.
- A **wrong click** names the control you clicked and says where the right one is. It does not operate it.
- **Why?** on the step card or the callout explains why you do the step and how to work the control. The **i** beside each step
  in the list does the same for that step.
  The **«** button collapses the panel.
- **⏱** speeds up the simulation (2×–256×) for climbs and descents. Choose **---** to type any speed up to 1000×. On the keyboard,
  **.** goes one step faster (1× → 2× → 4× → … → 256×) and **,** one step slower.
- **The map** is set with the knobs in the cockpit, at any time, in any step: on the CJ4 the RANGE knob on the display control
  panel (scroll, or click further / right-click closer; click its centre for automatic range), FRMT for ARC / ROSE / PLAN, and on
  the pedestal ZOOM, NAV DATA and DATA BASE; on the TBM 930 the lower knob of either touch controller (scroll, or click further /
  right-click closer; its centre: automatic range) and the RNG − / RNG + and ORIENT softkeys under the MFD; on the Airbus the
  EFIS ND mode and range selectors. On a touch screen, tap the knob for its pad.

### Flying and taxiing

Press **Fly** for the flight-control pad. It comes up by itself when a step has to be taxied or flown.

| Key | Effect |
|---|---|
| S / W | pull / push the stick 10° (Shift: 2°) |
| A / D | bank left / right 10° (Shift: 2°) |
| Q / E | rudder left / right 10°; on the ground, nose-wheel steering |
| X | centre everything: straight and level |
| R / F | thrust up / down in small steps (Shift: next detent) |
| B | wheel brakes, while held |
| , / . | simulation speed one step slower / faster (1×, 2×, 4× … 256×) |
| Number pad 8 / 2, 4 / 6, 0 / Enter, 5, + / − | the same |

The stick stays where you put it. Pulling 10, 20 or 30° climbs at about 3, 7 or 12°; the bank follows the roll angle. Moving the
stick disconnects the autopilot. You can also click the yoke or sidestick itself: left-click pulls 10°, right-click pushes.
The mouse wheel does not move it. (The TBM 930's control wheel only hides / shows on a click, as in the simulator.)
Letters go to the CDU only while it is focused: click its screen or one of its keys (or the pop-out); Esc or a click on
any other control gives the keyboard back to the flight controls, whatever the lesson step.

**Both throttles move together**, so one lever is enough; hold Alt to move only one. Shift + wheel moves them in small steps.

**Taxi**: add a little thrust until the aircraft rolls, go back to IDLE, and steer along the green line. The pad has a map.
Keep to about 20 kt on straights and 10 kt in turns; grass slows you down. **Skip** does the taxi for you. In a lesson the
trainer follows the flight director after takeoff and flares for you, unless you move the stick; **Fly it for me** hands it back.

**Thrust sets the speed.** In the CJ4 there is no autothrottle: FLC holds the selected speed with the pitch, so the thrust
decides how fast it climbs or descends, and in level flight the speed follows the throttles. The A320 has autothrust: with the
levers in CL it holds the FCU (or managed) speed. Below CL the levers limit it, and at IDLE they switch it off. In a CJ4 *lesson*
the trainer also keeps you under the usual limits (250 kt below 10,000 ft, flap speeds, VAPP); free flight does not.

**NAV** joins the route from wherever you are (at up to 45°), flies from waypoint to waypoint and starts each turn early enough
to roll out on the next leg. **Direct to**: CJ4 `DIR`, the waypoint's line key, `EXEC`, then NAV; A320 `DIR`, the waypoint's line
key, `INSERT` (NAV engages by itself).

### Free flight

**Free flight** (beside Learn and Practice) has no steps. Choose a start (cold & dark, ready to taxi, on the runway, in the air,
top of descent, final approach), or switch to it during a lesson to carry on from there. Every control works, the aircraft goes where
you steer it, and you get a word about your landing. The sim has no stall or terrain collision.

### Mouse

| Action | Effect |
|---|---|
| Left-click | press / toggle a control; levers move **forward / down one notch** |
| Right-click (no drag) | levers move **back / up one notch** (flaps up, throttle back) |
| Right-drag | look around (seat view: drag right = look right, drag up = look up) or orbit (after a glide) |
| Wheel | zoom; **over a knob or lever** it turns the knob (Shift or fast spinning = big steps) |
| Middle-drag | pan: in the seat view the eye moves sideways / up and down with the drag; in orbit view the camera trucks |

The browser menu is disabled over the 3D view. **⌂ Seat** returns to the pilot's eye point.

### Phones and tablets

A touch device gets its own layout: the cockpit fills the screen, the current step sits in a small card at
the bottom (tap its title to fold it), and the lesson list and settings slide in from **☰**. It works in
portrait and landscape. Add `?ui=mobile` or `?ui=desktop` to the address to force a layout.

| Touch | Effect |
|---|---|
| Drag | look around, or orbit after a glide / outside (the scene follows your finger) |
| Two-finger tap | quick zoom: 4× on that spot, to read the legends and tap the right button; another two-finger tap goes back to the view from before |
| **Zoom** (🔍) | the same: tap **Zoom**, then the spot; **1×** zooms back out |
| Pinch | zoom; in a close-up, a two-finger drag also pans |
| Tap a button or switch | press it (a tap just beside the step's target counts too) |
| Tap a knob, lever or selector | opens its **control pad**: − / + (hold to repeat), −− / ++ for big steps, a dial to spin, push / pull; both throttles together or one by one |
| Drag up / down on the selected knob or lever | turns it directly |
| **Seat** / **Outside** | back to the pilot's seat / outside view |
| **Move** | joystick to walk, ▲ ▼ to move up / down, **Fast** to move three times as fast |
| **CDU** / **MCDU** | keypad sheet; in Learn mode the next key is outlined |
| Eye button | hides every panel |

To fit a phone's memory, phones get the Medium graphics tier (1k textures, compressed on the GPU: ASTC or ETC2)
and the exterior model loads at the first trip outside. The CJ4 is much lighter than the A320.

### Keyboard: walking

The defaults; **☰ → Controls** changes every key (two per action, kept in this browser), the flying keys too.

| Key | Effect |
|---|---|
| ↑ / ↓ | walk forward / back (level with the floor, in the direction you are looking) |
| ← / → | sidestep left / right |
| Right Alt + ↑ / ↓ (or Page Up / Page Down) | move the camera up / down (also the A380's two cabin decks) |
| hold Shift | move three times as fast |
| Ctrl+Space | back to the pilot's seat (same as **⌂ Seat**) |

On a computer, **Move** (at the bottom of the lesson panel; it takes the place of the A380's MFD pop-out) shows the
same on-screen walking controls as on a phone: drag the stick, hold ▲ / ▼, toggle **Fast**.

You can walk around the cockpit; the camera stays inside it. With the **Passenger cabin** option on and the
cockpit door open, you can walk through the door and down the cabin aisles (on the A380, up / down takes you
between the main and upper decks). In the **✈ Outside** view the arrow keys walk around the aircraft freely. (The arrow keys don't act
while a form field, such as the procedure picker, has focus.)

### Outside view

When `setup-assets` has converted the exterior model, **✈ Outside** flies the camera out to a three-quarter
view of the whole aircraft: the selected livery, gear, flaps and speedbrakes, and the engine fans follow the
simulator, and the nav (red / green / white), beacon, strobe, landing and taxi lights glow when they are on.
Right-drag orbits and the wheel dollies. Step callouts and target outlines are hidden from outside; **⌂ Seat** or Ctrl+Space gets you back in.
The exterior is also visible from the cockpit (wings, engines, nose), in the simulator.

**Yokes** (CJ4) start at the neutral, level pose from the model's own animations (the middle of
`HANDLING_YOKE_Lever_StickLR` / `StickForeAft`, which is where `CJ4_Cockpit.xml` puts zero input). Click a
yoke column or its base to hide / show it, in the simulator (`HANDLING_Yoke_Hider_1/2`, clickable
`…_Hider_1_Add_2` base). **Hide yokes** in the panel does both. Hiding is never a wrong click, and it stays
as you set it across steps and procedures. Only on steps that use the yoke (trim, rotate) is the pilot's
yoke shown, and it disappears again afterwards.

### CDU / MCDU

The pilot's CDU (CJ4) or MCDU (A320) is a working, simplified FMS: pages, line-select keys, a scratchpad, MOD/EXEC.
Enter data by clicking the 3D keys, using **CDU ⧉** (pop-out copy, like the simulator), or by typing. During a CDU
step the keyboard always types on the CDU; at other times click the CDU screen first:

| Keyboard | CDU |
|---|---|
| letters, digits, `/` `.` `-` space | scratchpad |
| Backspace / Delete | CLR (on an empty scratchpad: `DELETE`) |
| F1–F6 / Shift+F1–F6 | LSK 1L–6L / 1R–6R |
| Enter | EXEC |
| PgUp / PgDn | PREV / NEXT |
| Esc | leave the CDU |

On the A320 MCDU, F1–F6 / Shift+F1–F6 are the LSKs too. There is no EXEC key (a temporary flight plan is
inserted with its LSK). PgUp / PgDn are the ← / → slew keys and Shift+PgUp / PgDn are ↑ / ↓ (scroll).

CJ4 pages: INDEX, STATUS, POS INIT, FPLN (origin, destination, origin runway, VIA/TO rows), LEGS (altitude
constraints, e.g. `11000A`, `FL240`), DEP/ARR (runways, SIDs, approaches, transitions), PERF menu /
PERF INIT / TAKEOFF REF / APPROACH REF (with SEND), PROG, TUN (NAV1 / COM1) and DIR.

A320 MCDU pages: INIT A / INIT B, F-PLN (lateral revision → DEPARTURE / ARRIVAL / AIRWAYS), temporary
flight plan with INSERT / ERASE, PERF (TAKE OFF, CLB, CRZ, DES, APPR), FUEL PRED, PROG, RAD NAV, DIR TO,
DATA and MENU.

**Navigation data comes from MSFS 2020** (see [Navigation data](#navigation-data)), simplified and frozen at
the sim's AIRAC cycle. V-speeds come from a made-up formula. Not for real navigation.

### Cabin signs, lighting and PA

These controls work at any time (not only in a lesson step) and don't count as wrong clicks:

- **Signs**: seat belts, no smoking (OFF / AUTO / ON; AUTO is on below 10,000 ft) and the emergency exit lights
  (OFF / ARM / ON; ARM lights them only when the power fails). With the passenger cabin shown, the signs over the
  seats and the exit signs light up (A320neo), and the cabin chimes when the seat belt or no smoking sign changes.
- **Cockpit lighting**: the integral (panel backlighting) and flood light knobs, the dome light (OFF / DIM / BRT) and
  the annunciator light switch (TEST lights every lamp, DIM dims them). Each needs electrical power.
- **Display brightness**: the PFD / ND / ECAM (A320), PFD / MFD (CJ4) and display (King Air) brightness knobs dim
  their screens.
- **Cabin lights** (CJ4, King Air, TBM 930 cabin switches): the cabin's light strips and glowing panels follow them
  (Airbus cabins stay at BRT: their cabin lights are on the cabin crew's panel).
- **Cockpit door** (A320neo, A380, A310): opens and closes it. **PA** (crew briefing): see [Sound](#sound).

Which aircraft has which: A320neo all of them; A380 signs, panel / glareshield / pedestal lighting, door and PA;
A310 signs, dome light, door and PA; CJ4 the passenger safety push, lighting, cabin and display knobs; King Air
emergency lights, cabin, panel / cockpit lighting and display knobs; TBM 930 cabin and panel lighting.

### Displays and simulation

The screens are drawn on canvases mapped onto the real screen meshes. CJ4:

- **PFD**: flight-mode annunciator (lateral / AP-YD / vertical, active green, armed white, V-prefix with
  VNAV), attitude with FD cue, speed tape with V-speed bugs and speed target, altitude tape with the
  selected altitude, VSI, HSI with heading bug, FMS (magenta) or LOC1 (green) course and deviation,
  glideslope, radio altitude.
- **MFD 1**: engine indications (N1, N2, ITT, fuel, throttle detent), flaps / gear / trim, and the map with the
  route: ARC, ROSE or PLAN (FRMT on the display control panel), 5 to 300 NM (RANGE knob: scroll, or click / right-click; ZOOM on the pedestal; push the
  centre of RANGE for automatic), airports and altitudes on or off (NAV DATA, DATA BASE). No weather or terrain. **MFD 2**: a systems / flight-plan summary page (trainer-specific).
- Power: BATTERY powers the standby and the pilot's PFD / MFD; AVIONICS powers the right side and the CDUs
  (simplified).

King Air 350i (Garmin G3X Touch, 1280 × 800 screens; the trainer draws its own simplified pages):

- **PFD** (both): mode line, attitude with FD cue, speed tape with VR / V2 / VREF / VAPP bugs, altitude tape and
  VSI, HSI with GPS (magenta) or LOC1 (green) course, glideslope; the **CDI** button at the bottom is touchable.
- **MFD**: engine strip (torque, propeller RPM, ITT, Ng, fuel flow and quantity), the moving map (range + / −
  buttons and the orientation button are touch fields), and the flight plan pane worked by touch (FPL, PROC,
  D→, V-SPD / W&B, RADIOS; each row is a touch field, left and right half). **Standby**: attitude, speed, altitude.
- Power: BATTERY powers the standby and the pilot's PFD; AVIONICS MASTER the MFD and the copilot's PFD.
- Engines ([`src/systems/turboprop.ts`](src/systems/turboprop.ts), shared by future turboprops): condition levers
  (CUT OFF / LOW IDLE / HIGH IDLE), propeller levers (FEATHER, 1,500–1,700 RPM), IGNITION & ENGINE START switches,
  auto-ignition, generators, autofeather; Ng, ITT, propeller RPM and torque; power levers REV (ground only) /
  IDLE / CRZ / CLB / TO.

A320neo (the screen meshes are cut-outs of shared texture atlases; the trainer remaps each one to its own canvas):

- **PFD**: FMA (A/THR, vertical, lateral, AP / FD / A/THR status), attitude with FD bars, speed tape with the
  speed target, VLS strip and V1 / V2, altitude tape with the FCU altitude, VSI, heading tape, ILS LOC / G/S
  scales, radio altitude.
- **ND**: ROSE LS / VOR / NAV, ARC and PLAN with range, the route, the ILS course and frequency.
- **E/WD**: N1, EGT, N2, FF, thrust limit (TOGA / FLX / MCT / CLB), flaps / slats, T.O and LDG memos.
- **SD**: ENG, BLEED, ELEC, FUEL, APU, DOOR and WHEEL pages (picked automatically by flight phase, or with
  the ECAM control panel keys); the other keys show a cruise summary.
- **ISIS**, both **MCDUs**, the **FCU** windows (SPD / HDG / ALT / V/S with managed dots) and baro windows.
- Power: the batteries, EXT PWR, the APU generator or the engine generators power the screens (simplified);
  the ADIRS must be aligned (about 45 s here, several minutes in the aircraft) for attitude and the map.

A380 (FlyByWire): the same Airbus displays, laid out for its taller screens (the square picture at the top), with
four engines on the E/WD and the SD ENG / ELEC / BLEED pages. The captain's **MFD** shows the FMS pages with a header
of MFD tabs; the real MFD is a cursor screen driven by the KCCU trackball, so here its six field rows on each side are
click areas over the screen. Typing goes through the **KCCU** keys on the pedestal (or the pop-out and the keyboard).

A310 (iniBuilds): **EADI** (attitude, flight director, speed scale, mode annunciations ATS / pitch / roll / AP-FD
status), **EHSI** (the Airbus ND drawing), two **ECAM** CRTs (left: warnings and the T.O / LDG memos; right: the
system pages), both **MCDUs**, the **FCU** windows (SPD, HDG, ALT, V/S, and the EFIS panel windows), the
**engine gauge** counters, the **TRP** display (thrust limit mode, FLX temperature, N1 limit), the fuel quantity
and the IRS display. The A310 model shares the Airbus family systems through settings (its FADEC engine module
runs a manual start with START pushbuttons); the TRP and the FCU / control-column actions are its own
([`a310/`](src/aircraft/a310)).

TBM 930 (G3000): the pilot's **PFD** (attitude, speed and altitude tapes with the speed bugs, HSI, autopilot modes),
the **MFD** with the engine strip (torque, ITT, Ng, Np, fuel flow, oil, fuel, CAS messages) beside the moving map, the
two standby instruments, and the **GTC** touch controller: the touch buttons and a keypad drawn on its screen, with
invisible click areas over them. As on the real unit an entry is typed on the keypad and then a button is touched
(or the button first, then ENTER), and flight plan changes are active at once (no EXEC).

[`src/sim/sim.ts`](src/sim/sim.ts), with each aircraft's model ([`cj4/sim.ts`](src/aircraft/cj4/sim.ts), and
[`airbus/sim.ts`](src/aircraft/airbus/sim.ts) with the [A320](src/aircraft/a320/sim.ts) and [A380](src/aircraft/a380/sim.ts)
settings), is a small state model. CJ4: electrics, lights, engines (start sequence,
spool, ITT), throttle detents (IDLE / CRU / CLB / TO), flaps, gear, brakes, autopilot modes (ROL, HDG, NAV,
LOC, TO / PIT, FLC, VS, ALT, ALTS, VPATH, GS; AP, YD, FD, VNAV, APPR, ½ bank, NAV source) and a very simple
flight model that always follows the flight director. Levers in the cockpit model follow it (flaps at 15 =
the middle of the flap animation, gear, throttles, switches, knobs).

A320: batteries, external power, APU start (N to 95 %, AVAIL), APU bleed, ADIRS alignment, engine start by ENG
MODE + MASTER (N2, EGT, FF), thrust levers with the IDLE / CL / FLX-MCT / TOGA detents and reverse, flaps 0–FULL,
ground spoilers, auto brake, autothrust (SPEED / THR CLB / THR IDLE, "LVR CLB" reminder), managed and selected
modes (SRS, CLB / OP CLB, DES / OP DES, ALT, ALT*, ALT CRZ, V/S, RWY, NAV, HDG, LOC, G/S, plus the "RETARD"
reminder) and the FCU push / pull logic. The sidestick, thrust levers, flaps, speed brake, gear and park brake levers, engine
masters, ADIRS knobs, light switches, FCU knobs and ND knobs follow the state. In the exterior, gear, flaps,
slats, spoilers, reversers and the engine fans move, and the lights glow.

A380: the A320 model with four engines (the thrust levers move in pairs: 1 + 2 and 3 + 4), four batteries, the
AUTO BRK selector (DISARM / BTV / LO / 2 / 3 / HI) with RTO, and its own weights, V-speeds, climb and fuel burn.

TBM 930 ([`tbm930/sim.ts`](src/aircraft/tbm930/sim.ts)): crash lever, SOURCE (OFF / BATT / GPU) and GENERATOR selectors;
a PT6A with the three-position STARTER (ON / OFF / ABORT), IGNITION and AUX BP (bottom to top OFF / ON / AUTO, as on the
model's panel), fuel selector and the single power lever (CUT OFF / LO IDLE / HI IDLE in the
start gate with the propeller feathered, then FLT IDLE / CRZ / MAX), where an engine's `n1` is its torque and `n2` its Ng;
flaps UP / TO / LDG, gear, the GMC 710 autopilot (with LVL) and EXAMPLE speed bugs from the weight. In the exterior
the propeller turns at Np.

**Climb performance**: the A320 climbs at about 2,100 ft/min at 10,000 ft, 1,400 at FL240 and 750 at FL345, and half of
that while it accelerates. (It used to climb at a constant 2,300 ft/min.) Cruise levels allow for this.

The **world outside** ([`src/scene/Sky.tsx`](src/scene/Sky.tsx), [`src/scene/world/`](src/scene/world)) is generated: no
downloads, and not real terrain. It has hills, mountains with snow, rivers, lakes, farmland, forest and towns, layered clouds with
shadows, and a coast where the real airport has one. The landscape is drier in the American west and wilder in Alaska, and flat
around the airports. The airports follow the taxi layout in [`src/sim/taxi.ts`](src/sim/taxi.ts), with markings, lights, a
working PAPI (two white, two red on the 3° path), stands, buildings and trees. It is drawn by a copy of the cockpit camera
into a texture behind the cockpit, only when the aircraft or the view moves.

## Sound

All sounds but one are **synthesized** in the browser with the Web Audio API ([`src/audio/`](src/audio)); no
sound files are read from the simulator installation. The exception is the captain's welcome and safety briefing
([`public/audio/crew-briefing.wav`](public/audio/crew-briefing.wav), about 90 s), played over the cabin PA when you
press the PA / crew briefing button (A320 audio control panel PA key, A380 overhead PA, A310 PA push), after the
seat-belt chime. It was made for this project with Windows text to speech (no freely licensed recording of a real
briefing could be found) and is filtered to sound like a cabin loudspeaker: quieter and muffled from the cockpit, full
when you are in the cabin. Press again to stop it. Audio starts at the first click or key press (browser autoplay rules) and pauses
while the tab is hidden.

- **Engines**: per-engine roar, turbine whine and fan buzz that follow N1 / N2, panned left / right; the APU.
- **Airflow and ground**: wind noise rising with airspeed (louder with the gear and speed brakes out), tyre
  roll and runway-joint thumps, the touchdown thump (harder for a firmer landing).
- **Cockpit**: avionics fans, igniter ticks, clicks for buttons, switches, knobs, keys and levers, the gear
  and flap motors.
- **Alerts**: master caution chime, autopilot disconnect (the A320 cavalry charge, the CJ4 warble), the
  altitude alert, the seat-belt and no-smoking chimes.
- **Callouts** (speech synthesis): the radio-altitude callouts (A320 2,500 … 10, CJ4 1,000 / 500 / 100 … 10),
  "hundred above", "minimums" and the A320 "retard".
- **Trainer**: soft tones for a correct step, a wrong click and a completed procedure.

The setup menu has an on / off switch, a callouts switch, volume sliders (master, engines, cockpit, alerts,
trainer) and a **Test** button.

## Asset pipeline (`scripts/setup-assets.mjs`)

It reads from the game folder **read-only** and writes only to `assets-local/<aircraft>/`.

1. Copies the cockpit and exterior glTF + `.bin` (written as `cockpit.*` and `exterior.*`):
   `asobo-aircraft-cj4/.../CJ4_Cockpit_LOD00` and `CJ4_LOD00`; for the A320
   `microsoft-aircraft-a320neo[-enhanced]/.../model.Interior/A320NEO_INT_LOD00` (cabin seats behind the
   cockpit are cut off) and `model/A320NEO_EXT_LOD02`. Package overlays are merged: a file in the iniBuilds
   `-enhanced` package wins over the base one. Skinned meshes (ground crew, wires) are dropped. The A320 wing
   skin, which is skinned to the wing-flex bones, is kept as a static mesh.
2. **Un-optimizes the source glTF** (`ASOBO_asset_optimized`). The original isn't standard glTF:
   - primitives share one big index buffer and use `extras.ASOBO_primitive` (`StartIndex`, `PrimitiveCount`,
     `BaseVertexIndex`), so the script re-bases them into per-primitive `uint32` index accessors;
   - triangles are wound clockwise (D3D), so the script flips them for three.js;
   - normals and tangents are int8 and UVs are half-floats, so the script de-quantizes them to float32;
     `COLOR_0` (source masks) is dropped.
   The data still used is repacked into `cockpit.bin` / `exterior.bin` (split into `.1.bin`… past 64 MB),
   **compressed with meshoptimizer** (`EXT_meshopt_compression`): positions and UVs through the exponential
   filter (floats again once decoded, 20 / 16 bits of mantissa, so no node transform changes), normals and
   tangents as 8-bit octahedral directions (`KHR_mesh_quantization`), indices with the triangle codec,
   animation data losslessly. The models shrink to about a third (A320 146 → 41 MB).
3. **Textures**: decodes every DDS (BC1 / BC3 / BC7 via `texture2ddecoder.js`, signed BC5 normal maps
   with a built-in decoder, green flipped DirectX→OpenGL) and encodes it as **KTX2 / Basis Universal**
   (`KHR_texture_basisu`, [`scripts/assets/textures.mjs`](scripts/assets/textures.mjs)) in up to three
   **texture sets**: `tex-1k/`, `tex-2k/`, `tex-4k/` (at most 1024 / 2048 / 4096 px a side, never more than the
   source). ETC1S everywhere: colour maps (base colour, emissive) sRGB at quality 192, normal and
   occlusion / roughness / metal maps linear at quality 255. The browser transcodes them in a worker to the GPU's
   own format (BC7 on desktops, ASTC / ETC2 on phones): 1 byte a pixel in graphics memory instead of 4, mipmaps
   included, no decoding or shrinking on the main thread. The glTF names the 1k files; the app loads the set the
   graphics settings ask for. Missing textures are looked up in the `texture.cfg` fallback folders
   (`fs-base/texture/*`). Any texture that can't be decoded is dropped, and that material falls back to flat
   colour. Textures only an `ASOBO_*` material extension uses are left out.
4. Strips `MSFT_texture_dds` / `ASOBO_*` extensions and keeps the useful hints (`glass`, `invisible`, `decal`)
   in material `extras`. (The real PFD/MFD/FMS are HTML/JS gauges; the trainer draws its own, see above.)
5. Writes `meta.json` (pilot eye from `cameras.cfg`, texture reports, whether the exterior was converted)
   and `node-names.txt` (cockpit nodes).
6. **Cabin** (A320neo, A380): the passenger cabin from the interior model (everything behind the cockpit wall),
   as `cabin.gltf` / `cabin.bin` in the cockpit's coordinate frame, with the textures the cockpit doesn't already
   have in `cabin/tex-*/`, and `cabin-node-names.txt`.
7. **Liveries**: for every livery package found (see the options above), the textures that differ from the
   aircraft's own and that the exterior or cabin uses (matched by file name, with the package's `texture.cfg`
   fallbacks), encoded like the others into a shared pool `liveries/tex-*/` (identical files are stored once), plus
   any extra model a livery brings (e.g. a decal layer, in `liveries/models/`). `liveries.json` lists them: name,
   author, registration and the textures each replaces. BC1 / BC2 (DXT3) / BC3 / BC7 DDS sources are decoded.

A complete local conversion in `assets-local/` is served by Vite for local development.
Otherwise the app uses the same R2 catalog as GitHub Pages. The bucket allows localhost ports
5173 and 4173. Other origins need a matching CORS rule or local models.

**What is committed.** Only the aircraft catalog is versioned for model delivery.
Local conversions are ignored by Git. Cabins and liveries load on demand. The 4k textures
are local only. Keep a complete local conversion for publishing asset updates.

## Graphics settings

**Flight setup → Settings → Graphics** ([`src/graphics.ts`](src/graphics.ts)): one store with four presets and individual
overrides, applied at once (a texture set change reloads the 3D view). With **Auto** the tier comes from the
graphics card: High for desktop GPUs, Medium for phones and integrated graphics, Low for software renderers, GPUs
without a compressed texture format and phones with little memory (Ultra is never picked automatically).
`?graphics=low|medium|high|ultra` in the address forces a tier for one visit.

| Setting | Low | Medium | High | Ultra |
|---|---|---|---|---|
| Resolution (of the device pixel ratio) / highest pixel ratio | 75 % / 1 | 100 % / 1.75 | 100 % / 2 | 100 % / 3 |
| Anti-aliasing (MSAA) | off | 2× | 4× | 8× |
| Textures | 1k | 1k | 2k | 4k |
| Display screens (canvas resolution) | 75 % | 100 % | 100 % | 150 % |
| Reflections (environment map) | 64 px | 128 px | 128 px | 256 px |
| Clouds (layers) / airports drawn up to | 5 / 30 km | 10 / 70 km | 10 / 70 km | 14 / 120 km |

If a texture set is not installed (4k on the hosted site), the nearest smaller one is used. While the frame rate
stays low, the resolution is lowered within the tier, a step at a time, and a step that does not raise the frame
rate is undone; it climbs back while the frame rate is high. Sun shadows, bloom and ambient occlusion are in the
settings but not implemented yet (plan phase 7).

## Rendering performance

- Everything that never moves is drawn as merged meshes, one per material and area
  ([`src/scene/staticBatch.ts`](src/scene/staticBatch.ts)). The original meshes stay in the scene on a layer the
  camera doesn't draw, for clicks, outlines and framing. A node that is hidden or changed at run time must be
  animated or listed in `dynamicNodes` in the aircraft's `src/aircraft/<id>/cockpit.ts`. Branches holding only
  those click-only meshes are hidden from the renderer (`userData.pickOnly`); something drawn that is added
  inside the model later needs `drawnAgain()`.
- When a lever or knob moves, only the nodes its clip moves get new matrices. While the sim state is unchanged
  and nothing is gliding, the cockpit does no per-frame work.
- Shaders are compiled and textures uploaded in the background once a model has loaded
  ([`src/scene/warmUp.ts`](src/scene/warmUp.ts)), so the first look at a panel doesn't hitch.
- Mouse picking uses bounding volume trees ([`src/scene/fastPick.ts`](src/scene/fastPick.ts)), built while idle.
- Displays redraw at their own rates (PFD 12 Hz … battery 2 Hz), only while seen and only when the sim changed,
  at most two a frame; a canvas whose drawing calls are unchanged is not uploaded again
  ([`src/displays/displays.ts`](src/displays/displays.ts)).
- The render resolution steps down if the frame rate stays low, and back up if that didn't help.
- `npm run perf` measures all of it (see "Other scripts" under [Rebuilding the aircraft files](#rebuilding-the-aircraft-files-optional)).

## Adding a control mapping

Control ids map to glTF node names in `src/data/<aircraft>/controls.json`
([CJ4](src/data/cj4/controls.json), [A320](src/data/a320/controls.json)):

```jsonc
"ap.appr": {
  "label": "APPR button",
  "panel": "Autopilot panel (glareshield)",
  "location": "on the glareshield autopilot panel, right of HDG",   // used in wrong-click feedback
  "nodes": ["AUTOPILOT_Push_Approach"],                             // a click on any of these (or their children) counts
  "instructions": "Click to push.",                                          // shown in the callout
  "kind": "map"                                                     // optional: a map knob (range / format), usable in any step
}
```

The Airbus types split each control in two (see [`src/data/overlay.ts`](src/data/overlay.ts)): what it
means (`label`, `panel`, `instructions`, `kind`) is in the family's
[`src/data/families/airbus/controls.json`](src/data/families/airbus/controls.json); the aircraft's file has
`"extends": "airbus"` and lists every control the plane has with its model mapping (`nodes`, `location`),
plus any field its cockpit words differently (`null` removes a family field).

Find node names with the **Control inspector**, in `assets-local/<aircraft>/node-names.txt`, or in the
game's model XML (e.g. `model/CJ4_Cockpit.xml`: `NODE_ID` / `ANIM_NAME` parameters and
`<Component Node="…">`). Lamps, screens, hidden nodes and lever animations are set per
aircraft in `src/aircraft/<id>/cockpit.ts` (e.g. [A320](src/aircraft/a320/cockpit.ts)). Then run
`npm run check-controls`.

## Adding a procedure step

Procedures are JSON files in `src/data/<aircraft>/procedures/`
([CJ4](src/data/cj4/procedures), [A320](src/data/a320/procedures)). Every file there is loaded
automatically, sorted by `order`, and validated with zod ([`src/data/schema.ts`](src/data/schema.ts)).
Errors show in the app. Strings may use route variables such as `{origin}`, `{dest}`, `{depRwy}`, `{sid}`,
`{airway}`, `{iaf}`, `{crzAlt}`, `{vr}` (see [`src/data/vars.ts`](src/data/vars.ts)); a string that is only
`"{name}"` with a numeric value becomes a number. Run `npm test` after editing.

The Airbus procedures are overlays: the lessons are in
[`src/data/families/airbus/procedures/`](src/data/families/airbus/procedures), and each A320 / A380 file
names its base and lists only what differs (see [`src/data/overlay.ts`](src/data/overlay.ts)):

```jsonc
{
  "extends": "airbus/03-engine-start",
  "summary": "…",                           // any top-level field replaces the base's
  "steps": {                                // changes to the base steps, by id, applied in this order
    "remove": ["norm"],
    "replace": { "beacon": { "title": "…", … } },
    "change": { "mode": { "title": "ENG START IGN/START", "detail": null } },   // single fields; null removes one
    "insert": [{ "after": "mode", "steps": [ … ] }]                            // or "before"
  }
}
```

`npm run check-controls` resolves the overlays first (and reports a change equal to the base);
`node scripts/compare-lesson-data.mjs --ref <commit>` compares the resolved data with an earlier commit.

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
  "expect": { "flaps": 15 }, "why": "…", "detail": "optional, shown under i", "instructions": "optional how-to override" }

// check: verification; with `expect` it completes by itself, without it the user presses "Checked".
// `frame` (optional) glides the camera to what should be watched: display.pfd1 / mfd1 / mfd2 / pfd2 / stby,
// or any control.
{ "id": "gs", "kind": "check", "title": "Glideslope capture", "instruction": "Watch GS turn green.",
  "frame": ["display.pfd1"], "expect": { "fgc.vert": "GS" }, "why": "…" }
// `"view": "outside"` (with `frame`) keeps the camera at the seat, looking ahead with the display at the bottom. `"fly": true` opens the flight-control pad.

// cdu: an entry on the CDU, validated against the FMS state. Words that are not key names are typed.
{ "id": "origin", "kind": "cdu", "title": "Origin KJFK", "instruction": "Type KJFK, then LSK 1L.",
  "keys": ["KJFK", "L1"], "targets": ["cdu.l1"], "expect": { "fmsWork.origin": "KJFK" }, "why": "…" }
```

- `expect` maps a dotted state path to a value, `{ "min": …, "max": … }` (numbers or references such as
  `"vr"`, `"v2+15"`), `{ "in": [ … ] }` or `{ "includes": … }`. Paths: `lights`, `eng.0`, `levers.0`
  (thrust lever detent; CJ4: 0 IDLE … 3 TO; Airbus: 0 REV, 1 IDLE … 4 TOGA; King Air: 0 REV, 1 IDLE, 2 CRZ,
  3 CLB, 4 TO; the A380's levers move in
  pairs, so it has two), `flaps`, `gear`, `fgc` (autopilot), `flight`, `fms` (the shared FMS core: `fms.page`,
  `fms.act`, `fms.crzAlt`, `fms.nav1`…, plus the front end's section: `fms.wt.*` for the CJ4 CDU's POS INIT /
  PERF entries, `fms.mcdu.*` for the Airbus MCDU's INIT / PERF entries and phase, `fms.g3x.*` for the King Air's G3X
  weights and V-speed bugs, `fms.gtc.*` for the TBM 930's GTC), `sys.<module>` (the aircraft's
  system modules, see `src/systems/types.ts`: `sys.power.battery` on the CJ4; `sys.apu.avail`,
  `sys.adirs.modes.0`, `sys.engStart.mode`, `sys.extLights.nose`… on the Airbus types), plus `fmsWork` (the
  plan being edited, MOD or active), `fmsMod`, `vr`, `v2`, `vapp`.
- `match: "all"` needs every target (e.g. both throttles). `set` writes extra state when the step is skipped
  or fast-forwarded (scalar `expect` values are applied automatically).
- `npm run check-controls` validates targets, key tokens and state paths.

## Project layout

How the pieces fit together, the rules shared code follows, the test / performance workflow and a
step-by-step guide to adding an aircraft are in [docs/architecture.md](docs/architecture.md).

```
scripts/setup-assets.mjs     source → assets-local/<aircraft>/ converter (scripts/assets/: DDS decoding,
                             KTX2 texture sets, the ktx tool download)
scripts/setup-navdata.mjs    MSFS 2020 BGL nav data → public/navdata/ (scripts/navdata/bgl.mjs: the reader)
scripts/show-routes.mjs      prints the route the trainer builds for airport pairs (KLAX-RJTT …)
scripts/check-controls.mjs   mapping sanity check (overlays resolved by lesson-files.mjs)
scripts/compare-lesson-data.mjs  resolved lesson data vs. an earlier commit
scripts/test-procedures.mjs  runs every procedure against the simulation on several routes
scripts/test-flying.mjs      taxi, takeoff, climb and turns by hand
scripts/sim-snapshot.mjs     simulator state after every procedure vs. a reference; sim benchmark
scripts/perf.mjs             frame-rate runner (perf-browser.mjs runs in Chrome)
scripts/deploy.mjs           tests, builds and publishes to GitHub Pages (npm run deploy)
src/config.ts                chosen aircraft / route / sound settings
src/aircraft/                ids.ts (the aircraft list), <id>/profile.ts (facts and traits that shared code
                             reads, in the main bundle); <id>/index.ts (the definition: one lazily loaded
                             chunk per aircraft, reached through definitionOf()) with sim.ts (its system
                             modules with their settings, controls, speeds), displays.ts and draw.ts
                             (screens, power, drawing), cockpit.ts and exterior.ts (model wiring: lamps,
                             screens, clips); airbus/ is shared by A320 / A380 (family modules in
                             systems.ts, the MCDU front end mcdu.ts, displays, spec.ts for what differs);
                             cj4/cdu.ts is the CJ4's CDU front end, a380/mfd.ts the MFD view of the MCDU
src/systems/                 shared system modules (power, electrical, APU, ADIRS, packs, spoilers,
                             autobrake, light selectors, moving map): each owns its state section
                             `s.sys.<key>`, its controls and its tick; buildSystems() puts a list together
src/data/<aircraft>/         controls.json, procedures/*.json (12 phases), one lazily loaded chunk per
                             aircraft; families/airbus/ the Airbus control meanings and base procedures the
                             A320 / A380 files extend (overlay.ts); schema.ts, vars.ts (route templating)
src/fms/                     FMS core shared by every front end: flight plan, legs, SID / approach,
                             direct-to, activation (plan.ts), speed and fuel formulas over each aircraft's
                             tables (perf.ts), scratchpad / screen helpers and front-end dispatch (unit.ts)
src/sim/                     simulation (sim.ts, state.ts), hand flying and ground handling (flying.ts), taxi layout and route (taxi.ts), nav DB (navdb.ts; navdata.ts loads public/navdata),
                             route builder (route.ts, airways: routefind.ts, landmarks: routeplan.ts)
src/displays/                display scheduler (displays.ts), instrument library (lib.ts), CDU text grid (cdu.ts)
src/audio/                   Web Audio engine and the driver that turns sim events into sounds
src/store.ts                 zustand trainer state (steps, modes, click checking, fast-forward)
src/scene/                   R3F scene: cockpit + exterior models and animations, sky,
                             camera rig (walking), highlight, step callout, dev hook
src/mobile.ts                touch detection, touch UI state, mouse → touch wording
src/ui/                      setup menu, phone layout (MobileHud.tsx, controlPad.ts), side panel, pop-out CDU / MCDU, toast / instruction bar, inspector
```

## Optional regression sweep

[Run the on-demand bug sweep or copy the agent request](docs/bug-sweep.md). It runs only when requested.

## Publishing aircraft separately on Cloudflare R2

The Pages build uses `aircraft-catalog.json` when present. Without it, the build includes the
aircraft as before. Development still uses local files. Each catalog maps aircraft paths to
immutable SHA-256 object names. Keep old objects while any preview or rollback depends on them.

For initial setup, sign in with `npx wrangler@4 login`, enable R2 in the Cloudflare dashboard,
and use a new bucket dedicated to public aircraft assets. Set `CLOUDFLARE_ACCOUNT_ID` to the
account shown by `npx wrangler@4 whoami`. Update the origins in the CORS file for forks.

```bash
export R2_BUCKET=msfs-tutorial-aircraft
npx wrangler@4 r2 bucket create "$R2_BUCKET"
npx wrangler@4 r2 bucket cors set "$R2_BUCKET" --file scripts/assets/r2-cors.json
npx wrangler@4 r2 bucket dev-url enable "$R2_BUCKET"
npm run deploy:assets
```

The public r2.dev URL is rate-limited and intended for testing. Use a custom domain for
production traffic. R2 usage above the free allowance can incur charges.

After changing aircraft files, rerun `npm run deploy:assets`. It scans the hosted sets,
uploads missing objects and checks public metadata downloads and CORS before writing the catalog.
Review and commit that file, then run `npm run deploy` from a clean checkout. Code-only
changes only need `npm run deploy`. To switch back to bundled hosting, remove the catalog
from the commit and rebuild with the original aircraft folders available.
