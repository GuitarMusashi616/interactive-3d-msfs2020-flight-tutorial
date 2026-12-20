# Manual test — one random flight in Learn mode

Run only when explicitly requested. This is an AI-operated browser test, separate from CI, builds and the automated bug sweep. Do not commit or deploy unless asked.

> Run docs/manual-learn-flight.md. Fly one random route in Learn mode with a random aircraft and all other settings at their defaults. Report the initial results with screenshots before editing, then fix confirmed bugs and verify the same flight.

The run uses **Learn** mode so it finishes quickly. Learn glides the camera to each target and outlines it, so you don't have to search the cockpit or spend Hints. A 350 NM route is still about 120 steps over 12 procedures, so keep moving. Batch routine steps (one browser call can perform several steps in a row, checking that each one advanced before the next), use faster simulation during waits (see **Waits**), and keep a running log so the work can resume after an interruption.

## Prepare the browser

1. Record the commit and existing working tree changes. Run `npm run dev` in this checkout.
2. Check that the server answers before blaming the app: `curl -m10 -o /dev/null -w '%{http_code}' http://localhost:5173/`. A dev server left by an interrupted session can hang. Vite also forwards browser console errors, so a per-frame error flood can make it stop responding. If the hung server belongs to this checkout, stop that one process by PID and start a new one. Never kill browsers or servers by name.
3. Open the app in a fresh browser profile so saved preferences cannot override defaults. If the usual browser cannot launch (for example, T3 Preview reporting missing `libnss3` or `libasound`), record the error and use an isolated Playwright Chromium context. On WSL you can also drive Windows Chrome with `playwright-core` under Windows `node.exe`, as [`scripts/perf-browser.mjs`](../scripts/perf-browser.mjs) does, because it reaches the WSL dev server on localhost. Headless Chromium needs `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` for WebGL. Report missing browser capabilities as environment blockers, not app defects.
4. Navigate with `waitUntil: 'domcontentloaded'`, then wait for the menu. The aircraft assets are large, so waiting for `load` can time out. Vite may also reload once while it optimizes dependencies.
5. Collect console errors and failed requests for the whole run. A browser-side driver, such as a small Playwright server that accepts snippets, works better than a fresh launch per action.
6. Save screenshots outside the repository in a folder for the run (for example, `~/manual-flight-runs/<date>/`). Number them in order (`00-load.png`, `01-…`) and append each draw, step and screenshot to a `log.md` there as you go.

**Inspection, not control.** Dev builds expose `window.__trainer` for reading state: `currentStep()`, `simState()`, `store.getState()` and `project('<controlId>')`, which returns the control's screen position. Use it to find targets and read values. Every action must be a real pointer or keyboard event. Never write state, call store actions or advance steps through it.

## Draw the flight

1. Number the selectable aircraft, **From** and **To** lists in display order, excluding headings and placeholders. For each draw, evaluate `Math.floor(Math.random() * n) + 1` with the list length as `n`. Draw the aircraft, then **From**, then **To** with the departure removed. Log each draw as `index/n` with the ID or ICAO code.
2. Selecting an aircraft can open its default tutorial. Open the flight menu before you take any steps. Find the airport selectors by label, because the livery selector can appear later and shift their positions.
3. Leave every other menu choice at its initial Auto or default value, including runway, procedures, cruise altitude, weather and assists.
4. Wait for route validation. If the menu explicitly rejects the trip as too short or beyond the aircraft's range, log the pair and reason. Remove that destination and draw again from the remaining ones, keeping the aircraft and departure. If no destination works, redraw the departure. Never reroll for difficulty, a loading failure or an unexplained disabled button.
5. Capture the accepted setup and record the resolved plan: runways, SID, airways, STAR, approach, cruise level and distance. Press **Start new flight**.
6. The menu has no mode choice. A new flight opens in **Learn**, which is the mode for this test. Leave it there and leave **All controls work** unticked. Verify the aircraft, airport pair and Learn mode, and keep this draw for verification.

## Fly continuously

Start at the first step of the first procedure. Follow the generated list in order through startup, taxi, takeoff, climb, cruise, descent, approach and landing. Aim to touch down on the assigned runway, then continue through rollout and every remaining procedure, including taxi-in and shutdown when offered.

**Each step.** Read the instruction and the relevant display before acting. Perform the written gesture on the visible control, then compare the indication, aircraft response and step progress. A clicked step completes about 1 s after its condition is met (0.5 s for other steps), so wait before concluding that it stalled. Read the feedback line after every action. It often names the correct gesture (for example, "Already ON: right-click to set it OFF"), and an instruction that disagrees with it is a lesson-text defect. Log the procedure, step number or ID, action and outcome. For automatic transitions, note which condition was met.

**Finding targets.** Learn glides the camera to each step's control, outlines it in cyan and shows a callout with the instruction and, for knobs, the live value. CDU steps outline the next key to press. Wait for the glide to settle (about 1 s) before you aim. If a target is still off screen or covered, look around with a right-drag that starts on empty space, never over a control. Recompute the target's position with `project()` immediately before every click, because levers and knobs move and the camera may change between clicks. Learn hides a yoke that blocks the view during a glide. If one still covers the FMS or CDU, use **Hide yokes**, and show them again for yoke-mounted controls such as trim. After typing into the CDU or FMS, press Escape before using flight keys. The seat view shows only the left-side displays, so look right to check the right PFD, MFD and CDU.

**Gestures.** Two-position controls (switches, the parking brake, speedbrake, engine STOP) are usually left-click for ON and right-click for OFF, even where the step only says "press" or "retract". If a left-click is refused, read the feedback before you try the right-click, and log any step text that doesn't name the gesture.

**Allowed aids.** Learn's outlines and callouts, **Why?**, camera moves and **Show/Hide yokes** are fine. **All controls work** is allowed only for the logged recovery described below. **Skip**, lesson jumps and **Restart** fail the run.

**When text and screen disagree.** Act on what the cockpit actually shows, using the step's real target. For example, don't press NEXT when the entry already belongs on the current page. Log the mismatch as a lesson-text defect with a screenshot.

**Time-critical phases.** The aircraft keeps flying while you think. The takeoff roll (thrust to TO, steering, rotation at VR), the climb to the first level-off, and the flare and touchdown leave no room for one-action-per-turn latency. Before each of these phases, read the targets and plan the whole gesture. Run it as one browser call that re-projects, clicks and verifies each input, then reports the result. Batching real inputs this way is allowed. Learn's camera glides move targets on screen, so re-project after each step advances, and don't move the camera yourself in the middle of a batched sequence.

**Waits.** Fly the taxi line and hold the requested conditions during waits. Track elapsed simulated time, speed, altitude, modes and distance. Use 1× simulation speed for every action and transition. At 1× the climb to a high cruise level alone can take 20 minutes or more, so to save time raise the speed with the on-screen control (8× to 16×) during every long autopilot wait: the climb to cruise level, the cruise and the VNAV descent. Do this only while the autopilot is engaged, nothing is pending and the current step is a wait. Return to 1× before any step that needs input and before the approach, and log each change. Check for a missed pilot action before you diagnose a stall.

**No shortcuts.** Do not use Skip, lesson jumps, Restart, simulator state writes or scripted replay to advance. Preserve state between procedures. Don't edit files under `src/` while a flight is in progress, because Vite hot-reloads the page. Log the defects you find and fix them after the flight ends.

**When blocked.** Capture the first failure before retrying. Then try the intended action again with its prerequisites satisfied, and read the step's expectation (`currentStep()`) and the relevant system logic to tell an app defect from a pilot error.

- A full pass is long, so find as many defects as possible in a single pass. Don't stop at the first blocker, and don't restart after each fix.
- If a defect or your own error leaves the aircraft where the lesson blocks every legitimate action, tick **All controls work** for the minimum pilot input that gets the flight back on track: a mode button, a knob or a heading. Untick it immediately, log the deviation with screenshots, and keep flying so the later procedures still get coverage. A run with a deviation cannot pass.
- Only if even that cannot continue the flight, mark the remaining steps untested and report the last step you reached.
- Keep isolated diagnostics in a separate browser context so the continuous run is not disturbed.

## Common bugs to watch for

These recurring issues come from [the cockpit bug sweep](bug-sweep.md#what-keeps-breaking), plus defects found in earlier runs of this test. Check them as the relevant steps arise.

| Area | Signs of a problem |
| --- | --- |
| Cockpit controls | A click hits a neighbor, a switch moves backwards, or the lesson accepts the wrong detent. Step or control text says "click" or "press" when the action needs a right-click (parking brake, speedbrake retract, engine STOP). A right-drag that starts over a control acts as a right-click (Linux and macOS fire `contextmenu` on press). Compare the written gesture, animation and actual indication. |
| Camera and highlights | An outlined target is missing, the view spins or clips, or a label hides the next key or instrument. |
| Step progression | A step repeats, advances early or stalls despite the correct state. Watch for an exact expectation where a sync or tolerance gives a nearby value (HDG sync 247° when the step wants 250°). Check already-set values, power, route-specific speeds and wait conditions. |
| Learn mode | The camera glides to the wrong control, the outline or callout marks a different control than the step checks, the callout covers the key you must press, a CDU key outline doesn't move on, or a yoke stays hidden after the glide. An unexpected teleport or configuration change occurs, or an available control ignores clicks or wheel input. Check for a legitimate interlock. |
| FMS and keyboard | Typing moves flight controls, edits the wrong field or leaves stale scratchpad text. Instructions name the wrong page or key (an extra NEXT). Check focus and the selected field. |
| Autopilot modes | A mode never captures or completes near its target, such as FLC holding 30 ft below ALT SEL forever, or a step rejects the mode the logic legitimately chose (ALTS instead of FLC). Record the armed and active modes, VS and the target. |
| Continuity between procedures | Each procedure is also a standalone lesson with a preset start position, and its text or logic can assume that start. In a continuous flight, check that the state carried over fits the next procedure. Examples: "TOD in about 20 NM" when it is really 70 NM away, or an approach that assumes you are already on an intercept heading while a NAV-source switch drops the autopilot to ROL on the arrival. |
| Speed management | The aircraft without autothrottle (CJ4, King Air, TBM) need power set by hand. Watch for speed decaying at idle on the descent path down to the trainer's minimum, or a "slow to VAPP" check that can't be met while IAS sits at the flaps-out floor and the AP speed bug still reads 250. Record IAS, the bug, thrust and flaps. |
| Plan vs performance | The Auto plan asks for something the flight model can't deliver, such as a cruise level the aircraft never reaches at the lesson's climb speed (the CJ4 stalled near FL377 with FL420 selected), or a top of descent that comes before level-off on a short route. Compare climb rate and ft/NM with the plan. |
| Navigation and landing | The aircraft turns away, skips a leg, prompts for flaps too late or misses localizer or glide slope capture on an ILS approach. An armed LOC can also grab the beam on an outbound arrival leg, which sends the aircraft over the runway high. Record the active leg, speed and armed or captured modes. |
| Rendering | Displays freeze, flicker or go black, textures disappear or input lags severely. The cockpit goes black after **Start new flight** with a repeating `reading 'width'` error. Note failed asset requests and console errors. |

## Report first, then repair

1. **Send the user an initial report before changing code.** Write the full report to `report.md` in the run folder, then send a summary that links to it, because chat messages may have a length limit. Include the revision, browser, every draw (with rejections), the resolved plan, procedure coverage, the landing outcome and the last step reached. Link labeled screenshots of setup, departure, approach, touchdown or rollout and the final state, where reached. Include a screenshot of each issue at its first occurrence, showing the instruction and relevant instruments. Explain any missing evidence.
2. For each bug or inconsistency, give the procedure and step, reproduction actions, expected and observed behavior, and screenshot link. Keep three lists: confirmed defects, your own pilot errors or deviations, and unconfirmed observations. A skipped or interrupted run cannot pass.
3. Continue without waiting for a reply. Reproduce the earliest divergence first, fix each confirmed defect and add focused regression coverage (for trainer logic, a case in `scripts/sweep-trainer.mjs`, which runs as part of `npm run bug-sweep`). Show that each new case fails without the fix. Rerun affected checks, and check the other aircraft when the change is shared. Keep the original evidence intact.
4. After all the fixes from the pass are in, repeat the entire flight from a fresh profile with the same aircraft, airports and defaults. Compare the resolved plan, capture matching after screenshots and investigate any newly reachable failures. If the verification flight finds a new defect, log it and keep flying, using a logged recovery if needed. Then fix everything found and verify again with one more full flight. Avoid a cycle of fix, restart and stop at the next blocker.
5. Send a final summary that links each finding to its fix, checks and evidence. List unresolved issues and untested steps with reasons. Mark the flight passed only if every procedure and step completed continuously in Learn mode without deviations, and the aircraft landed on the intended runway. If the initial flight was clean, report that result with screenshots and leave the code unchanged.
