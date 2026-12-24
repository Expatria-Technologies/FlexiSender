// ═══════════════════════════════════════════════
// JOB CONTROL — character-counting pump
// ═══════════════════════════════════════════════
function startJob(checked) {
  if (!connected) { log('err', 'Not connected'); return; }
  if (busyWithoutJob()) { macResume(); return; }
  if (gcodeLines.length === 0) { log('err', 'No file loaded'); return; }
  if (!running && controllerBusy()) { log('err', controllerBusy()); return; }
  if (running && !paused) return;
  if (!running && !checked && gcodeLines.some(tcIsChange)) { tcCheckJob(); return; }
  if (paused) {
    paused = false;
    rtSend('~');
    log('info', 'Resumed');
    updateRunButtons();
    return;
  }
  running = true; paused = false;
  tcClear();
  lineHead = 0; rxInFlight = 0; sentQueue.length = 0; segmentIndex = 0;
  esPhase = 'idle';   // ensure settings load can't intercept job oks
  updateRunButtons();
  log('info', 'Starting job: ' + gcodeLines.length + ' lines  (RX buffer: ' + RX_BUFFER_SIZE + ' bytes)');
  pumpQueue();
}

function stripComment(line) { return line.replace(/\(.*?\)/g, '').replace(/;.*/, '').trim(); }

function pumpQueue() {
  if (!running || paused || tcGate || tcManual()) return;
  try { _pumpQueue(); } catch(e) { log('err', 'pumpQueue: ' + e.message); running = false; updateRunButtons(); }
}

function _pumpQueue() {
  const hwm = RX_BUFFER_SIZE - 1;

  while (lineHead < gcodeLines.length) {
    const raw = gcodeLines[lineHead];
    const stripped = stripComment(raw).trim().toUpperCase();

    // Skip blank/comment-only lines completely — don't send them and don't
    // add them to sentQueue. GrblHAL behaviour on empty lines varies by firmware
    // version; skipping is safest and matches what IOSender does.
    if (!stripped) { lineHead++; continue; }

    // Dry-run: how many bytes would this cost? (cmdSend appends exactly one '\n')
    const wouldCost = byteLen(stripped + '\n');

    // Would this overflow the RX buffer? Wait for the next 'ok' to free space.
    if (rxInFlight + wouldCost > hwm) break;

    // Send — cmdSend appends '\n' exactly once.
    cmdSend(stripped, null, { job: true, note: raw });
    log('tx', stripped);
    lineHead++;
    updateProgress(lineHead, gcodeLines.length);

    // Nothing may follow M6 until the tool change is over. grblHAL reads new
    // commands before the lines it already holds, and a jog cancel drops them.
    if (tcGate) return;
  }

  // Job complete when all lines sent AND all oks received
  if (lineHead >= gcodeLines.length && sentQueue.length === 0 && running) {
    running = false;
    log('info', '✓ Job complete');
    updateRunButtons();
    tcOnJobEnd();
  }
}

function pauseJob() {
  if (busyWithoutJob()) { macHold(); return; }
  if (!running) return;
  paused = !paused;
  rtSend(paused ? '!' : '~');
  log('info', paused ? 'Feed hold sent' : 'Cycle resume sent');
  updateRunButtons();
}

function stopJob() {
  if (busyWithoutJob()) { macStop(); return; }
  if (!running && !paused) return;
  running = false; paused = false;
  rtSend('!');
  setTimeout(() => rtSend('\x18'), 150);
  rxInFlight = 0; sentQueue.length = 0; lineHead = 0;
  tcOnStop();
  log('info', 'Job stopped — soft reset sent');
  updateRunButtons();
}

// True while the controller works on something that is not being streamed: a macro,
// a file from the card, or moves left in its buffer after the last line was sent.
// HOLD and STOP have to work then too.
function busyWithoutJob() {
  return connected && !running && (!!macRun || macSdActive || /^(RUN|HOLD)/.test(document.getElementById('stateText').textContent));
}

function updateRunButtons() {
  ['btnStart'].forEach(id => { document.getElementById(id).disabled = running && !paused || tcManual(); });
  ['btnPause'].forEach(id => { document.getElementById(id).disabled = !running || tcManual(); });
  ['btnStop'].forEach(id => { document.getElementById(id).disabled = !running && !paused; });

  if (busyWithoutJob()) {
    document.getElementById('btnStart').disabled = !macHeld();
    document.getElementById('btnPause').disabled = tcManual();
    document.getElementById('btnStop').disabled = false;
  }
}
