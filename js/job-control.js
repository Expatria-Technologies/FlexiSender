// ═══════════════════════════════════════════════
// JOB CONTROL — character-counting pump
// ═══════════════════════════════════════════════
let jobLead = [];            // lines to send before the program, when it starts from a line
let jobFix = null;           // { index, line }: a program line that needs words from earlier lines
let jobLast = null;          // last program line the controller answered, null once a job has finished
let jobEnding = false;       // every line was answered, and the last moves may still run
let jobWcs = null;           // the WCS that was active when the job started

// checked: the warnings before the job were seen. from: index of the line to start from, see slBegin()
function startJob(checked, from) {
  if (stopping) return;
  if (!connected) { log('err', 'Not connected'); return; }
  if (busyWithoutJob()) { macResume(); return; }
  if (gcodeLines.length === 0) { log('err', 'No file loaded'); return; }
  if (!running && controllerBusy()) { log('err', controllerBusy()); return; }
  // On HOLD, at an M0 in the program, or stopped by the safety door. An open door can't be resumed
  const held = running && (macHeld() || paused && !macDoorOpen());
  if (running && !held) return;
  if (!running && !checked && toolpathToolChanges.some(i => i >= (from || 0))) { tcCheckJob(from); return; }
  if (held) {
    paused = false;
    rtSend('~');
    log('info', 'Resumed');
    updateRunButtons();
    pumpQueue();   // the last answers may have come during the hold
    return;
  }
  const start = from === undefined ? { lead: [], fix: null } : slBegin(from);
  if (!start) return;
  jobLead = start.lead; jobFix = start.fix;
  jobLast = from ?? null; jobEnding = false; jobWcs = wcsActive;
  executedSetStart(from || 0);
  running = true; paused = false;
  jobErrorClose(); jobErrorStep = '';
  tcClear();
  lineHead = from || 0; rxInFlight = 0; sentQueue.length = 0; segmentIndex = 0;
  esPhase = 'idle';   // ensure settings load can't intercept job oks
  updateRunButtons();
  cmdSend('', null, { quiet: true });   // after an error, grblHAL refuses G-code until an empty line
  if (from !== undefined) log('info', 'Starting from line ' + gcodeLineNos[from]);
  log('info', 'Starting job: ' + (gcodeLines.length - lineHead) + ' lines  (RX buffer: ' + RX_BUFFER_SIZE + ' bytes)');
  pumpQueue();
}

function stripComment(line) { return line.replace(/\(.*?\)/g, '').replace(/;.*/, '').trim(); }

function pumpQueue() {
  if (!running || paused || tcGate || tcManual()) return;
  try { _pumpQueue(); } catch(e) { log('err', 'pumpQueue: ' + e.message); running = false; updateRunButtons(); }
}

function _pumpQueue() {
  const hwm = RX_BUFFER_SIZE - 1;

  while (jobLead.length || lineHead < gcodeLines.length) {
    const lead = jobLead.length > 0, note = gcodeLines[lineHead];
    const raw = lead ? jobLead[0] : jobFix && jobFix.index === lineHead ? jobFix.line : note;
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
    cmdSend(stripped, null, lead ? { job: true } : { job: true, note, at: lineHead });
    log('tx', stripped);
    if (lead) { jobLead.shift(); continue; }
    lineHead++;
    updateProgress(lineHead, gcodeLines.length);

    // Nothing may follow M6 until the tool change is over. grblHAL reads new
    // commands before the lines it already holds, and a jog cancel drops them.
    if (tcGate) return;
  }

  // Job complete when all lines sent AND all oks received
  if (lineHead >= gcodeLines.length && sentQueue.length === 0 && running) {
    running = false; jobEnding = true;
    log('info', '✓ Job complete');
    updateRunButtons();
    tcOnJobEnd();
  }
}

// Only ever holds, so that a second tap doesn't start the machine again. RUN resumes
function pauseJob() {
  if (stopping) return;
  if (busyWithoutJob()) { macHold(); return; }
  if (!running) return;
  paused = true; jobHoldSeen = false;
  rtSend('!');
  log('info', 'Feed hold sent');
  updateRunButtons();
}

// A cycle start button on the machine ends a hold too. The controller then says so in its state
let jobHoldSeen = false;     // it reported the hold since HOLD was pressed

function jobOnState(state) {
  if (!paused) return;
  if (/^(Hold|Door)/.test(state)) { jobHoldSeen = true; return; }
  if (!jobHoldSeen || !/^(Run|Idle)/.test(state)) return;
  paused = false;
  log('info', 'Resumed at the machine');
  updateRunButtons();
  pumpQueue();
}

// Every STOP button sends only 0x19. grblHAL slows the machine down, drops what it had
// planned and keeps its position, homing and WCS. It answers with [MSG:Stop], not with a reset.
let stopping = false;        // 0x19 was sent, and the machine may still be slowing down

function stopJob() {
  if (!connected) return;
  // As in ioSender. 0x19 would clear an alarm, and it can't end homing
  if (/^(ALARM|HOME)/.test(macState())) { log('err', 'STOP does nothing during homing or an alarm. Use RESET'); return; }
  stopping = true;
  rtSend('\x19');
  dropWork();
  log('info', 'Stop sent');
  updateRunButtons();
}

// After STOP and RESET. The controller drops its lines too, so none of them will be answered
function dropWork() {
  running = false; paused = false; jobEnding = false;
  jobErrorStep = '';   // or M5 M9 would follow, and the stop turns both off
  rxInFlight = 0; sentQueue.length = 0; lineHead = 0;
  macEnd('was stopped');
  probeAbort('Stopped');
  tcOnStop();
}

function stopEnded() {
  if (!stopping) return;
  stopping = false;
  updateRunButtons();
}

// ── Notice after an error ended the job ───────────────────────────────────────
// grblHAL refuses the rest of the program after an error, but leaves the spindle and coolant on.
// So M5 M9 follows. It takes effect after the moves that grblHAL had already planned.
let jobError = '';           // text of the notice, empty when it is closed
let jobErrorStep = '';       // 'wait' for the answers to the lines already sent, then 'off' until M5 M9 is answered

// Called after each answer. The receive buffer can be full until the last one
function jobErrorOnAnswer() {
  if (jobErrorStep !== 'wait' || sentQueue.length) return;
  jobErrorStep = 'off';
  cmdSend('', () => {}, { quiet: true });   // or grblHAL refuses G-code after the error
  log('tx', 'M5 M9');
  cmdSend('M5 M9', async () => {
    await tcFullReport();
    if (jobErrorStep !== 'off') return;
    jobErrorStep = '';
    // grblHAL skips M9 for coolant that the buttons turned on, because the program never did
    if (coolantOn.flood) rtSend('\xA0');
    if (coolantOn.mist) rtSend('\xA1');
  });
}

function jobErrorShow(raw, sent) {
  const line = sent && sent.at !== undefined ? ` at line ${gcodeLineNos[sent.at]}` : '';
  jobError = `The job stopped${line} with ${raw}${sent ? ': ' + sent.line : ''}.`;
  jobErrorRender();
}

function jobErrorRender() {
  document.getElementById('jobError').classList.toggle('show', !!jobError);
  if (!jobError) return;
  const on = [spindleOn && 'spindle', (coolantOn.flood || coolantOn.mist) && 'coolant'].filter(Boolean);
  document.getElementById('jobErrorText').textContent = jobError;
  document.getElementById('jobErrorOn').textContent = on.length ? `The ${on.join(' and ')} ${on.length > 1 ? 'are' : 'is'} still on${jobErrorStep ? ' and will be turned off after the last move' : ''}.` : '';
  document.getElementById('jobErrorOff').style.display = on.length && !jobErrorStep ? '' : 'none';
}

function jobErrorClose() { jobError = ''; jobErrorRender(); }   // the turning off goes on

// True while the controller works on something that is not being streamed: a macro,
// a file from the card, or moves left in its buffer after the last line was sent.
// HOLD and STOP have to work then too.
function busyWithoutJob() {
  return connected && !running && (!!macRun || macSdActive || /^(RUN|HOLD|DOOR)/.test(document.getElementById('stateText').textContent));
}

function updateRunButtons() {
  ['btnStart'].forEach(id => { document.getElementById(id).disabled = running && !macHeld() && (!paused || macDoorOpen()) || tcManual(); });
  ['btnPause'].forEach(id => { document.getElementById(id).disabled = !running || tcManual(); });
  ['btnStop'].forEach(id => { document.getElementById(id).disabled = !running && !paused; });

  if (busyWithoutJob()) {
    macWasActive = true;   // so that the status report that ends this updates the buttons again
    document.getElementById('btnStart').disabled = !macHeld();
    document.getElementById('btnPause').disabled = tcManual();
    document.getElementById('btnStop').disabled = false;
  }
  if (stopping) {
    ['btnStart', 'btnPause'].forEach(id => { document.getElementById(id).disabled = true; });
    document.getElementById('btnStop').disabled = false;   // in case the first one got lost
  }
}
