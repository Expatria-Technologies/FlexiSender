// ═══════════════════════════════════════════════
// SCREEN WAKE LOCK — keeps the screen on while the machine works or waits
// ═══════════════════════════════════════════════
let wakeLock = null;         // the browser's lock while it is held
let wakeAsking = false;
let wakeProblem = '';        // why the screen may sleep during this run
let wakeLogged = '', wakeDismissed = false;

// Hold, Door and Tool count too: the job is waiting for the operator. The flags
// cover moments that read Idle, such as a dwell or the gap between two probe moves.
function wakeNeeded() {
  if (!connected) return false;
  const state = macState().split(':')[0];
  return running || !!macRun || macSdActive || probeBusy() || ['RUN', 'HOLD', 'DOOR', 'TOOL', 'HOME'].includes(state);
}

// Takes or releases the lock to match what the machine is doing. Called on every status report
async function wakeSync() {
  if (wakeAsking) return;
  if (!wakeNeeded()) {
    if (wakeLock) wakeLock.release().catch(() => {});
    wakeLock = null;
    wakeSetProblem('');
    return;
  }
  // A hidden page can't hold the lock. It is taken again when the page is back
  if (wakeLock || wakeProblem || document.hidden) return;
  if (!navigator.wakeLock) {
    wakeSetProblem(window.isSecureContext
      ? 'this browser has no way to keep it on.'
      : 'browsers only keep it on for pages opened over https or from localhost.');
    return;
  }
  wakeAsking = true;
  try {
    const lock = await navigator.wakeLock.request('screen');
    wakeLock = lock;
    // The browser drops the lock when the page is hidden or the battery is low
    lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
    if (lock.released) wakeLock = null;
  } catch(e) {
    if (!document.hidden) wakeSetProblem('the browser refused to keep it on. Battery saver can cause this.');
  }
  wakeAsking = false;
}

function wakeSetProblem(reason) {
  if (reason === wakeProblem) return;
  wakeProblem = reason;
  const text = 'The screen may turn off during this job: ' + reason + ' Turn off sleep in the device settings.';
  if (reason) document.getElementById('wakeText').textContent = text;
  document.getElementById('wakeNotice').classList.toggle('show', !!reason && !wakeDismissed);
  if (reason && reason !== wakeLogged) { wakeLogged = reason; log('err', text); }
}

function wakeDismiss() {
  wakeDismissed = true;      // until the page is loaded again
  document.getElementById('wakeNotice').classList.remove('show');
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  wakeSetProblem('');        // ask again, the reason may be gone
  wakeSync();
});
