// ═══════════════════════════════════════════════
// JOB CONTROL — character-counting pump
// ═══════════════════════════════════════════════
let jobLead = [];            // lines to send before the program, when it starts from a line
let jobFix = null;           // { index, line }: a program line that needs words from earlier lines
let jobLast = null;          // last program line the controller answered, null once a job has finished
let jobEnd = 0;              // index after the last line to send, see jobFindEnd()
let jobEnding = false;       // every line was answered, and the last moves may still run
let jobWcs = null;           // the WCS that was active when the job started

const JOB_START_STATES = ['IDLE', 'CHECK'];

// The RUN button. It starts the program or resumes. When there is neither to do, the controller still
// gets the cycle start, also while a pendant is in control. A manual tool change has its own buttons
function runJob() {
  if (!connected || tcManual() || startJob()) return;
  // grblHAL would end a manual change without the touch-off if this came just before it was acknowledged
  if (tcGate && !tcSetup.atc) { log('err', 'A tool change is about to start. Cycle start not sent'); return; }
  cycleStartSent = Date.now();
  rtSend('~');
  log('info', 'Cycle start sent');
}

// checked: the warnings before the job were seen. from: index of the line to start from, see slBegin()
// Returns false when it neither started nor resumed
function startJob(checked, from) {
  if (stopping || mpgActive) return false;
  if (!connected) { log('err', 'Not connected'); return false; }
  if (busyWithoutJob()) { const held = macHeld(); macResume(); return held; }
  if (gcodeLines.length === 0) { log('err', 'No file loaded'); return false; }
  if (!running && controllerBusy()) { log('err', controllerBusy()); return false; }
  // On HOLD, at an M0 in the program, or stopped by the safety door. An open door can't be resumed
  // grblHAL refuses G-code in an alarm and while jogging
  if (!running && !JOB_START_STATES.includes(macState())) { log('err', `The program can't start in the state ${macState()}` + (macState().startsWith('ALARM') ? '. Use UNLOCK, or home the machine' : '')); return false; }
  const held = running && (macHeld() || paused && !macDoorOpen());
  if (running && !held) return false;
  if (!running && !checked && toolpathToolChanges.some(i => i >= (from || 0))) { tcCheckJob(from); return true; }
  if (held) {
    paused = false;
    rtSend('~');
    progMsgClose();
    log('info', 'Resumed');
    updateRunButtons();
    pumpQueue();   // the last answers may have come during the hold
    return true;
  }
  // Found now, because a line that can't be sent would be missing in the middle of the job
  const bad = gcodeLines.findIndex(l => /^\s*\$/.test(l) && textProblem(jobText(l)));
  if (bad >= 0) { log('err', `${textProblem(jobText(gcodeLines[bad]))}. The program was not started because of line ${gcodeLineNos[bad]}: ${gcodeLines[bad].trim()}`); return false; }
  const start = from === undefined ? { lead: [], fix: null } : slBegin(from);
  if (!start) return false;
  jobLead = start.lead; jobFix = start.fix;
  jobLast = from ?? null; jobEnding = false; jobWcs = wcsActive;
  jobEnd = jobFindEnd(from || 0);
  executedSetStart(from || 0);
  running = true; paused = false; sdRun = null;
  conJobStart();
  jobErrorClose(); jobErrorStep = '';
  tcClear();
  lineHead = from || 0; segmentIndex = 0;   // commands sent before the job keep their place in sentQueue
  progMsgSent = []; progMsgClose();
  esPhase = 'idle';   // ensure settings load can't intercept job oks
  updateRunButtons();
  cmdSend('', null, { quiet: true });   // after an error, grblHAL refuses G-code until an empty line
  if (from !== undefined) log('info', 'Starting from line ' + gcodeLineNos[from]);
  log('info', 'Starting job: ' + (jobEnd - lineHead) + ' lines  (RX buffer: ' + RX_BUFFER_SIZE + ' bytes)');
  if (gcodeLines.slice(jobEnd).some(stripComment)) log('info', `The program ends at line ${gcodeLineNos[jobEnd - 1]}. The lines after it are not sent.`);
  pumpQueue();
  return true;
}

// As in ioSender, a program ends at its first M2 or M30, or at a % that is not its first line
function jobFindEnd(from) {
  const lines = gcodeLines.slice(from);
  const end = lines.findIndex(l => /(^|[^A-Z])M0*(2|30)(?![\d.])/.test(tcWords(l)));
  const first = gcodeLines.findIndex(stripComment);
  const close = lines.findIndex((l, i) => stripComment(l) === '%' && from + i !== first);
  return from + 1 + Math.min(...[end, close].map(i => i < 0 ? lines.length - 1 : i));
}

function stripComment(line) { return line.replace(/\(.*?\)/g, '').replace(/;.*/, '').trim(); }

// What is sent of a program line: the code in capitals, and the messages that grblHAL shows
function jobText(line) {
  let notes = '';
  const code = line.replace(/\((.*?)\)|;.*/g, (all, text) => { if (/^\s*(MSG|PRINT|DEBUG),/i.test(text || '')) notes += all; return ''; });
  return textPlain(code.trim().toUpperCase() + notes);
}

// ── Message from the program ──────────────────────────────────────────────────
// grblHAL answers (MSG,text) with [MSG:text]. It stays on screen until RUN resumes the program
let progMsgSent = [];        // texts sent and not shown yet

function progMsgOnSent(line) {
  const m = line.match(/\(\s*MSG,([^)]*)\)/i);
  if (m && m[1].trim()) progMsgSent.push(m[1].trim());
}

function progMsgOnMessage(text) {
  const i = progMsgSent.indexOf(text.trim());
  if (i < 0) return;
  progMsgSent.splice(0, i + 1);
  document.getElementById('progMsgText').textContent = text.trim();
  document.getElementById('progMsg').classList.add('show');
}

function progMsgClose() { document.getElementById('progMsg').classList.remove('show'); }

function pumpQueue() {
  if (!running || paused || tcGate || tcManual()) return;
  try { _pumpQueue(); } catch(e) { log('err', 'pumpQueue: ' + e.message); running = false; updateRunButtons(); }
}

function _pumpQueue() {
  const hwm = RX_BUFFER_SIZE - 1;

  while (jobLead.length || lineHead < jobEnd) {
    if (atcCmdBusy()) break;   // nothing may follow it until its answer
    const lead = jobLead.length > 0, note = gcodeLines[lineHead];
    const raw = lead ? jobLead[0] : jobFix && jobFix.index === lineHead ? jobFix.line : note;
    const stripped = jobText(raw);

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
    conJobSent(lead ? undefined : lineHead);
    progMsgOnSent(stripped);
    if (lead) { jobLead.shift(); continue; }
    lineHead++;
    updateProgress(lineHead, jobEnd);

    // Nothing may follow M6 until the tool change is over. grblHAL reads new
    // commands before the lines it already holds, and a jog cancel drops them.
    if (tcGate) return;
  }

  // Job complete when all lines sent AND all oks received
  if (lineHead >= jobEnd && sentQueue.length === 0 && running) {
    running = false; jobEnding = true;
    log('info', '✓ Job complete');
    updateRunButtons();
    tcOnJobEnd();
  }
}

// Only ever holds, so that a second tap doesn't start the machine again. RUN resumes.
// The controller gets it in every state. On idle it goes into a hold too
function pauseJob() {
  if (!connected) return;
  if (!running || tcManual()) { macHold(); log('info', 'Feed hold sent'); return; }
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

// As in ioSender, the cycle start button on the machine starts the loaded program. It counts when the
// machine was idle before the press, so not when the press resumed something that has just ended
let cycleStartPin = null;    // it was on in the last report, null before the first one
let cycleStartIdle = false;  // the last report said Idle
let cycleStartSent = 0;      // time of the last one from RUN. The controller reports it like the button

function jobOnCycleStart(parts) {
  const on = parts.some(p => /^Pn:.*S/.test(p)), idle = parts[0] === 'Idle';
  const pressed = on && cycleStartPin === false && idle && cycleStartIdle;
  cycleStartPin = on; cycleStartIdle = idle;
  if (!pressed || mpgActive || Date.now() - cycleStartSent < 1000 || running || !gcodeLines.length || !document.getElementById('tabpanel-run').classList.contains('active')) return;
  log('info', 'Cycle start pressed at the machine');
  startJob();
}

// Every STOP button sends only 0x19. grblHAL slows the machine down, drops what it had
// planned and keeps its position, homing and WCS. It answers with [MSG:Stop], not with a reset.
let stopping = false;        // 0x19 was sent, and the machine may still be slowing down

function stopJob() {
  if (!connected) return;
  stopping = true;
  rtSend('\x19');
  dropWork();
  log('info', 'Stop sent');
  updateRunButtons();
}

// After STOP and RESET. The controller drops its lines too, so none of them will be answered
function dropWork() {
  running = false; paused = false; jobEnding = false;
  conJobClear();
  jobErrorStep = '';   // or M5 M9 would follow, and the stop turns both off
  rxInFlight = 0; sentQueue.length = 0; lineHead = 0;
  stfCancel('STOP or RESET was pressed');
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
  jobError = `The job stopped${line} with ${codeExplain(raw)}${sent ? ': ' + sent.line : ''}.`;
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

// HOLD and STOP can always be sent, and RUN too, except during a manual tool change. A button is dimmed
// when there is nothing for it to do, but it still works. On hold, HOLD and RUN are lit
function updateRunButtons() {
  tpRender();
  const state = macState(), manual = tcManual(), held = connected && macHeld();
  const busy = running || busyWithoutJob();
  const start = !busy && !stopping && gcodeLines.length > 0 && JOB_START_STATES.includes(state) && !controllerBusy();
  const show = (id, off, use, lit) => {
    const btn = document.getElementById(id);
    btn.disabled = off;
    btn.classList.toggle('dim', off || !use);
    btn.classList.toggle('lit', !off && lit);
  };
  show('btnStart', !connected || manual, held || start || paused && !macDoorOpen(), held);
  show('btnPause', !connected, held || busy && !manual, held);
  show('btnStop', !connected, busy || paused || stopping || state === 'JOG' || state === 'TOOL', false);
}

// A streamed job stops in the middle of the program without this page
window.addEventListener('beforeunload', e => { if (running || prbFileBusy || Object.keys(macDrafts).length) e.preventDefault(); });
