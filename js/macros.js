// ═══════════════════════════════════════════════
// MACROS
// ═══════════════════════════════════════════════
// Up to 8 files on the controller's card, each with a button on the RUN page. macro-files.js reads and edits them.
// grblHAL runs one like a job from the card ($F=). Until it ends, the controller
// drops everything it receives except real-time commands.
const MAC_COUNT = 8;
const macName = i => `button${i + 1}.macro`;
const MAC_STARTERS = [
  { name: 'Go to XY zero', text: '(TITLE: Go to XY zero)\n(Z stays where it is. Raise the tool first.)\nG90 G0 X0 Y0\n' },
  { name: 'Park Z', text: '(TITLE: Park Z)\n(5 mm above the work zero)\nG21 G90 G0 Z5\n' },
];

// Slot of a file name, or -1. The card may keep names in capitals
function macSlot(file) {
  const m = file.match(/^button([1-8])\.macro$/i);
  return m ? m[1] - 1 : -1;
}
// The text of a button's macro on the card, or ''
function macCardText(i) { const file = macFile(macFind(macName(i))); return file && file.text || ''; }

function macTitle(text) {
  const first = text.trimStart().split('\n')[0];
  const m = first.match(/^\(\s*TITLE\s*:([^)]*)\)/i) || first.match(/^;\s*TITLE\s*:(.*)/i);
  return m ? m[1].trim() : '';
}

// Says why a macro can't be used, or ''
function macProblem(text) {
  if (!text.trim()) return 'The macro is empty';
  const m2 = text.split('\n').findIndex(l => !/^\s*\$/.test(l) &&
    /(^|[^A-Z])M0*2(?![\d.])/.test(stripComment(l).replace(/<[^>]*>|\s/g, '').toUpperCase()));
  return m2 < 0 ? '' : `Line ${m2 + 1} has M2, which can make the controller wait to run the macro again. Leave it out, or use M30`;
}

// ── Running ───────────────────────────────────────────────────────────────────
function macState() { return document.getElementById('stateText').textContent; }
// Waiting for a cycle start. DOOR:0 is a safety door that was closed again
function macHeld() { return /^(HOLD|DOOR:0)/.test(macState()); }
function macDoorOpen() { return /^DOOR(?!:0)/.test(macState()); }
// During a manual tool change the controller takes commands, also inside a macro
function macBusy() { return !!macRun && macState() !== 'TOOL'; }
function macReady() { return connected && !running && !macRun && !tcReading && !controllerBusy() && macState() === 'IDLE'; }

function macStart(i) {
  let problem = controllerBusy() || macProblem(macCardText(i));
  if (!problem) try { prbCheckReady(); } catch(e) { problem = e.message; }
  if (problem) { macError(problem); return; }
  const name = macFile(macFind(macName(i))).path, text = macCardText(i), line = '$F=/' + name;
  const run = macRun = { slot: i, title: macTitle(text) || name, ended: false, idle: 0, reason: '' };
  macError('');
  log('tx', line);
  log('info', 'Macro started: ' + run.title);
  // The ok only means that the file was opened
  cmdSend(line, raw => {
    if (raw === 'ok' || macRun !== run) return;
    macEnd('could not be started: ' + codeExplain(raw));
    cmdSend('');   // so that the next G-code is accepted
  });
  updateRunButtons();
  macRenderButtons();
}

// Ends the run. problem: what went wrong, to go after the title. Empty when it finished
function macEnd(problem) {
  if (!macRun) return;
  const { title } = macRun;
  macRun = null;
  if (problem) macError(`${title} ${problem}`);
  else log('info', '✓ Macro finished: ' + title);
  updateRunButtons();
  macRenderButtons();
}

function macError(text) {
  document.getElementById('macroError').textContent = text;
  if (text) log('err', 'Macro: ' + text);
}

function macResume() { if (macHeld()) rtSend('~'); }
function macHold()   { rtSend('!'); }

// Sees every line while a macro runs. Returns true when the line needs nothing else
function macOnLine(raw) {
  let m;
  if ((m = raw.match(/^error:(\d+) in SD file at line (\d+)/))) {
    macRun.reason = `stopped at line ${m[2]} with ${codeExplain('error:' + m[1])}` + (macRun.reason && `. ${macRun.reason}`);
    return true;
  }
  if (raw.startsWith('error:') && !sentQueue.length) {
    macEnd((macRun.reason || 'stopped with ' + codeExplain(raw)) + '. The spindle and coolant stay as they were.');
    cmdSend('');   // grblHAL refuses G-code after an error until it gets an empty line
    return true;
  }
  if ((m = raw.match(/^\[MSG:Err(?:or)?:\s*(.*)\]$/))) macRun.reason = m[1];
  else if (raw === '[MSG:Pgm End]') { macRun.ended = true; macRun.idle = 0; rtSend('?'); }
  else if (raw.startsWith('ALARM:')) macEnd('stopped with ' + codeExplain(raw));
  else if (raw.startsWith('Grbl')) macEnd('was stopped by a reset');
  return false;
}

function macOnStatus(parts) {
  if (!parts.some(p => p.startsWith('FW:'))) {   // a full report leaves out the file
    macSdActive = parts.some(p => p.startsWith('SD:'));
    if (macRun && macRun.ended) {
      if (macSdActive) macRun.ended = false;     // that was the controller's check before the real run
      // The file has been read, but its last moves may still run, or be about to start
      else if (macState() !== 'IDLE') macRun.idle = 0;
      else if (++macRun.idle === 2) macEnd('');
      else pollSoon();
    }
  }
  updateRunButtons();
  macUpdateButtons();
  macReadWhenFree();
}

function macOnClose() {
  macEnd('may still be running. The connection was lost');
  macSdActive = false; sdOnClose();
  macFilesOnClose();
  macRender();
}

// ── Buttons ───────────────────────────────────────────────────────────────────
// The Macros module on the RUN page: one button for each macro on the card
function macRenderButtons() {
  const grid = document.getElementById('macroGrid');
  grid.innerHTML = '';
  for (let i = 0; i < MAC_COUNT; i++) {
    const text = macCardText(i);
    if (!text.trim()) continue;
    const btn = document.createElement('button');
    btn.className = 'macro-btn' + (macRun && macRun.slot === i ? ' running' : '');
    btn.textContent = macTitle(text) || macFile(macFind(macName(i))).path;
    btn.onclick = () => macStart(i);
    grid.appendChild(btn);
  }
  document.getElementById('macroNote').textContent = grid.children.length ? ''
    : !connected ? 'Connect to load the macros from the SD card.'
    : macFiles ? 'No macros on the SD card. Add them on the MACROS tab.'
    : macRead && !prbFileBusy ? 'The SD card could not be read. See the MACROS tab.'
    : 'The macros load when the machine is idle.';
  macUpdateButtons();
}

function macUpdateButtons() {
  const ready = macReady();
  document.querySelectorAll('#macroGrid .macro-btn').forEach(b => { b.disabled = !ready; });
}
