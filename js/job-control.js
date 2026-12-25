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
  if (running && !paused) return;
  if (!running && !checked && toolpathToolChanges.some(i => i >= (from || 0))) { tcCheckJob(from); return; }
  if (paused) {
    paused = false;
    rtSend('~');
    log('info', 'Resumed');
    updateRunButtons();
    return;
  }
  const start = from === undefined ? { lead: [], fix: null } : slBegin(from);
  if (!start) return;
  jobLead = start.lead; jobFix = start.fix;
  jobLast = from ?? null; jobEnding = false; jobWcs = wcsActive;
  executedSetStart(from || 0);
  running = true; paused = false;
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
  paused = true;
  rtSend('!');
  log('info', 'Feed hold sent');
  updateRunButtons();
}

// A reset while the machine still moves loses its position (ALARM:3), so STOP holds first
// and resets once the machine stands still.
let stopping = null;         // { reset } between the hold and the reset
const STOP_LONGEST = 5000;   // ms until it resets anyway, for example when the hold has no effect

function holdThenReset(reset) {
  if (stopping) return;
  const stop = stopping = { reset };
  rtSend('!');
  rtSend('?');
  setTimeout(() => { if (stopping === stop) stopNow(); }, STOP_LONGEST);
  updateRunButtons();
}

function stopNow() {
  const { reset } = stopping;
  stopping = null;
  reset();
  updateRunButtons();
}

// Hold:1 is slowing down, Hold:0 stands still. Reports from before the hold can still arrive
function stopOnStatus(state) {
  if (stopping && !/^(Run|Jog|Hold:1)/.test(state)) stopNow();
}

function stopJob() {
  if (stopping) return;
  if (busyWithoutJob()) { macStop(); return; }
  if (!running && !paused) return;
  running = false; paused = false;
  holdThenReset(() => { rtSend('\x18'); log('info', 'Soft reset sent'); });
  rxInFlight = 0; sentQueue.length = 0; lineHead = 0;
  tcOnStop();
  log('info', 'Job stopped');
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
  if (stopping) ['btnStart', 'btnPause', 'btnStop'].forEach(id => { document.getElementById(id).disabled = true; });
}
