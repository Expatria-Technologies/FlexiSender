// ═══════════════════════════════════════════════
// COMMANDS — sending from the buttons, reset, homing and work zero
// ═══════════════════════════════════════════════
// sendCmd: for UI-triggered commands (macros, jog, console input).
// Goes through the same byte-tracking path as job lines so the RX
// buffer is never overflowed, but these are only issued when NOT running
// a job (or for safe real-time-style commands like $I, $X, $H).
// Returns whether the command was sent. done: see cmdSend().
function sendCmd(cmd, done) {
  if (!connected) { log('err', 'Not connected'); return false; }
  // A manual tool change needs jogging and touch-off, so those go through
  if (controllerBusy() && !tcManual()) { log('err', controllerBusy() + '. Not sent: ' + cmd); return false; }
  if (tcManual() && tcIsMove(cmd)) { log('err', 'Only jogging can move the machine during a tool change. Not sent: ' + cmd); return false; }
  cmdSend(cmd, done);
  log('tx', cmd);
  return true;
}

function sendReset() {
  if (!connected) return;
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
function goToXY0()     { sendCmd('G0 X0 Y0'); }

// P0 means the active WCS, so the controller picks the right one even when a
// program or a console command has just changed it.
function zeroAxis(axis) { sendCmd('G10 L20 P0 ' + axis + '0'); }

function setWCS(code) {
  sendCmd(code);
  log('info', 'WCS set to ' + code);
}
