// ═══════════════════════════════════════════════
// COMMANDS — sending from the buttons, reset, homing and work zero
// ═══════════════════════════════════════════════
// sendCmd: for UI-triggered commands (macros, jog, console input).
// Goes through the same byte-tracking path as job lines so the RX
// buffer is never overflowed. Refused while a job runs, because the command
// would land between the lines of the program.
// Returns whether the command was sent. done: see cmdSend().
function sendCmd(cmd, done) {
  if (!connected) { log('err', 'Not connected'); return false; }
  // A manual tool change needs jogging and touch-off, so those go through
  if (controllerBusy() && !tcManual()) { log('err', controllerBusy() + '. Not sent: ' + cmd); return false; }
  if (tcManual() && tcIsMove(cmd)) { log('err', 'Only jogging can move the machine during a tool change. Not sent: ' + cmd); return false; }
  if (jobRefuses(cmd)) return false;
  // After an error, grblHAL refuses G-code until it gets an empty line. A manual tool change sends its own
  // (with a callback, so that the settings and tool table readers don't take its ok for theirs)
  if (gcodeLocked && !tcManual()) cmdSend('', () => {}, { quiet: true });
  cmdSend(cmd, done);
  log('tx', cmd);
  return true;
}

// True when a job is running. what: the command or action, for the console
function jobRefuses(what) {
  if (!running || tcManual()) return false;
  log('err', (controllerBusy() || 'A job is running') + '. Not sent: ' + what);
  return true;
}

function sendReset() {
  if (!connected) return;
  stopping = null;
  rtSend('\x18');
  running = false; paused = false;
  rxInFlight = 0; sentQueue.length = 0; lineHead = 0;
  macEnd('was stopped');
  probeAbort('Stopped');
  tcOnStop();
  log('info', 'Soft reset');
  updateRunButtons();
}

function unlockAlarm() { sendCmd('$X'); }
function sendHome()    { sendCmd('$H'); }

// HOME is green while the controller reports all of its homing axes as homed
function showHomed(state) {
  const homed = !!tcHomed && tcHomed.all && state !== 'Home', btn = document.getElementById('btnHome');
  btn.classList.toggle('success', homed);
  btn.title = homed ? 'The machine is homed' : '';
}
function goToXY0()     { sendCmd('G0 X0 Y0'); }

// P0 means the active WCS, so the controller picks the right one even when a
// program or a console command has just changed it.
function zeroAxis(axis) { sendCmd('G10 L20 P0 ' + axis + '0'); }

function setWCS(code) {
  if (!sendCmd(code)) { document.getElementById('wcsSelect').value = wcsActive; return; }
  log('info', 'WCS set to ' + code);
}

// The arrow keys choose a WCS while the list has the focus, so give it up after a click or tap.
// Otherwise the next arrow key would change the WCS instead of jogging.
{
  const list = document.getElementById('wcsSelect');
  let clicked = false;
  list.addEventListener('pointerdown', () => { clicked = true; });
  list.addEventListener('keydown', () => { clicked = false; });
  list.addEventListener('change', () => { if (clicked) list.blur(); });
}
