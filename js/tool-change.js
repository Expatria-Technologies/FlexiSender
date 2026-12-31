// ═══════════════════════════════════════════════
// TOOL CHANGE
// ═══════════════════════════════════════════════
// grblHAL does the tool change. FlexiSender stops sending at M6, helps the
// operator, and carries on when the status report says the change is over.
//
// $341 modes: M6 gets its ok at once and the state becomes Tool. grblHAL then
//   reads nothing until the sender acknowledges with 0xA3, which also arms its
//   check that the tool is touched off before a cycle start.
// Tool change macro (such as the FlexiHAL ATC): the state is Run, Idle or Hold,
//   and M6 gets its ok when the macro ends. grblHAL does not read commands
//   while the macro runs, so anything sent would be carried out afterwards.

let tcSetup = { mode: null, options: 0, atc: false };   // $341, $346, macro in charge of M6. keepsT0: it does nothing for T0
let tcGate = null;             // the M6 being waited on: { sent, tool, name, answered }
let tc = null;                 // what the panel shows, by kind: manual, macro, check or failed
let tcNextTool = null;         // latest T word sent
let tcHomed = null;            // { all, mask } from H:, null when not reported
let tcHasReference = false;    // tool length reference, from TLR:
let tcReferenceStale = false;  // Z was zeroed with a tool that was not measured
let tcSpindleOn = false;
let tcMessages = [];           // controller messages since M6
let tcSdJob = false;           // a program runs from the SD card
let tcSdLinesOff = false;      // its line numbers are wrong after a macro
let tcSdChange = false;        // its tool change macro is running
let tcSdStopped = 0;           // time at which the SD program was stopped, until the controller lets go of it
let tcReading = false;         // tcReadSetup() is waiting for answers
let tcMacroLine = null;        // last line number reported by a macro
let tcMacroRan = false;        // tool lengths may have changed
let tcStopping = false;        // stop or reset sent, the old Tool state may still be reported
let tcLastReport = 0;
let tcReportWaiters = [];

function tcWords(line) { return stripComment(line).replace(/<[^>]*>|\s/g, '').toUpperCase(); }
function tcIsChange(line) { return /m/i.test(line) && !line.startsWith('$') && /(^|[^A-Z])M0*6(?![\d.])/.test(tcWords(line)); }

// grblHAL refuses moves other than jogs during a manual change
function tcIsMove(line) { return !line.startsWith('$') && /[XYZABCUVW][-+\d.\[#]/.test(tcWords(line)) && !/G(10|28|30|43|92)/.test(tcWords(line)); }

function tcManual() { return !!tc && tc.kind === 'manual'; }
function tcActive() { return !!tcGate || tcManual(); }

function tcToolName(tool, line) {
  const comment = (line || '').match(/\(([^)]*)\)|;(.*)/);
  const entry = ttEntries.find(e => e.tool === tool);
  return (comment && (comment[1] || comment[2] || '').trim()) || (entry && entry.name) || '';
}

// ── Reading the controller's setup ────────────────────────────────────────────
async function tcReadSetup() {
  const ask = line => new Promise(resolve => cmdSend(line, resolve, { quiet: true }));
  const setup = { mode: null, options: 0, atc: false };
  tcReading = true;
  delete settingsValues[341]; delete settingsValues[675];
  const answer = await ask('$341');
  if (answer === 'ok') {
    const mode = parseInt(settingsValues[341]);
    if (!isNaN(mode)) setup.mode = mode;
    if (await ask('$346') === 'ok') setup.options = parseInt(settingsValues[346]) || 0;
  } else {
    setup.atc = answer === 'error:53';   // the modes are off while a macro handles M6
    await ask('');                       // grblHAL refuses G-code after an error until an empty line
    // Without bit 0, M6 T0 sets the number and leaves the tool in the spindle
    if (setup.atc && await ask('$675') !== 'ok') await ask('');
    setup.keepsT0 = !(parseInt(settingsValues[675] ?? 1) & 1);
  }
  tcSetup = setup;
  await tcFullReport();
  tcReading = false;
  tcRender();
}

// H: and TLR: are only in a full report, or in the report after they change
function tcFullReport() {
  return new Promise(resolve => { tcReportWaiters.push(resolve); rtSend('\x87'); });
}

// ── Checks before a job starts ────────────────────────────────────────────────
async function tcCheckJob(from) {
  if (tc && tc.kind === 'check') return;
  const check = tc = { kind: 'check', warnings: null, from };
  await Promise.race([tcReadSetup(), new Promise(resolve => setTimeout(resolve, 2000))]);
  if (tc !== check) return;
  check.warnings = tcJobWarnings();
  if (check.warnings.length) tcRender();
  else { tc = null; startJob(true, from); }
}

// Mode 1 needs only Z homed, 0 and 4 need nothing
function tcHomedEnough() {
  const { mode, atc } = tcSetup, needsAll = atc || mode === 2 || mode === 3;
  if (!needsAll && mode !== 1) return true;
  return !!tcHomed && (tcHomed.all || (!needsAll && tcHomed.mask !== null && !!(tcHomed.mask & 4)));
}

function tcJobWarnings() {
  const { mode, options, atc } = tcSetup, list = [];
  if (mode === 4) list.push('The controller ignores M6 ($341 = 4). The job will carry on with the tool that is loaded.');
  if (!tcHomedEnough()) list.push('The machine is not homed. Tool changes need it, so the job will stop at M6.');
  if ((mode === 1 || mode === 2) && (!tcHasReference || tcReferenceStale))
    list.push('There is no tool length reference. At the first tool change, use that tool as the reference or zero Z with it.');
  return list;
}

// ── Following the change ──────────────────────────────────────────────────────
function tcOnSent(sent) {
  const words = sent.line.startsWith('$') ? '' : tcWords(sent.line);
  const t = words.match(/(?:^|[^A-Z])(?:T|M61Q)(\d+)/);
  if (t) tcNextTool = parseInt(t[1]);
  if (!tcIsChange(sent.line)) return;
  tcGate = { sent, tool: tcNextTool, name: tcToolName(tcNextTool, sent.note || sent.line), answered: false };
  tcMessages = [];
  if (tc) { tc = null; tcRender(); }
}

function tcOnAnswer(sent, raw) {
  if (!sent) return;
  if (raw === 'ok' && /^\$F=/i.test(sent.line)) { tcStartSd(); sdStart(sent.line.slice(3)); }   // M6 can come before the first SD: report
  const setting = raw === 'ok' && sent.line.match(/^\$(341|346)=(\d+)/);
  if (setting) tcSetup[setting[1] === '341' ? 'mode' : 'options'] = parseInt(setting[2]);
  if (tcGate && sent === tcGate.sent) {
    // The next status report tells if the change is over or waits in Tool state
    if (raw === 'ok') { tcGate.answered = true; rtSend('?'); }
    else tcFail('The tool change failed', tcFailureText(raw));
    return;
  }
  if (tcGate && raw !== 'ok' && !tcManual()) { tcClear(); return; }   // a line before M6 stopped the job
  if (tcManual() && !sent.quiet) tcOnManualAnswer(sent.line.replace(/\s/g, '').toUpperCase(), raw);
}

// Buttons, typed commands and the position display all end up here
function tcOnManualAnswer(line, raw) {
  if (raw !== 'ok') {
    tc.note = line === '$TPW' ? 'The probe did not make contact. Move the tool closer or check the probe, then try again.' : codeExplain(raw) + ' from ' + line;
    cmdSend('', null, { quiet: true });   // clear the error, or grblHAL refuses the rest of the job
    if (line !== '$TPW') tc.lostNumber = true;   // grblHAL forgets the new tool number on a G-code or jog error
  } else if (line === '$TPW') {
    if (!tc.needsMove) { tc.measured = true; tc.note = ''; }
  } else if (line === '$TLR') {
    tcReferenceStale = false;
  } else if (/^G10L20P0.*Z/.test(line) && !tc.needsMove) {
    tc.zeroed = true; tc.note = '';
    // Z now fits this tool, but its length was never compared with the reference
    if (!tc.measured) tcReferenceStale = true;
  }
  tcRender();
}

function tcOnStatus(parts) {
  const state = parts[0].split(':')[0], fields = {};
  parts.slice(1).forEach(p => { const i = p.indexOf(':'); if (i > 0) fields[p.slice(0, i)] = p.slice(i + 1); });
  const full = 'FW' in fields;
  tcLastReport = Date.now();
  if ('H' in fields) {
    const h = fields.H.split(',');
    tcHomed = { all: h[0] === '1', mask: h.length > 1 ? parseInt(h[1]) : null };
  } else if (full) tcHomed = null;
  showHomed(state);
  if ('TLR' in fields) {
    tcHasReference = fields.TLR === '1';
    if (!tcHasReference) tcReferenceStale = false;
  }
  if ('A' in fields) tcSpindleOn = /[SC]/.test(fields.A);
  if ('SD' in fields && tcSdStopped) {
    // grblHAL can't be stopped inside a tool change macro of an SD program. It keeps
    // the file open and reads no more commands, also after a reset
    if (Date.now() - tcSdStopped > 1500) tcFailStuck();
  } else if ('SD' in fields) {
    if (!tcSdJob) tcStartSd();
    if (tcSdLinesOff && !macRun && !sdMatches()) tcShowSdProgress(parseFloat(fields.SD));
  }
  // The macro's own reports leave out SD: too, so give the stop a second to be handled
  else if (!full && Math.abs(Date.now() - tcSdStopped) > 1000) tcSdStopped = 0;
  if (full) tcReportWaiters.splice(0).forEach(resolve => resolve());

  const over = ['Idle', 'Run', 'Check'].includes(state);
  if (state !== 'Tool') tcStopping = false;
  if (tcManual()) {
    if (over) { tcFinish(); return; }
    const pos = fields.MPos || fields.WPos;
    tc.still = state === 'Tool' && pos === tc.pos ? tc.still + 1 : 0;
    // A cycle start button on the machine also starts the move to touch-off
    if (tc.needsMove && state === 'Tool' && tc.state === 'Tool' && pos !== tc.pos) tc.needsMove = false;
    tc.pos = pos; tc.state = state;
    if (tc.still > 15) tc.resuming = false;   // nothing happened, so let the operator try again
  } else if (state === 'Tool') {
    if (!tcStopping) tcBeginManual();
  } else if (tcGate && tcGate.answered) {
    if (over) { tcFinish(); return; }
  } else if (tcGate && sentQueue[0] === tcGate.sent) {
    const expected = tcSetup.atc && tcGate.tool !== currentToolNumber;
    if (!tc && (expected || (state === 'Hold' && !paused))) tc = { kind: 'macro' };
    if (tc) tc.state = state;
  } else if (tcSdJob && !tcGate && (!tc || tc.sd)) {
    // The program is on the controller, so its M6 cannot be seen. A pause can.
    // Macro buttons use HOLD and RUN for their own pauses
    tc = state === 'Hold' && (tcSdChange || !macRun) ? { kind: 'macro', sd: true, state } : null;
  } else if (tc && tc.sd) {
    tc = null;   // the program ended before a report showed that the pause was over
  }
  tcRender();
  if (tcMacroRan && state === 'Idle' && !running && !tcSdJob) tcOnJobEnd();
}

function tcStartSd() {
  if (tc && tc.kind === 'failed') tc = null;   // a message from the job before
  tcSdJob = true; macSdActive = true; tcSdStopped = 0; tcSdLinesOff = false; tcSdChange = false; tcMessages = [];
}

function tcBeginManual() {
  tc = { kind: 'manual', tool: tcGate ? tcGate.tool : null, name: tcGate ? tcGate.name : '', state: 'Tool', still: 0, pos: null,
         loading: true, needsMove: false, measured: false, zeroed: false, reference: false, busy: '', resuming: false, note: '' };
  const change = tc;
  paused = false;
  rtSend('\xA3');   // tool change acknowledged: grblHAL reads commands again
  updateRunButtons();
  // $341 can't be read in Tool state. It was read on connect and before the job
  tcFullReport().then(() => {
    if (tc !== change) return;
    // "Change tool at G30" makes the first cycle start a move to the touch-off position
    tc.needsMove = [1, 2].includes(tcSetup.mode) && !!(tcSetup.options & 2) && !!tcHomed && tcHomed.all;
    tc.loading = false;
    tcRender();
  });
}

function tcFinish() {
  if (tcManual()) {
    sentQueue.length = 0; rxInFlight = 0;   // commands left unread are dropped by grblHAL
    // With the old number, a later M6 back to that tool would be skipped.
    // M61 does nothing for a tool that is already selected, so select another first
    if (tc.lostNumber && tc.tool !== null)
      ['T' + (tc.tool ? 0 : 1), 'M61 Q' + tc.tool].forEach(line => { log('tx', line); cmdSend(line); });
  }
  else if (tcSetup.atc) tcMacroRan = true;
  tc = null; tcGate = null;
  tcRender();
  updateRunButtons();
  pumpQueue();
  if (!running) tcOnJobEnd();
}

function tcOnMessage(text) {
  text = text.trim();
  if (text === 'Stop') { stopEnded(); tcOnReset('The controller stopped.'); return; }
  if (text === 'Pgm End') { tcSdJob = false; sdOnEnd(); tcOnJobEnd(); }
  if (tcSdJob && tcSetup.atc) {
    if (text.startsWith('ATC: tool change complete')) { tcSdChange = false; tcMessages = []; return; }
    if (text.startsWith('ATC:')) { tcSdLinesOff = true; tcSdChange = true; tcMacroRan = true; }
    if (/^Warning: error \d+ in macro/.test(text)) { tcFail('The tool change failed', tcFailureText(text)); return; }
  }
  if (!text) return;
  tcMessages.push(text.replace(/^(ATC|Info): */, '').replace(/(\d)\.0+\b/g, '$1'));
  if (tcMessages.length > 20) tcMessages.shift();
  if (tcManual()) {
    if (text.includes('cycle start to position for touch-off')) tc.needsMove = true;
    if (text.includes('Perform a probe with $TPW first')) { tc.resuming = false; tc.note = 'grblHAL is waiting for a touch-off before it continues.'; }
  }
  tcRender();
}

function tcFailureText(raw) {
  const reason = tcMessages.find(m => /^Err(or)?:/.test(m)) || [...tcMessages].reverse().find(m => /^Warning:/.test(m));
  return (reason ? reason.replace(/^\w+: */, '') + ' (' + raw + ')' : codeExplain(raw)) + '.';
}

// Ends the job and leaves a message that the operator has to close
function tcFail(title, text) {
  const macro = tcSetup.atc;
  tcClear();
  tc = { kind: 'failed', title, lines: [text] };
  if (macro) tc.lines.push('Moves already queued may still finish. Check the spindle, the drawbar and the carousel, and which tool is loaded, before you go on.');
  else tc.lines.push('Check which tool is loaded, and its length, before you go on.');
  running = false; paused = false;
  log('alarm', title + ': ' + text);
  updateRunButtons();
  tcRender();
  cmdSend('', null, { quiet: true });
}

function tcFailStuck() {
  tcFail('Restart the controller', 'It takes no more commands after a stop in the middle of a tool change from the SD card. RESET does not clear this, so switch the controller off and on.');
  tcSdStopped = Infinity;   // say it once
}

function tcOnAlarm(raw) {
  if (tcSdJob) tcSdStopped = Date.now();
  tcSdJob = false;
  if (tcActive()) tcFail('The tool change failed', raw === 'ALARM:5' ? 'The probe did not make contact (ALARM:5).' : codeExplain(raw) + '.');
}

// The controller dropped everything it had, so nothing in flight gets an answer
function tcOnReset(text) {
  if (connStep) connStep = 'wait';   // read the setup again
  const changing = tcActive() || (tc && tc.kind === 'macro');
  if (tcSdJob) tcSdStopped = Date.now();
  tcSdJob = false;
  macEnd('was stopped by the controller');
  sentQueue.length = 0; rxInFlight = 0;
  if (!running && !changing) return;
  running = false; paused = false;
  if (changing) tcFail('The tool change was stopped', [text, ...tcMessages.filter(m => /^Warning:/.test(m)).map(m => m.slice(8).trim() + '.')].join(' '));
  else log('alarm', text + ' The job has ended.');
  updateRunButtons();
}

// STOP and RESET in FlexiSender
function tcOnStop() {
  if (tcSdJob) tcSdStopped = Date.now();
  const macro = tcSetup.atc && (!!tcGate || tcSdChange);
  tcClear();
  tcStopping = true;
  if (macro) tc = { kind: 'failed', title: 'The tool change was stopped', lines: ['Check the spindle, the drawbar and the carousel, and which tool is loaded, before you go on.'] };
  tcRender();
}

function tcClear() {
  tc = null; tcGate = null; tcSdJob = false; tcSdLinesOff = false; tcSdChange = false;
  tcRender();
}

function tcOnJobEnd() {
  if (!tcMacroRan || !ttEntries.length || controllerBusy()) return;
  tcMacroRan = false;
  loadToolTable();   // the macro may have stored a new tool length
}

// Macros report their own line numbers, which mean nothing to the toolpath
function tcSkipLine(ln) {
  if ((tcGate && tcSetup.atc) || (tc && tc.kind === 'macro')) { tcMacroLine = ln; return true; }
  if (ln === tcMacroLine) return true;
  tcMacroLine = null;
  return false;
}

function tcShowSdProgress(pct) {
  if (isNaN(pct)) return;
  document.getElementById('progressFill').style.width = pct.toFixed(1) + '%';
  document.getElementById('progressText').textContent = pct.toFixed(0) + '% of SD file';
}

// ── Panel buttons ─────────────────────────────────────────────────────────────
// Sends one command of a manual change. Resolves to true on ok
function tcSend(line) {
  log('tx', line);
  return new Promise(resolve => cmdSend(line, raw => resolve(raw === 'ok')));
}

async function tcRunSteps(busy, lines) {
  const change = tc;
  change.busy = busy; change.note = '';
  tcRender();
  let ok = true;
  for (const line of lines) {
    ok = await tcSend(line) && tc === change && !change.needsMove;
    if (!ok) break;
  }
  change.busy = '';
  return ok;
}

async function tcTouchOff() { await tcRunSteps('Probing…', ['$TPW']); tcRender(); }

// G49: the reference tool itself has no length offset
async function tcUseAsReference() {
  if (await tcRunSteps('Probing…', ['$TPW', '$TLR', 'G49'])) { tc.reference = true; tc.zeroed = false; }
  tcRender();
}

function tcZeroZ() { zeroAxis('Z'); }

function tcMoveToTouchOff() {
  tc.needsMove = false; tc.still = 0;
  rtSend('~');
  tcRender();
}

function tcContinue() {
  if (tcManual()) { tc.resuming = true; tc.still = 0; }
  paused = false;
  rtSend('~');
  updateRunButtons();
  tcRender();
}

function tcClose() { tc = null; tcRender(); }

// ── Panel ─────────────────────────────────────────────────────────────────────
function tcRender() {
  const panel = document.getElementById('tcPanel');
  const view = tc && !(tc.kind === 'check' && !tc.warnings) ? tcView() : null;
  panel.classList.toggle('show', !!view);
  if (!view) return;
  panel.classList.toggle('bad', tc.kind === 'failed');
  document.getElementById('tcJog').classList.toggle('show', !!view.jog);

  const quiet = tcActive() && Date.now() - tcLastReport > 1500;
  const list = (cls, items) => (items || []).filter(Boolean).map(t => `<div class="${cls}">${esc(t)}</div>`).join('');
  tcSetHtml('tcBody', `<div class="tc-title">${esc(view.title)}</div>` + list('tc-sub', [view.sub]) +
    (view.steps ? `<ol class="tc-steps">${view.steps.map(t => `<li>${esc(t)}</li>`).join('')}</ol>` : '') +
    list('tc-warn', view.warnings) +
    list('tc-note', [...(view.notes || []), quiet && 'Waiting for the controller. The position shown may be out of date.']));
  tcSetHtml('tcButtons', view.buttons.map(([label, action, enabled, cls]) =>
    `<button class="tb-btn ${cls || ''}" onclick="${action}()"${enabled ? '' : ' disabled'}>${label}</button>`).join(''));
}

// Status reports arrive five times a second. Leave the buttons alone unless they change
function tcSetHtml(id, html) {
  const el = document.getElementById(id);
  if (el._html !== html) { el._html = html; el.innerHTML = html; }
}

function tcView() {
  if (tc.kind === 'check') return {
    title: 'Before you start', sub: 'This program changes tools with M6.', warnings: tc.warnings,
    buttons: [['CANCEL', 'tcClose', true], ['START ANYWAY', 'tcStartAnyway', true, 'success']] };
  if (tc.kind === 'failed') return { title: tc.title, notes: tc.lines, buttons: [['CLOSE', 'tcClose', true, 'wide']] };
  return tc.kind === 'macro' ? tcMacroView() : tcManualView();
}

function tcStartAnyway() { const { from } = tc; tc = null; tcRender(); startJob(true, from); }

function tcMacroView() {
  const held = tc.state === 'Hold';
  const asks = tcMessages.filter(m => /cycle start|install|remove/i.test(m)).slice(-2);
  const latest = tcMessages.slice(-1);
  // Messages are printed ahead of the moves before them, so wait for Hold
  return {
    title: tcGate && tcGate.tool !== null ? 'Changing to T' + tcGate.tool : tcSetup.atc && asks.length ? 'Tool change' : 'Program paused',
    sub: tcGate ? tcGate.name : '',
    notes: held ? (paused ? ['On hold.'] : asks.length ? asks : latest.length ? latest : ['Waiting for a cycle start.'])
                : ['The controller is changing the tool. Jogging and commands are off until it is done.', ...latest],
    // Older versions of the plugin's tc.macro leave it on
    warnings: held && !paused && asks.length && tcSpindleOn ? ['The spindle is on. Do not touch the tool. Press STOP, and put a tc.macro on the SD card that stops the spindle.'] : [],
    buttons: [['CONTINUE', 'tcContinue', held, 'success'], ['STOP', 'stopJob', true, 'danger']] };
}

function tcManualView() {
  const { mode } = tcSetup, guarded = mode === 1 || mode === 2;
  const free = !tc.loading && !tc.busy && !tc.resuming && tc.state === 'Tool' && tc.still > 1;
  const hasReference = tcHasReference && !tcReferenceStale;
  const view = {
    title: tc.tool !== null ? 'Tool change: fit T' + tc.tool : 'Tool change',
    sub: [tc.name && tc.name + '.', 'T' + currentToolNumber + ' was loaded before.'].filter(Boolean).join(' '),
    jog: !tc.loading, notes: [tc.busy, tc.note], warnings: [], buttons: [] };
  const stop = ['STOP', 'stopJob', true, 'danger'];
  const go = enabled => ['CONTINUE', 'tcContinue', free && enabled, 'success'];

  if (tcSpindleOn && !tc.resuming) view.warnings.push('The spindle is on. Stop it before you touch the tool' + (mode === 0 ? ', and start it again before you continue. This mode does neither.' : '.'));
  if (tc.lostNumber && tc.tool === null) view.warnings.push('After that error the controller keeps the old tool number. Check it before the next tool change.');
  if (tc.loading) { view.buttons = [stop]; return view; }
  if (tc.resuming) view.notes = [mode === 3 ? 'Measuring the tool, then resuming.' : 'Moving back, then resuming.'];

  if (guarded && tc.needsMove) {
    view.steps = ['Fit the tool.', 'Move to the touch-off position.'];
    view.buttons = [['MOVE TO TOUCH OFF', 'tcMoveToTouchOff', free, 'success'], stop];
  } else if (guarded && tc.reference && !tc.zeroed) {
    view.steps = ['This tool is now the length reference.', 'Remove the touch plate.', 'Jog this tool down to Z zero on the work, then zero Z.'];
    view.buttons = [['ZERO Z', 'tcZeroZ', free, 'wide primary'], go(false), stop];
  } else if (guarded) {
    const over = mode === 2 ? 'over the toolsetter' : 'over the touch plate';
    view.steps = hasReference || tc.measured || tc.zeroed
      ? ['Fit the tool, and jog it ' + over + ' if needed.', 'Touch off. Or jog to Z zero on the work and zero Z.', 'Clear the touch plate, then continue.']
      : ['Fit the tool, and jog it ' + over + '.', 'There is no length reference yet. Use this tool as the reference, or jog to Z zero on the work and zero Z.', 'Continue.'];
    view.buttons = [
      hasReference ? ['TOUCH OFF', 'tcTouchOff', free, tc.measured ? '' : 'primary'] : ['USE AS REFERENCE', 'tcUseAsReference', free, tc.zeroed ? '' : 'primary'],
      ['ZERO Z', 'tcZeroZ', free], go(tc.measured || tc.zeroed), stop];
  } else if (mode === 3) {
    view.steps = ['Fit the tool.', 'Continue. The controller measures it at the toolsetter and resumes the job.'];
    view.buttons = [go(true), stop];
  } else {
    view.steps = ['Fit the tool.', 'If its length is different, jog to Z zero on the work and zero Z.', 'Jog clear of the work, then continue. The job resumes from where the tool is.'];
    view.buttons = [['ZERO Z', 'tcZeroZ', free, 'wide'], go(true), stop];
  }
  return view;
}

setInterval(() => {
  // It can also stop answering altogether
  if (tcSdStopped && Date.now() - Math.max(tcSdStopped, tcLastReport) > 3000) tcFailStuck();
  if (tcActive()) tcRender();
}, 500);
