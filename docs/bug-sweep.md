# On-demand cockpit bug sweep

Only use this workflow when explicitly requested. It is separate from feature checks, builds, CI and deployment.

Copy this request into an agent session in the project.

> Run the manual bug sweep in docs/bug-sweep.md, including the browser checks. Reproduce and fix confirmed regressions, add a focused case for each fix, rerun affected checks and report remaining failures, skipped checks and evidence. Keep the sweep opt-in. Do not deploy.

For automation alone, run `npm run bug-sweep` from the repo root with dependencies installed. No browser or running app is required for this command. Run from a stable checkout. Record the commit and any uncommitted changes before starting. Concurrent file edits can mix lesson, aircraft and route revisions during a run. Exit 1 means a suite failed, 2 means only review items remain, and 0 means the automated checks passed. Missing model node lists and waits that the replay skipped are review items. A simulated wait can depend on a pilot action. Reproduce it before changing the trainer.

If the agent session interrupts a long run, keep the completed results. Resume at the first unfinished aircraft with `npm run bug-sweep -- --from cj4` (substitute its ID). This reruns both suites for that aircraft and continues in alphabetical order. It skips shared checks. Only combine results from the same revision, and retain any earlier failures. If shared checks did not finish, restart the full command.

## What keeps breaking

I reviewed 51 project threads including settled work and agent continuations. The strongest recurring pattern was a mismatch between the lesson, the clickable 3D part and the state the simulator accepted. Camera and overlay problems often made a working control look broken. These categories overlap. The examples below group related reports and follow-ups together.

| Recurring symptom | Prior fixes and what to inspect first |
| --- | --- |
| Click hits a neighbor, switch moves backwards, or a wrong detent passes | Check the aircraft's node binding, pointer picking, click direction, initial state and exact expectation together. Map the animation to that model's actual keyframes. Examples include A320 EXT PWR, A380 ENG START and spoilers, A310 ignition and TBM AUX BP. |
| Highlight missing, view flips or label covers the next key | Check the resolved target and frame for that aircraft, camera offset and shortest rotation, then label placement. CJ4 CDU right keys, A380 overhead and King Air FMS are useful probes. |
| Step repeats, skips too early or never completes | Compare direct lesson entry with continuous play. Check already-satisfied values, prerequisite power, route-dependent speeds and wait conditions. Watch King Air avionics and level-off, A380 FMS entries and descent timing. |
| Practice changes the plane or blocks unrelated controls | Separate camera requests, teleport and configuration settings. Verify open controls through the trainer, including wheel and click dispatch. Preserve yoke visibility across jumps. |
| FMS input conflicts with flight controls or the wrong field changes | Check keyboard focus, scratchpad editing, pointer coordinates and active field. A380 touch fields differ from line-select keys. |
| Approach turns away, misses capture or starts in the wrong place | Inspect active leg, intercept geometry and whether LOC and G/S capture in front of the runway. Compare a lesson jump with arrival from descent. |
| Frozen, black or flickering displays, missing textures or severe lag | Recheck after an idle period, seat return and reload. Inspect model requests, display redraws, camera clipping and expensive animation work. Prior black-screen reports were intermittent. |

Examples from the project history include
[Fix Tutorial Controls and Camera Behavior](t3-thread://v2/f4a1241b-f923-49d8-9e7a-17c731df1702/bf645e3c-4757-446b-a332-0b6482da176a),
[Improve A320 Tutorial Camera and Steps](t3-thread://v2/f4a1241b-f923-49d8-9e7a-17c731df1702/b7eb242c-9be6-4c78-8b7e-5df28d51f38f),
[Fix A380 Cockpit Controls and Tutorial](t3-thread://v2/f4a1241b-f923-49d8-9e7a-17c731df1702/eeed2e93-41d4-4a4c-bc11-27477371f5f4),
[Fix Aircraft Tutorials and Controls](t3-thread://v2/f4a1241b-f923-49d8-9e7a-17c731df1702/21ad533d-3fc6-49cd-82b6-13e51242de2c),
[Flight Tutorial and Navigation Fixes](t3-thread://v2/f4a1241b-f923-49d8-9e7a-17c731df1702/774f2dcf-7301-43a9-b1e7-fe4fc5d7e3fa),
[Fix TBM Flight Controls and Procedures](t3-thread://v2/f4a1241b-f923-49d8-9e7a-17c731df1702/528051c8-df5a-4ced-90f0-903c53e07ff1).

## Automated coverage and triage

The runner checks model names and lesson references, then exercises the trainer store across six aircraft. It runs the procedure and flying suites separately for each aircraft so an exception on one cannot stop the others. It checks Learn targets and callout resets, Practice jumps and Skip, off-step heading and brake inputs, already-set confirmation, yoke persistence and exact Airbus and TBM selector gestures. It also checks each Practice assist separately, leaving a partially typed FMS entry, and A380 arrival sequencing and ILS capture into RJNO runway 26 using the bundled navigation data. It also runs the existing A380 MFD, A310 preparation, five-route procedure replay and flying suites. The replay can try alternate inputs, so success alone cannot verify the written gesture or mesh.

1. Record the aircraft, route, procedure, step ID, mode, expected result and actual result. Investigate the earliest divergence before downstream failures.
2. Isolate with `node scripts/sweep-trainer.mjs`, `node scripts/test-procedures.mjs --sweep --aircraft a380 --route KJFK-KBOS --verbose` or `node scripts/test-flying.mjs --aircraft a380 --verbose`. Substitute the failing case.
3. Confirm the failure before editing. Fix the appropriate shared or aircraft-specific code. Keep expectations independent of the faulty behavior. Rerun the reproducer and check a sibling aircraft for shared fixes.

## Browser checks for the agent

Keep a small results table with one row per aircraft and separate desktop, touch, typing, Practice and rendering results. Use passed, failed or untested with a reason. Capture the first failure and its screenshot before retrying. A browser crash or lost WebGL context leaves the affected checks untested. Retry that aircraft alone. If files change mid-run, reload on a stable revision and repeat the affected cases.

Use the local Vite app (`npm run dev`) in a fresh browser profile. Start at 1280×720, default route, normal zoom. Wait for the cockpit and camera to settle. Repeat the target and typing checks at 390×844 with touch enabled and `?ui=mobile`. Use real taps and the mobile control pad for the indicated action. Dismiss the guide first if it covers the cockpit. A mouse click in a narrow viewport does not exercise touch input. Record any unavailable model, browser or WebGL capability as blocked.

1. **Learn.** For each plane open power-up, FMS and engine start. Try CJ4 parking brake and CDU LSK 1R, A320 EXT PWR, A380 APU and ENG START, A310 overhead and ignition, King Air avionics and flight director, TBM AUX BP. Use only the written gestures at the default camera position. On the A310 right-click ENG START twice through CRANK to START A, then left-click twice to return. On A320 and A380 use one left-click out and one right-click back. Read the TBM AUX BP detents from the control instructions. Check the actual simulator value before and after each gesture. Verify visible highlight, unobstructed key, matching movement and indication, and completion only at the requested position. Check the intermediate and reverse positions too.
2. **Camera and labels.** Jump between overhead, pedestal and seat. Watch for a full spin, clipping or a blank half-screen. Hide the yoke and change procedures. On a PFD watch step confirm the ND remains readable, dismiss the callout, then reselect the step to restore it.
3. **Practice.** Disable both assists, enable all controls, move the camera and select descent step 4. Operate heading, AP and NAV with power available. Verify the response or a legitimate interlock, no unwanted jump, and no automatic camera movement. Repeat with each assist enabled separately. Only the selected aspect should reset.
4. **Typing.** Focus a valid FMS field, type letters and digits, correct with Backspace and confirm. Check the scratchpad and flight inputs together. Escape should restore flight shortcuts. Also leave a partial KJ entry and jump directly to engine start. Check for a blank scratchpad and any console errors. Verify A380 field selection by pointer and King Air screen readability.
5. **Flight.** On A380 RJTT → RJNO compare continuous descent with a Learn jump to ILS. Check the route into runway 26 via SAIGO, KASAZ and CF26 when that procedure is selected. Record speed at the first flap prompt and again at the requested green-dot cue. Wait for the cue before moving the lever. Watch for a premature turn to the airport, missed LOC or G/S, or late flap prompts. On King Air check cruise capture at the selected altitude.
6. **Rendering.** Leave the view still for 30 seconds, return from exterior to seat twice and reload. Check King Air and A310 for black frames, A320 for flicker, TBM for beacon flashes inside and A380 for stalls. Inspect console and failed asset requests. If a hosted URL was supplied, repeat a cold load there without deploying.

For a missed click, inspect `window.__trainer.currentStep()`, `window.__trainer.project(controlId)` and `window.__trainer.pick(x, y)` in development. Compare with a screenshot and the actual pointer result. A projected center can still be obscured. On the A310 confirm the guide frames only the captain’s MCDU. Type KJFK/KBOS on the default flight and tap the highlighted 1R key to advance. A previous version framed both units, putting the center on a book and the second highlight under the phone’s Fly button. Both physical keys should still work if brought into view. Inspect each candidate in the browser console, then tap or click the visible key and confirm that the expected lesson field changed.

```js
const t = window.__trainer;
console.table(t.DATA.controls['cdu.r1'].nodes.map(node => {
  const point = t.projectNode(node);
  if (!point) return { node, visible: false };
  const { x, y } = point;
  return { node, x, y, element: document.elementFromPoint(x, y)?.tagName, hit: t.pick(x, y)[0] };
}));
```

Report automated results and browser observations separately, including untested cases.

### Why the sweep has different replay rules

The original replay skipped 105 waits across five routes. The manual sweep now drives the aircraft along the taxi line for all 90 roll, taxi-out and taxi-in checks. It allows an hour of simulated time per descent check because some idle descents took over 40 minutes. Fourteen descent timeouts cleared once the replay stopped skipping ahead mid-descent.

The remaining case was a real regression. On King Air KDEN–KORD the controller could hold just below V2 + 15 until above 46,000 ft. The sweep fails a takeoff check after five simulated minutes and reports the unmet fields, altitude, speed and vertical mode. The corrected controller targets one knot above the lesson threshold with flaps extended. Reproduce with `node scripts/test-procedures.mjs --sweep --aircraft kingair --route KDEN-KORD --verbose`.

A check-style rotation uses the pitch input from the flight pad. Click-style rotation still exercises the lesson's control. A failed taxi or takeoff check fails the suite. Other unfulfilled waits are listed for review, grouped by aircraft, step and route. No prior failures are allowlisted.
