# FlexiSender

A browser-based sender for grblHAL CNC controllers with a 3D toolpath view. Plain HTML, CSS and JavaScript: no framework, no packages, no build step. `readme.md` describes each feature in detail. Read only the section you need.

## Rules

- **Browser only.** No local server, bridge or helper process. Everything goes over the open WebSocket or USB serial connection.
- **grblHAL only.** Prefer grblHAL's own features (M6, `$TPW`, `$F=`, macros, YMODEM) to reimplementing them here.
- Ask before a significant architectural change.
- Zero buttons and the DRO always apply to the **active WCS** (`G10 L20 P0`). The DRO shows work coordinates.
- The DRO, 3D view and camera follow a rotated WCS (`WCR:` in the status report). Only the angle probing scripts set a rotation, when the user turns that on. The others work in a rotated WCS and set the zero through `probe_zero`, which corrects for it. Only firmware that reports `WCR:` is supported, see issue #9.
- Values that describe the machine (probe settings, camera offset) go in `flexisender.json` on the SD card, through `MST_FIELDS`. Layout, colors and connection settings stay in `localStorage`.
- Buttons need large, readable text: `var(--btn-fs)` or `var(--btn-fs-sm)`, colored `--text` or `--text2`, never `--text3`.
- It is used on touch screens. Give each input a label or `aria-label`, which the touch keyboard shows as the field name.
- RUN page tiles stay inside the 3D viewer and never cover each other.
- Probing scripts are original work. Probe Basic is GPL and this project is MIT, so don't copy its code.

## Editing and publishing

- Edit the source files, never `dist/`. `tools/join.py` joins them into the single `flexisender.html` that a merge to `main` publishes.
- The published page has to work offline. Three.js r128 and the fonts are in `lib/`; don't load anything from the internet, and don't edit or read those files, they are large.
- A new file needs its tag in `flexisender.html`, or the join fails.
- Scripts are classic scripts sharing one global scope, not modules. They run in tag order, so code that runs while loading can only use files above it. Prefix new globals like the rest of their file.
- A source file can't contain `</script`, `</style` or `<!--`.
- Update `readme.md` when behavior changes.

## Where things are

`flexisender.html` holds all the markup. Search for `<!-- TAB: NAME -->` or an element id instead of reading it whole. The main global prefix is in brackets.

| File in `js/` | What it does |
|---|---|
| `connection.js` | WebSocket and serial, `cmdSend` / `rtSend`, parsing of responses and status reports, DRO |
| `codes.js` | What the grblHAL error and alarm codes mean, `codeExplain` puts it behind a code (`code`) |
| `commands.js` | `sendCmd` for buttons, reset, unlock, homing, zero, WCS selection |
| `job-control.js` | Streaming a job (character counting), hold, resume, stop |
| `start-line.js` | START FROM LINE: panel, checks and the lines sent before the program (`sl`) |
| `program.js` | Loading a G-code file, progress |
| `gcode.js` | G-code tokenizer, and the machine state after each line of a program (`gc`) |
| `toolpath.js` | Toolpath lines and program limits, drawn from `gcode.js`. Executed path |
| `viewport.js` | Three.js scene, camera views, machine travel and grid (`vp`) |
| `keepout.js` | The ATCi keepout zone in the 3D view (`keep`) |
| `job-placement.js` | Work offsets, and where the job sits in the machine's travel (`place`, `wcs`) |
| `wcs-markers.js` | Named markers at the work offsets in the 3D view (`wm`) |
| `program-limits.js` | Program extents and FRAME |
| `tool-change.js` | M6, all `$341` modes and the FlexiHAL ATC (`tc`) |
| `signals.js` | LEDs for the limit switches, toolsetter and probe on the position tile (`sig`) |
| `jog.js`, `overrides.js` | Jogging. Overrides, spindle and coolant |
| `console.js`, `keyboard.js` | Console log, VERBOSE, ticks for executed job lines (`con`), and command line. Touch keyboard (`kbd`) |
| `probing.js` | Probing tab and routines (`prb`), also `controllerBusy()` |
| `height-map.js` | Height map page of the PROBING tab: probing a grid, files, drawing (`hm`) |
| `height-map-apply.js` | Adding a height map to the Z values of a program (`hmApply`) |
| `probing-scripts.js` | Installing and updating the scripts. Their default text is in `probing-scripts/` |
| `file-transfer.js` | YMODEM upload, listing and reading files (`link`, `ymodem`) |
| `macros.js` | The Macros tile, and the state of `$F=` runs (`mac`) |
| `macro-files.js` | MACROS tab: every macro on the card, in groups, and the editor (`mac`) |
| `sd-card.js` | SD card panel, and the progress of a program that runs from the card (`sd`) |
| `shortcuts.js` | Keyboard shortcuts, the same keys as ioSender (`shortcut`) |
| `machine-settings.js` | Syncing `flexisender.json` with the SD card (`mst`) |
| `settings.js` | grblHAL settings tab (`$ESH`, `$$`) |
| `settings-file.js` | BACKUP and RESTORE of the settings, in ioSender's file format (`stf`) |
| `tool-table.js`, `camera.js` | Tool table (`tt`). Camera tab (`cam`) |
| `tool-pick.js` | Changing to a tool from the tool table, its diameter, and the tool number box (`tp`) |
| `modules.js` | RUN page tiles: place, snap, resize, lock (`mod`) |
| `options.js`, `tabs.js` | OPTIONS tab (`opt`). Tab switching |
| `wake-lock.js` | Keeping the screen on (`wake`) |
| `start.js` | First render, runs last |

In `css/`, `base.css` has the colors, toolbar and tab bar, `run-page.css` the RUN page and what is inside each tile, `modules.css` the tile frames, and the others match their feature.

## Sending to the controller

- Use `sendCmd` for user actions. It refuses during probing, file transfers, macros and tool changes (`controllerBusy()`), except for what a manual tool change needs. Use `cmdSend` for tracked lines that need their own answer, and `rtSend` only for real-time bytes. Don't write to the socket directly, because that breaks the buffer count.
- grblHAL acts on control characters and the bytes 0x80 to 0xBF anywhere in a line, so `é` or `€` can hold or reset the machine. `cmdSend` makes text plain (`textPlain`) and refuses a `$` command that isn't (`textProblem`). `rtSend` and YMODEM stay unfiltered.
- After an error, grblHAL refuses G-code until it gets an empty line or a `$` command.
- `$#` can give `error:7` before its `ok`, when a stored offset can't be read. `offsetsOnLine()` handles it, so senders of `$#` only get the final answer.
- While a file runs from the SD card, grblHAL drops everything except real-time commands, without an `ok`.
- No job lines may be sent after `M6` until the tool change is over.
- Never send a reset (`0x18`) that the user didn't ask for, also not on connect. `connAsk()` asks for a report and reads the setup once the machine rests.
- A soft reset returns to G54 without reporting it.
- Every STOP button sends only `0x19`, as ioSender does. It keeps the position, homing and WCS, and grblHAL answers `[MSG:Stop]`. It also clears most alarms.
- RUN, HOLD and STOP can always be sent while connected, also when they are dimmed or a pendant is in control. Only during a manual tool change is RUN off, because the buttons of its panel send the cycle start.

## Testing

There is no test suite in the repo. Check in a browser, and check anything that talks to the controller against the [grblHAL simulator](https://github.com/grblHAL/Simulator). Serve the page from `localhost`, and run `python3 tools/join.py` to confirm that it still joins. Say in the pull request what was not tested on real hardware.
