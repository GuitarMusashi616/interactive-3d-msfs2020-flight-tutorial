# A380 cockpit comparison before implementation

Reference is the supplied 16:31 FlyByWire FMS Setup tutorial. Times are approximate. This compares visible simulator instruments with the original trainer code. The chart overlay and desktop windows belong to the presenter.

| Time | Video | Trainer before changes |
| --- | --- | --- |
| 00:12–01:10 | Blue-grey panel, recessed dark displays, black KCCU keys with pale legends and trackball on the pedestal. Captain MFD below ND beside four-engine SD. | The imported FBW interior already has this arrangement. Selection uses invisible edge keys and the pop-out looks like a physical MCDU. OIT, tablet and radio screens are blank. |
| 01:30 | DATA/STATUS opens with ACFT STATUS and FMS P/N tabs, A380-800, TRENT 972, idle/perf offsets, active and second databases, stored elements. | Starts on F-PLN. DATA is a text index. No simulated database cycle management. |
| Throughout | Near-black navy ground, cyan FMS 1 selector, flight number at right, charcoal ACTIVE, POSITION, SEC INDEX and DATA dropdowns with white triangles, outlined selection, pale grey breadcrumb strip, yellow TMPY flag. Thin rules, grey bevels, dim disabled buttons, white labels, cyan entries, amber required boxes, green results, magenta constraints, blue units and MSG LIST at bottom. Yellow cross cursor. | Flat blue tabs, white FMS 1, edge brackets, 24-column CDU text, scratchpad and empty footer. Tabs are decorative. |
| 02:15–04:30 | ACTIVE/INIT groups flight number, airports, alternate and company routes above cruise level, temperature, CI and wind. Lower button stack links IRS, departure, navaids, fuel and performance. | INIT A has six pairs of lines including coordinates. Combined slash entries. No company uplinks or wind service. |
| 04:45–06:35 | Departure and arrival show selected airport, runway and procedure above horizontal dropdowns, grey option lists and yellow temporary plan controls. | Text lists with sideways paging and ERASE/INSERT. Limited procedure database. |
| 06:50–07:45 | ACTIVE/F-PLN has FROM, TIME, SPD, ALT, TRK, DIST and FPA columns, green diamond path, route labels, magenta altitude constraints, destination strip, scroll arrows and DIR TO. | Five selectable rows, combined constraints and text footer. |
| 07:55 and 15:35 | Bright violet-blue FCU, QNH and EFIS bands with pale digits and green button lamps. PFD has blue/brown horizon, ND has range arcs. | Amber FCU digits on black, empty EFIS bands. Shared Airbus PFD and ND use simplified symbology. |
| 08:30–09:25 | POSITION/NAVAIDS has twin VOR columns, centred labels and separate LS tuning block. | RADIO NAV uses paired text lines and ADF fields. |
| 09:45–11:10 | ACTIVE/FUEL&LOAD groups GW, CG, FOB, ZFW, ZFWCG and block above trip/reserve, passenger, TOW/LW and destination predictions. | INIT B uses combined weight/CG, no passenger or detailed reserve model. |
| 11:25–11:55 | Side tablet shows seating and loading. | Tablet has no application. |
| 12:00–15:15 | ACTIVE/PERF has phase tabs, cruise limits, boxed V speeds, green F/S/O, thrust radio buttons, flaps, THS, packs, anti-ice and acceleration fields. Adjacent ENGINE page has four columns of amber XX and gauge arcs above a divided status strip and recall area. | Separate PERF pages with NEXT PHASE, combined flaps/trim. Generic ENG page uses zeros and simpler oil and vibration text. |

Retain trainer data, keyboard entry and lesson sequencing. Flight-specific values in the recording are examples. Unavailable services and unmodelled parameters should be dimmed or dashed. The recording does not establish the behaviour of unseen pages or switches.

## Implementation notes

The cockpit and pop-out use the same page coordinates. Select a field before typing on the keyboard or KCCU. Enter or selecting the next field commits the value. Escape cancels. FROM, TO, ALTN, ZFW, ZFWCG, FLAPS and THS FOR each have separate inputs. The footer shows messages only. The captain's display and the pop-out operate the same FMS, with a mirrored first officer display. The yellow cursor is on the pop-out. The 3D view retains the trainer pointer and lesson highlights.

The startup page is DATA/STATUS. This changes the FMS state in the three power-up snapshots and the initial setup snapshot. Other snapshot fields are unchanged.

The video also shows a UTC clock, rounded blue and dark red-brown attitude field, quarter-range arcs and lower portrait display areas at 00:53 and 16:05. The trainer now draws those elements. The lower ND plots available altitude constraints. It does not calculate a continuous predicted trajectory. The tablet provides a read-only cabin schematic and live load summary.

Remaining limits include the physical KCCU trackball, independent copilot operation, airline requests, passenger boarding, database management, complete secondary plans, radio management and OIT applications. The trainer retains its existing navigation database and simplified performance, weight and engine models. The recording does not show enough detail to reproduce every subpage or radio setting.


## Follow-up reference checks

At 00:39–00:40 the heading tape meets the divider above a wing section, green gear symbol and vertical trim scale. At 08:08 and 15:54 both EFIS panels show CSTR, WPT, VORD, NDB and ARPT over VOR1, WX, TERR, TRAF and VOR2. At 15:01 the takeoff page shows numeric THS FOR, T.O SHIFT, THR RED and ACCEL entries.

The lesson uses the tutorial’s example 484 passengers, 100 m shift and 35.2% takeoff balance. It retains the trainer’s route-specific speeds, fuel and 1,500 ft thrust reduction exercise. The alternate is a nearby database airport chosen solely for entry practice. Passenger count, runway shift, trim and altitude fields are illustrative and do not change the flight dynamics or guidance.
