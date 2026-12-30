# FlexiSender

A browser-based GrblHAL sender with a live 3D toolpath visualizer, published as a single self-contained HTML file. No installation, no server, no dependencies - open it and connect.  

[FlexiSender](https://expatria-technologies.github.io/FlexiSender/flexisender.html)

![FlexiSender screenshot](screenshot.png)

---

## Features

### Connection
- Connects to GrblHAL controllers over WebSocket (`ws://host:port`) or USB serial (Web Serial, in Chrome and Edge only), with baud rate, data bits, stop bits and parity set on the **OPTIONS** tab
- Connecting never resets the controller. A program that is already running goes on, and FlexiSender reads the setup when the machine rests
- Auto-detects controller capabilities via `$I+` on connect - axis count, RX buffer size, available features
- Parses `[OPT:]` to configure the streaming engine for your specific firmware build
- The **HOME** button is green while the controller reports the machine as homed

### Streaming Engine
FlexiSender uses **IOSender-compatible character-counting (aggressive) buffering** - the same method used by IOSender's "Aggressive Buffering" mode. Rather than waiting for one `ok` before sending the next line, it tracks the exact byte occupancy of the controller's RX buffer and keeps it saturated at all times. This eliminates planner starvation on fast or short-move programs.

- Byte-accurate RX buffer tracking using a FIFO send queue
- Auto-detects buffer size from `[OPT:]` - works with 128B, 256B, or larger buffers
- Real-time commands (`?`, `!`, `~`, `\x18`, `\x19`) bypass the buffer and are never counted
- Stream halts on error with the offending line clearly identified in the console
- A program ends at its first `M2` or `M30`, or at the closing `%`. Lines after that are not sent
- A `(MSG,text)` comment in the program shows its text in a notice, for example `(MSG,Flip the part)` before an `M0`. RUN closes it
- **RUN** doesn't start a program in an alarm or while the machine jogs
- When the controller doesn't answer for 5 seconds, a notice says so
- The browser asks before it closes the page during a streamed job or a file transfer
- When a job stops on an error, a notice names the line, and FlexiSender turns the spindle and coolant off with `M5 M9`. That happens after the moves the controller had already planned, so the spindle stops where the tool ends up
- **HOLD** only holds. **RUN** resumes, also at an `M0` in the program and after the safety door was closed again. A cycle start button on the machine does the same
- **STOP** sends grblHAL's stop character (`0x19`) and nothing else. grblHAL slows the machine down, drops the rest of the program and turns the spindle and coolant off. The position, homing and work coordinate system are kept. It can't end homing, where you need **RESET**, and it clears most alarms, as **UNLOCK** does. All STOP buttons do the same: jobs, SD card programs, macros, jogging, probing and tool changes. **RESET** (`0x18`) is immediate and loses the position while the machine moves
- **RUN**, **HOLD** and **STOP** can always be sent while connected. A dimmed button has nothing to do at that moment, but the controller still gets it. On hold, HOLD is solid yellow and RUN solid green. HOLD also holds an idle machine, until RUN. Only during a manual tool change is RUN off: the buttons of the tool change panel send the cycle start then
- Accented letters and symbols such as `€` contain bytes that grblHAL takes as real-time commands, for example a hold. In G-code and messages they are sent as plain letters (`é` as `e`) or left out, and `!`, `?` and `~` are left out of messages. A setting, file name or other `$` command that contains them is refused with a message instead
- While a job runs, streamed or from the SD card, everything that would send a command into it is refused: the console, jogging, zero, WCS, XY0, home, frame, spindle and controller settings. Overrides, flood and mist, HOLD, STOP and RESET work, and so does what a manual tool change needs. Another file can't be opened until the job ends

### Screen Size
- In the toolbar, RUN, HOLD and STOP are large icons without a word: a triangle, two bars and a square
- The toolbar fits on one line down to 1080 px wide, a 1080p screen turned to portrait at 100% scaling. Below 1280 px it leaves out the connection text, and the dot and the **CONNECT** button show the state. On a narrower screen the buttons use a second line

### Controls at the Machine
- The **cycle start** button on the machine starts the loaded program when the machine is idle and the RUN page is open. On hold it resumes, as RUN does
- While a **pendant** is in control (MPG mode), the controller takes no commands from FlexiSender, and a notice says so. RUN, HOLD, STOP and RESET still work over the network and native USB. On a board whose USB port goes through a serial chip, grblHAL switches the whole port off, so they do nothing there

### Keyboard Shortcuts
The same keys as in ioSender. They do nothing when their button is off. A dimmed RUN, HOLD or STOP still works.

| Key | Action |
|---|---|
| Space | HOLD (not while typing in a field) |
| Alt+R / Alt+S | RUN / STOP |
| Ctrl+H | HOME |
| Ctrl+U | UNLOCK |
| Ctrl+Shift+R | RESET |
| Ctrl+Shift+X, Y or Z | Zero that axis (not while typing in a field) |
| Ctrl+Shift+0 | Zero all axes (not while typing in a field) |
| F1 to F8 | Run that macro. F5 is left out, because it reloads the page |
| Ctrl + / Ctrl - | Feed override up or down by 10%, with Shift by 1% |
| Arrow keys, Page Up, Page Down | Jog |
| 4 / 6 on the number pad | Smaller / larger jog steps |
| 2 / 8 on the number pad | Lower / higher jog feed |

### Start From Line
**START FROM LINE** above the 3D view starts the loaded program at a line you choose, for example after a broken bit or a stopped job.

1. **Pick the line.** Type its number in the file, tap it in the list, or step with the arrows. A white ring in the 3D view shows where the program is before that line. After a stopped job, the panel opens at the line grblHAL last reported. grblHAL only reports lines that have N numbers in the file. Without them it opens at the last line the controller had read, which is later than where the cut ended, so go back to the right line
2. **Position the spindle.** Jog above that point, within 10 mm in X and Y. The panel shows the distance
3. **START.** FlexiSender restores the work offset, units, plane, feed, spindle, coolant and tool length offset that the program has at that line. The spindle starts where it is, X and Y are corrected at that height, Z is fed down at the entry feed, and the program continues

- **Changing the bit:** FlexiSender doesn't change it for you. If the panel says that another tool is loaded, send for example `T3 M6` in the console. For a new bit with the same number, set its length first by zeroing Z again, or with `$TCREMEASURE` on an ATC
- **START stays off** when the state at the line can't be told from the file (after `G10`, `G92`, macros, expressions, or an incremental move from an unknown position), when another work offset is active, when Z is below the resume point, and in laser or lathe mode
- **Rotary axes** turn to their position at the height where you left the spindle, after X and Y
- **Tested on the grblHAL simulator only.** Try your first restart in the air

### Screen Stays On During Jobs
The screen is kept on while the machine runs, is on hold, or waits for a tool change or a door. This covers streamed jobs, SD card runs, macros, probing and homing. Once the machine is done, the screen can sleep again.

- Browsers only allow this for pages opened over `https://` or from `localhost`. If it isn't available, FlexiSender says so when a job starts. Turn off sleep in the device settings in that case
- It works only while FlexiSender is the page on screen. Keep it there during a streamed job

### Run Page Modules
The RUN page is built from floating module tiles laid over the 3D viewport. Turn each module on or off on the **MODULES** tab and pick its size (normal, large, XL, XXL). On the RUN page, drag a tile by its title bar to move it. Drag an edge or corner to resize it. The size presets set the text size, and picking one undoes a dragged size. Tiles stay inside the 3D viewer. A tile dragged close to an edge of the viewer or to another tile snaps to it and stays there when the window is resized. Tiles never cover each other: when the viewer is too small for all of them, the ones moved longest ago fold down to their title bar, and a click on the title bar opens a folded tile. Click the padlock next to the file name to lock every tile in place. **MACROS** and **TOOL TABLE** beside it open and close those two modules, also while the tiles are locked. They are lit while the module is open. When there is no room for the module, another one folds down to make way for it. The layout is saved in the browser.

| Module | What it shows |
|---|---|
| Machine Position | Work (WCS) position for each axis, with machine position underneath, a G54–G59.3 selector, the current tool number (0 is no tool), zero buttons for one axis, XY or all axes, machine state and feed/spindle readouts. An axis letter is green while that axis is homed. LEDs show the limit switch of each axis, the probe (next to the WCS) and the toolsetter (next to the tool number) |
| Jogging | XY pad and Z buttons, separate XY and Z step sizes, jog feed rate up to the machine's maximum (`$110` to `$112`), and an optional hold-to-jog mode: a button then jogs until you release it, whatever the step size. Hold Shift with a button or key to jog at the maximum speed, as fast as `G0`. Always in mm, also after an inch program. The arrow keys jog X and Y, Page Up and Page Down jog Z, until the key is released. Two keys together jog diagonally, and Ctrl with an arrow key jogs one step. With soft limits on, a jog stops at the end of the travel |
| Overrides | Feed, rapid and spindle override sliders. Feed and spindle go from 10% to 200%, which is grblHAL's range |
| Spindle / Coolant | CW / CCW / OFF, RPM entry, flood and mist. Flood and mist are sent as overrides, so they also work while the machine runs or is on hold. On hold, OFF stops the spindle, and CW, CCW or RUN start it again as it was. All of the buttons light up from what the controller reports, also when a program or the console changed it. After a hold, grblHAL can put them back to what they were before it. grblHAL ignores them while jogging, homing or in an alarm |
| Macros | A button for each macro on the SD card (see [Macros Tab](#macros-tab)) |
| Console | TX/RX log, manual G-code entry with history (↑/↓), and adjustable line count |
| Tool Table | Tool offsets, pockets and the active tool. Tap a tool to change to it or to set its diameter |
| Program Limits | Min, max and span of X, Y and Z in the loaded program, plus **FRAME**, which traces the XY extents at the feed rate you set. It never moves Z, so raise the tool first. In a program that uses several WCSs, the limits cover all its parts where they sit on the machine, measured from the zero of the first WCS it uses, and FRAME goes around them all. FRAME also goes to the right place if the program selects a WCS that isn't active |

The **⌨** button at the right of the tab bar opens a touch keyboard on any tab. It types into the focused text or number field. With no field focused, it sends console commands and shows the controller's reply, also when the Console module is off. Tap an earlier command above the keys, or in the console log, to put it back in the line and send it again.

The position display always shows work coordinates in the active WCS. Tap a position to type another value for it, in mm, and press Enter. The zero buttons, on the position display and on the camera tab, also apply to the active WCS. FlexiSender tracks the controller's `WCO:` offset, so it shows the correct values whether `$10` reports machine or work position. It also follows a rotated WCS (`G10 L2 P1 R5`) if the firmware reports the rotation as `WCR:`. grblHAL's own releases don't do that yet, and the position is wrong there while a WCS is rotated.

The signal LEDs show what the controller reports: yellow (limit switches) or white (probe and toolsetter) is on, grey is off. An empty ring means that the controller doesn't report that signal. The toolsetter LED needs a toolsetter input of its own, and grblHAL build 20261008 or later to show it while the toolsetter isn't the selected probe. If the probe and toolsetter share one input, both show on the probe LED.

Everything is shown in mm. If the controller reports in inches (`$13` = 1), FlexiSender converts it.

### SD Card
- **Open** loads a file into the sender. Dropping a file on the RUN page does the same
- **Upload & Open** loads a file into the sender and uploads it to the controller's SD card with YMODEM, over the open network or USB connection. The firmware needs `SDCARD_ENABLE` 2
- The SD panel lists the programs on the card over the same connection, and runs one with `$F=` (untested on hardware)

### 3D Toolpath Visualizer
- **Cyan** = cutting moves (G1), **red** = rapids (G0), **green** = executed path
- Canned drilling cycles (G81–G89) are drawn as real moves: rapid to the R plane, feed to Z depth, then retract to R (G99) or the initial Z (G98). Peck cycles are drawn as a single plunge, and boring cycles (G85/G89) retract at feed. After holes with G99, a G98 in the same cycle stays at the R plane, because grblHAL retracts to the height before that hole
- The grid and outline are the machine's travel in machine coordinates. The toolpath is drawn where the active work offset puts it (G54 to G59.3, G92 and tool length), so you can see if the job fits. It moves when you zero an axis or change the WCS. A program that switches between WCSs has each section at its own offset. This is only right once the machine is homed
- A marker with its name shows the zero of each WCS the program uses, and of the active WCS, which is green. WCSs with the same zero share one marker
- The height is drawn from the program's work zero, so the job sits on the grid. The Z travel is not shown
- Animated tool marker tracks the live machine position from status reports, which FlexiSender asks for 5 times a second, like ioSender. With a separate toolsetter input, one of the 5 is a full report
- Orbit (left-drag), pan (right-drag), zoom (scroll)
- ISO / TOP / FRONT / SIDE preset views, plus **FIT** to auto-frame the loaded file
- Toolpath parsed directly in the browser - no server-side processing

### Settings: GrblHAL Tab
FlexiSender implements GrblHAL's native settings enumeration protocol, exactly as IOSender does.

On clicking **READ FROM CONTROLLER**, it runs a three-phase load:
1. `$EG` - fetches the full hierarchical settings group tree
2. `$ESH` + `$ES` - fetches all setting definitions with names, units, datatypes, format strings, and full descriptions in a single burst
3. `$$` - fetches all current values

Settings are rendered with **correct widgets per datatype**:
- Boolean → ON / OFF toggle
- Bitfield → labeled checkboxes (one per bit, `N/A` entries skipped)
- Exclusive bitfield → checkboxes where bit 0 enables the rest
- Radio buttons → exclusive option select
- Axis mask → per-axis checkboxes, sized to your machine's actual axis count
- Integer / Decimal → numeric input with range shown
- String / Password / IPv4 → appropriate input type

Descriptions support `\n` newlines as GrblHAL encodes them - multi-line descriptions render properly. Dirty settings are highlighted in yellow. Write individually or batch-write all changes at once.

**BACKUP** and **RESTORE** work as in ioSender, with the same files, so a backup made in one can be restored in the other:
- **BACKUP** saves two files to the browser's download folder. The browser may ask once whether the page may download several files. `settings.txt` has all settings, the startup lines and the controller's name (`$I=`). `offsets.nc` has the work offsets, the G28 and G30 positions, and the tool offsets if the firmware has a tool table
- **RESTORE** asks for a `.txt` file and sends its settings one at a time, homing (`$22`) first. If the controller refuses one, FlexiSender shows why and asks whether to continue. Settings that the firmware doesn't have are skipped and counted
- To restore the offsets, open `offsets.nc` as a program and run it. It pauses before it **moves the machine** to the G28 and G30 positions, so home first
- `settings.txt` contains network passwords as plain text, if the firmware has any
- grblHAL runs a startup line (`$N0=`, `$N1=`) once when it is stored, also during a restore

### Tool Table and Camera Tabs
- **TOOL TABLE**: the controller's tool library with offsets, pockets and the active tool. It says so if the controller has no tool table
  - Tap a tool, here or in the Tool Table module, to open its buttons. One tap never moves the machine
  - **CHANGE TO T5** sends `T5 M6`, so the change goes as described under Tool Changes. The machine has to be idle with the spindle stopped, and homed if the tool change needs it
  - **ALREADY IN SPINDLE** tells the controller which tool is loaded (`M61`), and uses the length stored for it (`G43 H`). Nothing moves. **SPINDLE IS EMPTY** does the same for no tool
  - **UNLOAD** (`T0 M6`), for the tool in use, puts it away with an ATC. Without an ATC grblHAL would ask to touch off the missing tool, so there is only **SPINDLE IS EMPTY**
  - **Diameter** changes the tool's diameter in the controller's tool table, always in mm. Its offsets stay as they are
  - Without a tool table, type a tool number to get the same buttons
- **CAMERA**: a live camera view with a configurable crosshair, camera-to-spindle offset measurement, moves between the camera and spindle positions, and zeroing the WCS under the camera

### Tool Changes
FlexiSender follows grblHAL's own tool change. It stops sending at `M6`, opens a panel that stays visible on every tab, and carries on when the controller reports that the change is over. The settings are read from the controller:

- **`$341` = 0, Normal**: fit the tool, zero Z if its length is different, continue. grblHAL does not stop the spindle in this mode, so the panel warns if it is on
- **`$341` = 1, Manual touch off** and **2, Manual touch off @ G59.3**: jog, then **TOUCH OFF** (`$TPW`) or **ZERO Z**. **CONTINUE** unlocks after either one. Without a tool length reference the panel offers **USE AS REFERENCE** (`$TLR`) instead of touch-off
- **`$341` = 3, Automatic touch off @ G59.3**: fit the tool and continue. grblHAL measures it
- **`$341` = 4, Ignore M6**: no tool change. You get a warning before the job starts
- The option to change the tool at G30 (`$346`) is supported in modes 1 and 2
- **FlexiHAL ATC** ([flexihal_atc](https://github.com/Expatria-Technologies/flexihal_atc)): the macros run the change and the panel shows their messages. The position keeps updating. Jogging and commands are blocked until the change is over, because grblHAL would carry them out afterwards. Tools loaded by hand get a **CONTINUE** button. Use a `tc.macro` that stops the spindle (`M5 M9`, in the plugin's main branch since December 2026). With an older one the panel warns that the spindle is on. The spindle stays off after the change, so the program needs its own `M3` after `M6`
- Programs started from the SD card get the same panels
- **SD card with an ATC:** in the grblHAL build tested (20261215), stopping an SD card program or macro while its tool change macro runs can crash the controller or leave it deaf to commands until it is switched off and on. FlexiSender tells you when that has happened. Programs sent from FlexiSender don't have this problem
- Before a job that uses `M6` starts, FlexiSender warns if the machine is not homed or has no tool length reference
- With the `$341` modes, `M6` has to be in the program itself. grblHAL can't pause for it inside a macro
- **Tested on the grblHAL simulator only.** The ATC part was tested with the plugin and its test macros, without a carousel, drawbar or toolsetter. Try your first tool changes in the air

### Probing Tab
Touch probe routines laid out like [Probe Basic](https://github.com/kcjengr/probe_basic): outside and inside corners, single edges, bosses and pockets, ridges and valleys, edge angle (alone or combined with a corner) and probe calibration. Pick a routine, start with the tip where the green dot is, and choose whether to set the work zero or only measure.

The routines are grblHAL macros (`probe_*.macro`) that run on the controller. Install them once on the **SCRIPTS** page, where you can also edit them and upload your changes. The script text ships inside `flexisender.html`, so **LOAD DEFAULT** always brings the original back.

- Needs grblHAL build 20241116 or later with `NGC_EXPRESSIONS_ENABLE`, and an SD card or littlefs as the root file system
- Uploads use YMODEM over the open WebSocket or USB connection, so nothing else has to run on the computer. The firmware needs `SDCARD_ENABLE` set to 2 (`YM` in the `[NEWOPT:]` line of `$I+`). Without it, use **SAVE A COPY** and put the scripts on the card yourself
- Every upload is read back and compared. If an upload is interrupted, the script on the controller may be left empty and has to be uploaded again
- Edge angles are measured and shown, but the work coordinates are not rotated to follow the stock. That option is off until WCS rotation has been tested on a real machine
- **Probe input** shows whether the probe is triggered, as the controller reports it. It shows **Probe disconnected** when grblHAL reports that, which needs a probe disconnected input or the `0xA4` real-time command. Without those, grblHAL always takes the probe as connected
- Distances and feed rates are in mm
- Parameters are passed in `#3013`–`#3032`, with Probe Basic's numbers where it has the same setting
- **Try new or edited scripts in the air first, with a hand on the stop button.** The scripts have been tested on the grblHAL simulator, but not yet on a real machine

### Macros Tab
Up to eight simple macros, such as a spindle warm-up, kept as files on the controller's SD card (`button1.macro` to `button8.macro`). Each one on the card gets a button in the **Macros** module on the RUN page. Write or change them on the **MACROS** tab and upload them from there.

- The first line sets the name on the button: `(TITLE: Spindle warm-up)`
- FlexiSender reads the macros from the card once the machine is idle after connecting. Use **REFRESH** after changing the card another way
- **HOLD**, **RUN** (resume) and **STOP** work while a macro runs. They also work for files run from the SD panel, and while the last buffered moves of a job finish. Other commands are refused until the macro ends, and the macro buttons are off while anything else runs
- If a line fails, the macro stops there and the module shows the line number. The spindle and coolant stay as they were
- A macro needs no end line. `M30` works, but also stops the spindle and coolant and switches to G54. `M2` is refused, because it can make the controller wait to run the file again
- Uploads need the same firmware support as the probing scripts

### Machine Settings
Everything set on the left of the **PROBING** tab, calibration offset included, and the camera-to-spindle offset describe the machine. They are kept in `flexisender.json` on its SD card, so every device that connects uses the same values.

- FlexiSender reads the file when the machine is idle after connecting. Values that the card replaces on this device are listed in a notice, old and new, until you close it
- Changes are saved about two seconds after the last one, once the machine is idle. Changes made while it is busy or disconnected are saved later. If the card has a newer value for the same setting, the card wins
- The first time, FlexiSender asks before it creates the file. The **OPTIONS** tab shows whether the settings are saved
- An interrupted upload leaves the file empty. The device that was saving repeats it. Any other device keeps its own values, shows them and asks before it writes
- Without an SD card, the values stay in the browser. Saving needs the same firmware support as the probing scripts

### Options
- Connection type and settings (WebSocket or serial). The controller's address is remembered in the browser
- 3D viewport extents and grid, read from the controller's travel (`$130`, `$131`) and homing settings (`$22`, `$23`) when homing is on. Typed values override it on that device
- Colour theme editor, with reset per colour or for all
- Tab access control, to hide tabs from operators

---

## Usage

1. Download `flexisender.html`: right-click [this link](https://expatria-technologies.github.io/FlexiSender/flexisender.html) and choose **Save link as**. The `flexisender.html` in this repository is not the same file. It needs the folders next to it (see [Source Files](#source-files))
2. Double-click the downloaded file to open it in your browser. Everything it needs is inside that one file, so it works without internet
3. Enter your controller's WebSocket address and click **CONNECT**, or choose serial on the **OPTIONS** tab

The [hosted page](https://expatria-technologies.github.io/FlexiSender/flexisender.html) also works directly for USB serial, in Chrome or Edge. For WebSocket, use the downloaded file: the hosted page is `https://`, and browsers can block `ws://` connections from it.

---

## Source Files

FlexiSender is written as separate files, and GitHub joins them into the one `flexisender.html` that is published. There is nothing to install or build to work on it: clone the repository and open its `flexisender.html`, which loads the other files from the folders next to it.

| Path | What it holds |
|---|---|
| `flexisender.html` | The page layout, and the list of files to load |
| `css/` | Styles, by part of the page |
| `js/` | The program, by feature. `start.js` runs last |
| `lib/` | Three.js r128 for the 3D view, and the fonts. Not to be edited |
| `probing-scripts/` | The default text of each probing script |
| `tools/join.py` | Joins everything into one page |

- To add a file, add its tag to `flexisender.html`. The scripts run in that order and share their names, so a file can use another file's functions once the page has loaded, but while loading only those from files above it
- To make the joined page yourself, run `python3 tools/join.py`. It writes `dist/flexisender.html`
- Each pull request gets a joined page to try, under **Artifacts** in the summary of its **Publish** check
- Merging to `main` publishes the joined page. This needs **Settings > Pages > Source** set to **GitHub Actions**

---

## Requirements

- A GrblHAL controller with WebSocket or USB serial support
- Any modern browser (Chrome, Firefox, Edge, Safari). Serial needs Chrome or Edge.
- GrblHAL firmware build date ≥ 20210819 for full settings enumeration support

---

## License

MIT
