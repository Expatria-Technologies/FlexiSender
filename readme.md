# FlexiSender

A browser-based sender for grblHAL CNC controllers with a live 3D toolpath view. It is a single HTML file: no installation, no server, no internet needed.

**[Open FlexiSender](https://expatria-technologies.github.io/FlexiSender/flexisender.html)**

![FlexiSender screenshot](screenshot.png)

**Contents:** [Getting started](#getting-started) · [Running a job](#running-a-job) · [RUN page](#run-page) · [3D view](#3d-view) · [Tool changes](#tool-changes) · [Probing](#probing) · [Macros](#macros) · [SD card](#sd-card) · [Controller settings](#controller-settings) · [Camera](#camera) · [Options](#options) · [Keyboard shortcuts](#keyboard-shortcuts) · [Development](#development)

## Getting started

1. Right-click [this link](https://expatria-technologies.github.io/FlexiSender/flexisender.html), choose **Save link as**, and open the saved file. Don't use the `flexisender.html` from this repository on its own, it needs the folders next to it
2. Enter the controller's WebSocket address (`ws://host:port`), or choose USB serial on the **OPTIONS** tab
3. Click **CONNECT**

The hosted page also works for USB serial. For WebSocket use the saved file, because browsers can block `ws://` connections from an `https://` page.

**You need:**

- A modern browser (Chrome, Firefox, Edge or Safari). USB serial needs Chrome or Edge
- A grblHAL controller with WebSocket or USB serial. Some features need more:

| Feature | Firmware |
|---|---|
| Settings tab | Build 20210819 or later |
| Uploads (programs, probing scripts, macros, machine settings) | `SDCARD_ENABLE` = 2, for YMODEM. `$I+` then lists `YM` under `[NEWOPT:]` |
| Probing | Build 20241116 or later with `NGC_EXPRESSIONS_ENABLE`, and an SD card or littlefs as the root file system |

**Not yet tested on a real machine:** tool changes, start from line, the probing scripts, and running programs from the SD card. Try them in the air first, with a hand on the stop button.

## Running a job

Open a program with **OPEN**, or drop the file on the RUN page. FlexiSender streams it by character counting, like ioSender's aggressive buffering: it keeps the controller's receive buffer full, so short moves don't starve the planner. The buffer size, axes and features are read from the controller.

Connecting never resets the controller. A program that is already running goes on.

| Button | What it does |
|---|---|
| **RUN** | Starts the program, or resumes after a hold, an `M0` or a closed safety door. Doesn't start in an alarm or while jogging |
| **HOLD** | Holds the machine, also when idle. Only RUN resumes |
| **STOP** | Slows down, drops the program, and turns the spindle and coolant off. Keeps the position, homing and WCS. Also clears most alarms, but can't end homing |
| **RESET** | Stops immediately. The position is lost if the machine was moving |
| **UNLOCK** | Clears an alarm |
| **HOME** | Homes the machine. Green while it is homed |

- RUN, HOLD and STOP are the triangle, bars and square in the toolbar. A dimmed button has nothing to do, but is still sent. On hold, HOLD is solid yellow and RUN solid green. RUN is off only during a manual tool change, when the tool change panel takes over
- Every STOP button sends grblHAL's stop character (`0x19`), also for jogging, probing, macros, SD card files and tool changes
- While a job runs, only overrides, flood, mist, HOLD, STOP, RESET and what a manual tool change needs are accepted
- A program ends at its first `M2` or `M30`, or at the closing `%`
- `(MSG,Flip the part)` in a program shows that text in a notice, for example before an `M0`
- When a line fails, the job stops and a notice names the line. The spindle and coolant are turned off after the moves already planned
- A notice appears when the controller doesn't answer for 5 seconds, except while homing. The browser asks before it closes the page during a job or file transfer
- grblHAL takes some bytes in accented letters and symbols such as `€` as real-time commands. FlexiSender sends `é` as `e` and leaves out what has no plain form. It also leaves `!`, `?` and `~` out of messages, and refuses `$` commands with such characters

**Controls at the machine:** a cycle start button starts the loaded program when the machine is idle and the RUN page is open, and resumes on hold. While a pendant (MPG) is in control, only RUN, HOLD, STOP and RESET get through, and over USB not even those if the board has a separate serial chip.

**Screen:** it stays on while the machine runs, holds, or waits for a tool change or door. Browsers allow this only on `https://` or `localhost`, and FlexiSender says so when it isn't available. Turn off sleep on the device in that case. Keep FlexiSender on screen during a streamed job.

### Start from line

**START FROM LINE** below the 3D view restarts a program part way, for example after a broken bit.

1. **Pick the line** by number, in the list or with the arrows. A white ring in the 3D view shows where the program is before it. After a stopped job, the panel opens at the last line grblHAL reported. If the file has no N numbers, that is the last line the controller had read, which is past the end of the cut, so go back to the right one
2. **Jog above the ring**, within 10 mm in X and Y
3. **START** restores the program's work offset, units, plane, feed, spindle, coolant and tool length offset. The spindle starts where it is, X and Y are corrected at that height, then rotary axes turn, and Z feeds down

- **New bit:** if the panel says another tool is loaded, change it from the [tool table](#from-the-tool-table). For a new bit with the same number, zero Z again, or use `$TCREMEASURE` on an ATC
- START stays off in laser or lathe mode, when another work offset is active, when Z is below the resume point, or when the state at that line can't be told from the file (after `G10`, `G92`, macros, expressions, or an incremental move from an unknown position)

## RUN page

The RUN page has tiles over the 3D view. Choose them and their text size on the **MODULES** tab.

| Tile | What it does |
|---|---|
| Machine Position | Work and machine position, WCS selector (G54 to G59.3), tool number (0 is no tool), state, feed and spindle speed. Zero one axis, XY or all, or tap a position to type a value. Green axis letters are homed |
| Jogging | XY pad and Z buttons with separate step sizes, and a feed up to the machine's maximum. **Hold-to-jog** jogs until you let go. **XY0** goes to the work zero at rapid speed, without raising Z |
| Overrides | Feed and spindle from 10% to 200%, and rapid. Click a name to go back to 100% |
| Spindle / Coolant | CW, CCW, OFF, RPM, flood and mist. Lit from what the controller reports |
| Macros | A button for each [macro](#macros) on the SD card |
| Console | Log and command line with history (↑/↓). Adjustable number of lines. Error and alarm codes are shown with their meaning. **VERBOSE** shows everything sent and received, also status reports and file transfers. The lines of a running job have a grey arrow when they are sent and a green tick once executed. Scroll to stop the log from following, and to its end to continue |
| Tool Table | Tool offsets, pockets and the active tool. Tap a tool to [change to it](#from-the-tool-table) or set its diameter |
| Program Limits | Min, max and span of the program. **FRAME** traces its XY extents at the feed you set. It never moves Z, so raise the tool first |

- **Arranging tiles:** drag the title bar to move a tile, or an edge or corner to resize it. Tiles snap to each other and to the edges, and never overlap: without enough room, the ones moved longest ago fold to their title bar. Click it to open them again. The padlock locks all tiles. **MACROS** and **TOOL TABLE** next to it show and hide those two
- **Position:** the DRO and zero buttons always use the active WCS, whatever `$10` reports. A rotated WCS is followed only if the firmware reports `WCR:`, which grblHAL's own releases don't yet. Without it the position is wrong while a WCS is rotated
- **Units:** always mm, also when the controller reports inches (`$13` = 1)
- **Signal LEDs:** yellow is a limit switch, white the probe (by the WCS) or toolsetter (by the tool number). Grey is off, and an empty ring is not reported. The toolsetter LED needs its own input, and build 20261008 or later to show it when the toolsetter isn't the selected probe. On a shared input, both show on the probe LED
- **Jogging:** Shift jogs at maximum speed, Ctrl with an arrow key jogs one step, and two keys together jog diagonally. With soft limits on, a jog stops at the end of the travel
- **Spindle on hold:** OFF stops it, and CW, CCW or RUN start it again as it was. Flood and mist also work during a job, but grblHAL ignores them while jogging, homing or in an alarm, and can put them back after a hold
- **Several WCSs:** Program Limits and FRAME cover all parts of the program where they sit on the machine, measured from the zero of the first WCS it uses
- **Touch keyboard:** **⌨** on the tab bar types into the selected field on any tab, or into the console when none is selected. Tap an earlier command to use it again
- **Bottom row:** the file name, padlock, tile buttons and views are below the 3D view. The touch keyboard opens under it
- **Portrait screens:** the toolbar fits on one line down to 1080 px wide

## 3D view

**Cyan** is cutting, **red** is rapid, **green** is done. Drag to orbit, right-drag to pan, scroll to zoom, or use **ISO**, **TOP**, **FRONT**, **SIDE** and **FIT**. **TOOL** shows or hides the tool marker, which follows the machine 5 times a second.

- The grid is the machine's travel, and the job is drawn where its work offsets put it, so you can see if it fits. This is only right once the machine is homed
- Height is measured from the program's work zero. The Z travel isn't shown
- With the ATCi plugin, its keepout zone (`$683` to `$687`) is drawn on the grid: red while it is enforced, gray while it is switched off, for example during a tool change. It applies at every height
- Markers show the zero of each WCS the program uses, and of the active one in green
- Drilling cycles (G81 to G89) are drawn with their retracts (G98, G99). Pecks are drawn as one plunge

## Tool changes

FlexiSender uses grblHAL's own tool change. It stops sending at `M6`, opens a panel that shows on every tab, and goes on when the controller is done. This also works for programs run from the SD card.

| Mode | What you do |
|---|---|
| `$341` = 0, Normal | Fit the tool, zero Z if its length changed, continue. grblHAL doesn't stop the spindle, so the panel warns if it is on |
| 1, Manual touch off<br>2, Manual touch off @ G59.3 | Jog, then **TOUCH OFF** (`$TPW`) or **ZERO Z**, then **CONTINUE**. Without a tool length reference, **USE AS REFERENCE** (`$TLR`) sets it. Changing at G30 (`$346`) is supported |
| 3, Automatic touch off @ G59.3 | Fit the tool and continue. grblHAL measures it |
| 4, Ignore M6 | Nothing. You get a warning before the job starts |
| [FlexiHAL ATC](https://github.com/Expatria-Technologies/flexihal_atc) | The plugin's macros do the change, and the panel shows their messages. Tools loaded by hand get a **CONTINUE** button |

- Before a job with `M6`, FlexiSender warns if the machine isn't homed or has no tool length reference
- With the `$341` modes, `M6` must be in the program itself. grblHAL can't pause for it inside a macro

**With an ATC:**

- Jogging and commands are blocked during the change, because grblHAL would run them afterwards
- Use a `tc.macro` that stops the spindle (`M5 M9`, in the plugin since December 2026). The panel warns if it stays on. The program needs its own `M3` after `M6`
- Stopping an SD card file or macro during its tool change can crash the controller or make it ignore commands until you switch it off and on (seen in build 20261215). FlexiSender tells you when this happened. Streamed programs don't have this problem
- Tested with the plugin's test macros, without a carousel, drawbar or toolsetter

### From the tool table

Tap a tool on the **TOOL TABLE** tab or tile to open its buttons. One tap never moves the machine. Without a tool table, type a tool number to get the same buttons.

| Button | What it does |
|---|---|
| **CHANGE TO T5** | Sends `T5 M6`. The machine has to be idle, with the spindle stopped, and homed if the tool change needs it |
| **ALREADY IN SPINDLE** | Tells grblHAL which tool is loaded (`M61`) and uses its stored length (`G43 H`). Nothing moves |
| **UNLOAD** | Puts the tool away (`T0 M6`). Only with an ATC, because grblHAL's own tool change would ask to touch off the missing tool |
| **SPINDLE IS EMPTY** | Tells grblHAL that no tool is loaded. Nothing moves |
| **SAVE DIAMETER** | Stores the diameter in the tool table, in mm. The offsets stay as they are |

## Probing

Touch probe routines laid out like [Probe Basic](https://github.com/kcjengr/probe_basic): outside and inside corners, single edges, Z surface, bosses and pockets, ridges and valleys, edge angle (alone or with a corner), and probe calibration. A [height map](#height-map) makes a program follow an uneven surface.

Pick a routine, start with the tip at the green dot, and choose **Set work zero** or **Measure only**. Distances and feeds are in mm.

**WCS** selects the active WCS, the same as on the Machine Position tile. **Set work zero** sets the zero of that WCS.

- The routines are grblHAL macros (`probe_*.macro`) that run on the controller. Install them once with **INSTALL PROBING SCRIPTS** on the [MACROS tab](#macros), where you can also edit them. **SCRIPTS** on the PROBING tab goes there, and the PROBING tab checks for them after connecting and each time you open it. A notice says when some are not found, with a button to install them, or when the card can't be read. **LOAD DEFAULT** brings the original of the selected script back, and **UPDATE PROBING SCRIPTS** replaces every script that differs from this version of FlexiSender
- Every upload is checked. If one is interrupted, the script may be left empty, so upload it again. Without YMODEM, use **SAVE A COPY** and put the files on the card yourself
- Bosses, pockets, ridges and valleys can be started well off their centre. In a pocket, the start can be anywhere in the opening. On a boss, it can be anywhere over the top: if the tip comes down on the top, it goes up again and steps further out. Starting near the centre is quicker and touches more gently. The size you type must be right to within twice the **Max XY distance**, or the routine stops without setting a zero
- Edges and corners must be started within the **Step off width** of the edge. From further in, the tip comes down on the stock, and the routine stops without setting a zero
- **Rotate the WCS to the measured angle** is an option of the edge angle and corner + angle routines. It sets X, Y and Z zero on the probed edge or corner and turns the WCS, so a program follows the stock as it lies. An earlier rotation is cleared at the start
  - Needs firmware built with `ROTATION_ENABLE` that reports the angle as `WCR:`, which grblHAL's own releases don't yet. On other firmware FlexiSender stops with an error, and the position is only right again after clearing the rotation and a reset
  - The rotation stays with that WCS, also after a reset or power off. While the active WCS is rotated, the tab shows the angle and **CLEAR ROTATION**, which leaves the zero where it is
  - grblHAL refuses drilling cycles, and arcs in G18 and G19, in a rotated WCS
- All routines work in a rotated WCS. They probe along its axes and set the zero without changing the rotation, so you can square up to the stock first and then find a bore. This needs all scripts at their current version
- **Probe input** shows if the probe is triggered. It shows a disconnected probe only if the controller has an input for that or supports the `0xA4` command. Otherwise grblHAL takes the probe as connected
- Parameters are passed in `#3013` to `#3033`, with Probe Basic's numbers where it has the same setting

### Height map

Probes a surface on a grid and adjusts the Z values of the open program to follow it, like ioSender's height map. Use it for warped stock, circuit boards and engraving. It needs no scripts on the controller.

1. Open the program and select **HEIGHT MAP** on the PROBING tab. Type the area or use **SET FROM PROGRAM LIMITS**, and choose the grid size. The grid is made a little finer where it doesn't fit the area
2. Jog above the surface, clear of everything in the area, and press **START PROBING**. The probe moves between the points at that height, and stops if it touches something on the way. It uses the feeds and the **Max Z distance** on the left
3. Press **APPLY TO PROGRAM**, then run the job from the RUN page

- **Pause before each point** waits for **PROBE NEXT POINT** or the cycle start button on the machine, for example to move a touch plate
- **Set Z = 0 at X0 Y0** also probes there, sets the Z zero of the active WCS and counts the heights from it. Without it, heights count from the first point (X start, Y start), so set Z zero on the surface there before the job
- Cuts and arcs are split where the surface bends. Drilling cycles stay cycles, with their own height at each hole. Arcs in G18 and G19 become short lines. Past the edge of the map, the height of the edge is used
- A program is refused, with the line number, when its positions can't be told for certain: with G92 or G10, expressions or macros, a second WCS, rotary axes, inverse time feed, or cuts before it has set a position
- The 3D view shows the program with the map, and the file name ends in "(height map)". **REMOVE FROM PROGRAM** brings the original back. Opening a file again also opens it without the map, and a program run from the SD card never has it
- The map is also kept when something goes wrong after the last point, on the way to X0 Y0 or back to the start. Z zero is then not set
- The last map is kept in the browser. **SAVE MAP** and **LOAD MAP** use ioSender's `.map` format

## Macros

The **MACROS** tab lists every macro (`.macro` file) in the root of the SD card, or of the controller's flash memory if that takes its place. Edit, upload, save and delete them there. They are grouped by what uses them, each with its own color:

| Group | Files | Used by |
|---|---|---|
| FlexiSender | `button1.macro` to `button8.macro` | The buttons of the **Macros** tile, see below |
| Jog3K | `P3000.macro` to `P3010.macro` | The [Jog3K](https://github.com/Expatria-Technologies/Jog3K_Firmware) pendant. The list shows which button runs each one |
| FlexiHAL ATC | `tc`, `ts`, `P200`, `P201` and `P390` to `P396` | The [tool changer](https://github.com/Expatria-Technologies/flexihal_atc). Only listed when they are on the card |
| Probing | `probe_*.macro` | The [probing](#probing) routines |
| Other macros | Everything else | Your own programs, with `G65 P500` for `P500.macro`, for example |

- **NEW MACRO** adds a macro with the name in the box, and **ADD LOCAL FILE** one from this device under its own name. Nothing is on the card until you press **UPLOAD TO CONTROLLER**
- Uploads replace dashes, arrows and accents with plain characters, because grblHAL can take the bytes of others as commands
- Files in the `/littlefs` flash folder are listed too, unless grblHAL hides that folder. If the card has a macro with the same name, grblHAL uses that one
- The list is read after connecting, when the machine is idle. Use **REFRESH** if the card was changed another way

The eight FlexiSender macros are for simple things such as a spindle warm-up:

- The first line names the button: `(TITLE: Spindle warm-up)`
- HOLD, RUN and STOP work while a macro runs. Other commands are refused until it ends
- If a line fails, the macro stops and the tile shows the line number. The spindle and coolant stay as they were
- No end line is needed. `M30` also stops the spindle and coolant and switches to G54. `M2` is refused, because it can make the controller wait to run the file again

## SD card

- **UPLOAD & OPEN** loads a program and also saves it to the card, over the open connection
- **SD CARD** lists the programs on the card and runs one with `$F=`
- When the open program is the file that runs from the card, the progress bar and the executed path in the 3D view follow the running line. The files match when the name is the same, and also the size if the card was listed since connecting. This also works for a file started another way, or opened while it runs
- **≈** in front of the line number means an estimate from how much of the file was read. That happens after a tool change macro or other macro in a file without N numbers, because grblHAL's line numbers are wrong from there on, and when line numbers are turned off in `$10`

**Machine settings:** the probe settings and camera offset are kept in `flexisender.json` on the card, so every device uses the same values.

- FlexiSender asks before it creates the file. After that, changes are saved when the machine is idle. The **OPTIONS** tab shows if they are saved
- If the card has a newer value, the card wins, and a notice lists what changed
- After an interrupted upload the file is empty. The device that was saving repeats it, and any other device keeps its own values and asks before it writes
- Without a card, the values stay in the browser

## Controller settings

The **SETTINGS: GRBL** tab reads the settings, their groups and descriptions from the controller (`$EG`, `$ESH`, `$ES`, `$$`) and shows each with a fitting control, such as a switch, checkboxes, a list or a number with its range. Changes are yellow until you write them, one by one or all at once. The settings are read again after each new connection, because another board can have other ones. Search takes a name, a word from the description or a number, such as `$341`.

**BACKUP** and **RESTORE** use the same files as ioSender:

- `settings.txt` has all settings, the startup lines and the controller's name. **It contains network passwords as plain text**
- `offsets.nc` has the work offsets, G28 and G30 positions, and tool offsets if there is a tool table. To restore it, home, then run it as a program. It pauses before it **moves the machine** to G28 and G30
- RESTORE reads `settings.txt`. It skips settings the firmware doesn't have, and asks whether to continue if one is refused. grblHAL runs each startup line (`$N0=`, `$N1=`) once when it is restored

The **TOOL TABLE** tab shows the controller's tools with offsets, pockets and the active tool. Tap a tool to [change to it](#from-the-tool-table) or set its diameter.

## Camera

A live view with zoom and an adjustable crosshair. Measure the offset between camera and spindle once, then move between the two positions, or set the work zero under the crosshair.

## Options

- **Connection:** WebSocket, or serial with baud rate, data bits, stop bits and parity
- **3D view:** the travel is read from the controller (`$130`, `$131`, `$22`, `$23`) when homing is on. Typed values override it on this device
- **Colours:** change or reset each one
- **Tab locks:** lock tabs to prevent accidental access

These, and the tile layout, are saved in the browser.

## Keyboard shortcuts

The same keys as ioSender. They do nothing when their button is off.

| Key | Action |
|---|---|
| Space | HOLD * |
| Alt+R / Alt+S | RUN / STOP |
| Ctrl+H / Ctrl+U | HOME / UNLOCK |
| Ctrl+Shift+R | RESET |
| Ctrl+Shift+X, Y or Z | Zero that axis * |
| Ctrl+Shift+0 | Zero all axes * |
| F1 to F8 | Run that macro, except F5, which reloads the page |
| Ctrl + / Ctrl - | Feed override by 10%, with Shift by 1% |
| Arrow keys / Page Up, Page Down | Jog X and Y / Z, until released |
| Number pad 4 / 6 | Smaller / larger jog steps |
| Number pad 2 / 8 | Lower / higher jog feed |

\* Not while typing in a field.

## Development

There is nothing to install. Clone the repository, open its `flexisender.html` and edit the source files:

| Path | What it holds |
|---|---|
| `flexisender.html` | The page layout, and the list of files to load |
| `css/`, `js/` | Styles, and the program by feature |
| `lib/` | Three.js r128 and the fonts. Not to be edited |
| `probing-scripts/` | The default probing scripts |
| `tools/join.py` | Joins everything into `dist/flexisender.html` |

- A new file needs its tag in `flexisender.html`. Scripts run in that order and share their names, so while loading, a file can only use those above it
- Each pull request gets a joined page to try, under **Artifacts** in the summary of its **Publish** check
- Merging to `main` publishes the page. This needs **Settings > Pages > Source** set to **GitHub Actions**

## License

MIT
