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
  if (jobRefuses(cmd)) return false;
  if (textProblem(cmd)) { log('err', textProblem(cmd) + '. Not sent: ' + cmd); return false; }
  cmd = textPlain(cmd);
  if (tcManual() && tcIsMove(cmd)) { log('err', 'Only jogging can move the machine during a tool change. Not sent: ' + cmd); return false; }
  // After an error, grblHAL refuses G-code until it gets an empty line. A manual tool change sends its own
  // (with a callback, so that the settings and tool table readers don't take its ok for theirs)
  if (gcodeLocked && !tcManual()) cmdSend('', () => {}, { quiet: true });
  cmdSend(cmd, done);
  log('tx', cmd);
  return true;
}

// True while a job runs or the controller is busy. what: the command or action, for the console.
// A manual tool change needs jogging and touch-off, so those go through
function jobRefuses(what) {
  const busy = controllerBusy() || (running ? 'A job is running' : '');
  if (!busy || tcManual()) return false;
  log('err', busy + '. Not sent: ' + what);
  return true;
}

function sendReset() {
  if (!connected) return;
  stopping = false;
  rtSend('\x18');
  dropWork();
  log('info', 'Soft reset');
  updateRunButtons();
}

function unlockAlarm() { sendCmd('$X'); }
function sendHome()    { sendCmd('$H'); }

// HOME is green while the controller reports all of its homing axes as homed,
// and an axis letter on the position tile while that axis is homed
function showHomed(state) {
  const homed = !!tcHomed && tcHomed.all && state !== 'Home', btn = document.getElementById('btnHome');
  btn.classList.toggle('success', homed);
  btn.title = homed ? 'The machine is homed' : '';
  // The mask tells which axes are homed. Without it only all of them together are known
  'XYZ'.split('').forEach((a, n) => {
    const on = !!tcHomed && state !== 'Home' && (tcHomed.mask === null ? tcHomed.all : !!(tcHomed.mask & 1 << n));
    document.getElementById('axCard-' + a).classList.toggle('homed', on);
  });
}
function goToXY0()     { sendCmd('G90 G0 X0 Y0'); }

// P0 means the active WCS, so the controller picks the right one even when a
// program or a console command has just changed it.
function zeroAxis(axis) { sendCmd('G10 L20 P0 ' + axis + '0'); }
function zeroXY()       { sendCmd('G10 L20 P0 X0 Y0'); }
function zeroAll()      { sendCmd('G10 L20 P0 ' + controllerAxes.map(a => a + '0').join(' ')); }

// ── Typing a position ─────────────────────────────────────────────────────────
// A tap on a position turns it into a field. Enter makes it the position of that axis in the active WCS
function droEdit(axis) {
  const shown = document.getElementById('dro' + axis), input = document.getElementById('droEdit' + axis);
  if (!connected || jobRefuses('Position')) return;
  input.value = shown.textContent;
  shown.style.display = 'none'; input.style.display = 'block';
  input.focus(); input.select();
}

function droEditEnd(axis) {
  document.getElementById('dro' + axis).style.display = '';
  document.getElementById('droEdit' + axis).style.display = 'none';
}

function droEditKey(evt, axis) {
  if (evt.key === 'Escape') { evt.target.blur(); return; }
  if (evt.key !== 'Enter') return;
  const value = parseFloat(evt.target.value);
  if (!Number.isFinite(value)) return;
  sendCmd(`G10 L20 P0 ${axis}${value} G21`);   // the display is in mm, and a program can leave the controller in inches
  evt.target.blur();
}

// The WCS lists on the position tile and the PROBING tab always show the same one
const wcsLists = document.querySelectorAll('.wcs-list');
function wcsShow(name) { wcsLists.forEach(list => { list.value = name || 'G54'; }); }

// Returns whether it was sent. When it is refused, here or by the controller (which calls failed),
// the lists go back to the active WCS
function setWCS(code, failed) {
  const sent = sendCmd(code, raw => {
    if (raw === 'ok') return;
    wcsShow(wcsActive);
    if (failed) failed(raw);
  });
  wcsShow(sent ? code : wcsActive);
  if (sent) log('info', 'WCS set to ' + code);
  return sent;
}

// The arrow keys choose a WCS while the list has the focus, so give it up after a click or tap.
// Otherwise the next arrow key would change the WCS instead of jogging.
wcsLists.forEach(list => {
  let clicked = false;
  list.addEventListener('pointerdown', () => { clicked = true; });
  list.addEventListener('keydown', () => { clicked = false; });
  list.addEventListener('change', () => { if (clicked) list.blur(); });
});
