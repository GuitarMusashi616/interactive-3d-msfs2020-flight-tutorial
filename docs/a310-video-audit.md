# A310 flight deck preparation and safety inspection

Comparison made before implementation against the supplied 21-minute MSFS tutorial (1BNIvyBYdkE). Times are approximate visual checkpoints. This is a simulator exercise. A camera pan alone does not establish switch movement or an interlock.

| Video | Trainer before changes | Changes needed |
| --- | --- | --- |
| 00:30–02:40 | Correct iniBuilds cockpit geometry, but the lesson goes straight from the brake to batteries and external power. | Frame the cold panel, check the gear, thrust and fuel levers before energizing, retain BAT 1/2/3 and EXT PWR, inspect the lit overhead. |
| 02:40–03:55 | One grouped IRS step starts alignment automatically. No inspection of the annunciators or fuel digits. | Guide the three NAV selections individually, check the lamp test and defer alignment until the FMS position is accepted. |
| 04:05–04:18 | A320 MCDU MENU, multicolour lettering on black. | Start on the green A310-300 status CRT with CF6-80-C2A2, active and secondary database fields, program and position prompt. Keep training data clearly identified. |
| 04:20–04:50 | FROM/TO bypasses route lookup. Flight number, cost index and level occupy 3L, 5L and 6L. The video airport pair is missing. | Support EDDM/EDDH and the selected lesson pair. Show NONE, RETURN at 6R, origin coordinates, dashes for cost index and cruise level until entered, ALIGN IRS at 4R. Move cost index, level and flight ID to 4L, 5L and 6L. Update guided keys and repeat entry safely. |
| 05:00–09:15 | The overhead scan is skipped. Crew oxygen has no action. | Guide the scan of oxygen, electrical, hydraulic, fire, fuel, air and lighting panels. Wire crew supply and its OFF indication. Distinguish visual checks from actions. |
| 09:20–13:00 | No front-panel or pedestal inspection before the APU lesson. | Inspect attitude, heading, engine indications, levers and radios. Keep the existing 3D panels. |
| 13:00–15:50 | Generic system display, no separate DC, conditioning or pressure buttons. | Add the missing keys, lamps and synoptics, show AC and air bleed titles, walk the right ECAM through electrical, air, pressure, fuel, hydraulic, APU, door and wheel checks. Restore automatic selection. |
| 16:00–21:02 | Radio, transponder and tablet screens are blank. The trainer continues into APU start and engine preparation. | Include the pedestal and loading review. The external planning app, tablet integration, radio tuning and full aircraft system simulation are separate fidelity gaps. Keep the trainer continuation distinct from the filmed inspection. |

Verify with the model control checker, cold-start and CDU replay, skip paths, subsequent flight lessons and production build. Retain the shared flight-plan and performance pages where this video supplies no replacement. The order within fast cuts and unshown key behaviour are training approximations.

## Implementation and verification notes

Select the A310-300, set Munich (EDDM) to Hamburg (EDDH), and open **Flight deck preparation**. The same 19-step lesson accepts other configured routes. Both 3D keypads and the pop-out operate one shared flight plan. With ground power on and the three IRS selectors in NAV, use INIT → EDDM/EDDH → 1R → RETURN (6R) → ALIGN IRS (4R). The departure position should read N4821.2 and E01147.1. Alignment takes about 45 simulation seconds. Selecting OFF clears position acceptance.

The overhead test drives the modeled lamps and fuel display segments. The right ECAM has dedicated AC, DC, bleed, conditioning and pressure diagrams. The modeled pack and source indications follow the trainer state. Press the selected page key again for automatic mode. The trainer supplies a 25 kHz VHF tuning exercise, paired octal transponder knobs and a weight summary on the side tablets.

### Remaining fidelity limits

- The comparison uses sampled video frames. The shortened lesson omits visual scans, the lamp test and the ECAM page tour. These controls remain available for independent practice. The guidance checks progress without locking unrelated switches.
- The database labels identify example data. MENU shortcuts, REF recall and the abbreviated timing are trainer choices. Flight planning after initialization uses the existing shared Airbus logic.
- Cabin pressure is a ground approximation. The ADF figures are illustrative. The tablet reads lesson or entered weights and simulated fuel, without the external dispatch overlay or interactive loading from the video.
- The source ends during preparation. The APU handover and later engine-start lessons remain trainer extensions. The 3D geometry, textures and airport environment are the existing simulator assets.

The focused test in `scripts/test-a310-preparation.mjs` covers power, line keys, departure coordinates, alignment gating and reset, display labels, annunciator test, radio tuning and tablet route. Procedure replay covers the subsequent lessons and skip paths. These checks exercise simulator state and drawing commands. A visual comparison in a running 3D cockpit is still needed to confirm camera framing, legibility and texture placement.
