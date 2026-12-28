// ═══════════════════════════════════════════════
// MACROS
// ═══════════════════════════════════════════════
// Up to 8 files on the controller's card, each with a button on the RUN page.
// grblHAL runs one like a job from the card ($F=). Until it ends, the controller
// drops everything it receives except real-time commands.
const MAC_COUNT = 8;
const macName = i => `button${i + 1}.macro`;
const MAC_STARTERS = [
  { name: 'Go to XY zero', text: '(TITLE: Go to XY zero)\n(Z stays where it is. Raise the tool first.)\nG90 G0 X0 Y0\n' },
  { name: 'Park Z', text: '(TITLE: Park Z)\n(5 mm above the work zero)\nG21 G90 G0 Z5\n' },
];

let macCard = null;          // per slot { name, text }, or null without a file. Null until read
let macRead = false;         // the card was read, or could not be, since connecting
let macDrafts = {};          // slot → edited text not uploaded yet
let macSel = 0;
let macWasActive = false;    // not idle at the last report

// Slot of a file name, or -1. The card may keep names in capitals
function macSlot(file) {
  const m = file.match(/^button([1-8])\.macro$/i);
  return m ? m[1] - 1 : -1;
}
function macCardText(i) { return macCard && macCard[i] ? macCard[i].text : ''; }
function macText(i) { return macDrafts[i] ?? macCardText(i); }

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
  const { name, text } = macCard[i], line = '$F=/' + name;
  const run = macRun = { slot: i, title: macTitle(text) || name, ended: false, idle: 0, reason: '' };
  macError('');
  log('tx', line);
  log('info', 'Macro started: ' + run.title);
  // The ok only means that the file was opened
  cmdSend(line, raw => {
    if (raw === 'ok' || macRun !== run) return;
    macEnd('could not be started (' + raw + ')');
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
    macRun.reason = `stopped at line ${m[2]} with error:${m[1]}` + (macRun.reason && `. ${macRun.reason}`);
    return true;
  }
  if (raw.startsWith('error:') && !sentQueue.length) {
    macEnd((macRun.reason || 'stopped with ' + raw) + '. The spindle and coolant stay as they were.');
    cmdSend('');   // grblHAL refuses G-code after an error until it gets an empty line
    return true;
  }
  if ((m = raw.match(/^\[MSG:Err(?:or)?:\s*(.*)\]$/))) macRun.reason = m[1];
  else if (raw === '[MSG:Pgm End]') { macRun.ended = true; macRun.idle = 0; rtSend('?'); }
  else if (raw.startsWith('ALARM:')) macEnd('stopped with ' + raw);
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
  const active = busyWithoutJob() || macState() !== 'IDLE';
  if (active || macWasActive || running) updateRunButtons();   // a program can hold at an M0
  macWasActive = active;
  macUpdateButtons();
  if (!macRead && prbNewOpt && macReady() && !sentQueue.length && !settingsLoading() && ttPhase === 'idle') macLoad(true);
}

function macOnClose() {
  macEnd('may still be running. The connection was lost');
  macCard = null; macRead = false; macSdActive = false;
  prbFileStatus('', '', 'macStatus');
  macRender();
}

// ── Files on the card ─────────────────────────────────────────────────────────
function macJob(text, job, quiet) { return prbFileJob(text, job, 'macStatus', quiet); }

// auto: the first read after connecting
function macLoad(auto) {
  return macJob('Reading the macros…', async () => {
    macRead = true;
    try {
      const card = Array(MAC_COUNT).fill(null);
      for (const f of await prbReadFolder()) {
        const i = macSlot(f.name);
        if (i >= 0) card[i] = { name: f.name, text: f.size ? await prbReadText(f.name) : '' };
      }
      macCard = card;
    } catch(e) {
      if (e.message === 'Stopped') macRead = false;   // try again later
      throw e;
    }
    Object.keys(macDrafts).forEach(i => macSetDraft(i, macDrafts[i]));
    const n = macCard.filter(f => f && f.text.trim()).length;
    return auto ? '' : n ? `${n} of ${MAC_COUNT} macros are on the card` : 'There are no macros on the card yet';
  }, auto);
}

function macSave() {
  const i = macSel, text = macText(i), name = macCard && macCard[i] ? macCard[i].name : macName(i);
  const problem = macProblem(text);
  if (problem) { prbFileStatus(problem, 'err', 'macStatus'); return; }
  return macJob('Uploading ' + name + '…', async () => {
    prbCheckUpload();
    if (!macCard) throw new Error('The card has not been read yet. Click REFRESH first');
    try { macCard[i] = { name, text: await fileUpload(name, text) }; }
    catch(e) {
      // The old macro may be gone, so its button must not stay
      try { macCard[i] = { name, text: await prbReadText(name) }; }
      catch(_) { macCard[i] = null; macRead = false; }
      throw e;
    }
    if (macDrafts[i] === text) delete macDrafts[i];
    return name + ' uploaded and checked' + (macTitle(text) ? '' : '. It has no title, so its button shows the file name');
  });
}

function macDelete() {
  const i = macSel, file = macCard && macCard[i];
  if (!file || !confirm(`Delete ${macTitle(file.text) || 'this macro'} (${file.name}) from the card?`)) return;
  return macJob('Deleting ' + file.name + '…', async () => {
    await linkCommand('$FD=/' + file.name);
    macCard[i] = null;
    return file.name + ' deleted';
  });
}

// ── Editor ────────────────────────────────────────────────────────────────────
function macSetDraft(i, text) {
  if (text === macCardText(i)) delete macDrafts[i];
  else macDrafts[i] = text;
}
function macEdited() { macSetDraft(macSel, document.getElementById('macEditor').value); macRender(); }
function macUndo() { delete macDrafts[macSel]; macRender(); }
function macSelect(i) { macSel = i; macRender(); }

function macReplaceText(text) {
  if (macDrafts[macSel] && !confirm('Replace your changes that are not uploaded yet?')) return;
  macSetDraft(macSel, text);
  macRender();
}
function macLoadStarter(select) {
  const starter = MAC_STARTERS[select.value];
  select.value = '';
  if (starter) macReplaceText(starter.text);
}
async function macOpenLocal(input) {
  const file = input.files[0];
  if (!file) return;
  const text = (await file.text()).replace(/\r\n/g, '\n');
  input.value = '';
  macReplaceText(text);
}

// ── Rendering ─────────────────────────────────────────────────────────────────
function macRender() {
  const list = document.getElementById('macList');
  list.innerHTML = '';
  for (let i = 0; i < MAC_COUNT; i++) {
    const file = macCard && macCard[i], text = macText(i), state = [macName(i)];
    if (file) state.push(file.text.trim() ? 'on the card' : 'empty file on the card');
    if (i in macDrafts) state.push('edited, not uploaded');
    const div = document.createElement('div');
    div.className = 'prb-file' + (i === macSel ? ' active' : '');
    div.textContent = `${i + 1}. ` + (macTitle(text) || (text.trim() ? 'No title' : 'Free'));
    const small = document.createElement('small');
    small.textContent = state.join(' · ');
    div.appendChild(small);
    div.onclick = () => macSelect(i);
    list.appendChild(div);
  }
  const ed = document.getElementById('macEditor'), text = macText(macSel);
  if (ed.value !== text) ed.value = text;
  ed.readOnly = prbFileBusy;
  const set = (id, disabled) => { document.getElementById(id).disabled = disabled; };
  ['macRefreshBtn', 'macSaveBtn', 'macStarter', 'macOpenBtn'].forEach(id => set(id, prbFileBusy));
  set('macUndoBtn', prbFileBusy || !(macSel in macDrafts));
  set('macDeleteBtn', prbFileBusy || !(macCard && macCard[macSel]));
  macRenderButtons();
}

// The Macros module on the RUN page: one button for each macro on the card
function macRenderButtons() {
  const grid = document.getElementById('macroGrid');
  grid.innerHTML = '';
  (macCard || []).forEach((file, i) => {
    if (!file || !file.text.trim()) return;
    const btn = document.createElement('button');
    btn.className = 'macro-btn' + (macRun && macRun.slot === i ? ' running' : '');
    btn.textContent = macTitle(file.text) || file.name;
    btn.onclick = () => macStart(i);
    grid.appendChild(btn);
  });
  document.getElementById('macroNote').textContent = grid.children.length ? ''
    : !connected ? 'Connect to load the macros from the SD card.'
    : macCard ? 'No macros on the SD card. Add them on the MACROS tab.'
    : macRead && !prbFileBusy ? 'The SD card could not be read. See the MACROS tab.'
    : 'The macros load when the machine is idle.';
  macUpdateButtons();
}

function macUpdateButtons() {
  const ready = macReady();
  document.querySelectorAll('#macroGrid .macro-btn').forEach(b => { b.disabled = !ready; });
}

document.getElementById('macStarter').innerHTML = '<option value="">Load a starter…</option>' +
  MAC_STARTERS.map((s, i) => `<option value="${i}">${s.name}</option>`).join('');
