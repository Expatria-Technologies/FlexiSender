// ── Scripts: defaults ─────────────────────────────────────────────────────────
const PRB_DEFAULTS = {};     // file name → text, filled in by the files in probing-scripts/

let prbFiles = null;         // names on the controller, null until listed
let prbText = {};            // file name → text on the controller, when known
let prbDrafts = {};          // file name → edited text not uploaded yet
let prbFile = 'probe_begin.macro';
let prbFileBusy = false;

function prbListFiles() {
  return prbFileJob('Reading the scripts…', async () => {
    const files = await prbReadNames(), text = {};
    for (const f of files) if (f in PRB_DEFAULTS) text[f] = await prbReadText(f);
    prbFiles = files; prbText = text;
    const missing = Object.keys(PRB_DEFAULTS).filter(f => !files.includes(f)).length;
    return missing ? `${missing} of ${Object.keys(PRB_DEFAULTS).length} probing scripts are not installed` : 'All probing scripts are installed';
  });
}

async function prbUpload(name, text) {
  prbText[name] = await fileUpload(name, text);
  if (prbFiles && !prbFiles.includes(name)) prbFiles.push(name);
}

function prbInstallMissing() {
  return prbFileJob('Installing…', async () => {
    prbCheckUpload();
    const files = await prbReadNames();
    const missing = Object.keys(PRB_DEFAULTS).filter(f => !files.includes(f));
    for (const [i, f] of missing.entries()) {
      prbFileStatus(`Uploading ${f} (${i + 1} of ${missing.length})…`, 'run');
      await prbUpload(f, PRB_DEFAULTS[f]);
    }
    return missing.length ? `${missing.length} scripts installed and checked` : 'Nothing to install. Scripts already on the controller were left as they are.';
  });
}

// Brings every script to the default text. A routine that corrects its zero for a rotated WCS relies on
// the others, and probe_begin allows it to run there. So that one goes last, in case this is interrupted
function prbUpdateAll() {
  if (!confirm('Replace every probing script on the controller with the version in FlexiSender? Changes you made to them are lost.')) return;
  return prbFileJob('Checking the scripts…', async () => {
    prbCheckUpload();
    const files = await prbReadNames(), old = [], last = 'probe_begin.macro';
    for (const f of [...Object.keys(PRB_DEFAULTS).filter(f => f !== last), last])
      if (!files.includes(f) || await prbReadText(f) !== PRB_DEFAULTS[f]) old.push(f);
    for (const [i, f] of old.entries()) {
      prbFileStatus(`Uploading ${f} (${i + 1} of ${old.length})…`, 'run');
      await prbUpload(f, PRB_DEFAULTS[f]);
    }
    Object.keys(PRB_DEFAULTS).forEach(f => { prbText[f] = PRB_DEFAULTS[f]; delete prbDrafts[f]; });
    return old.length ? `${old.length} scripts updated and checked` : 'All scripts were already up to date';
  });
}

function prbSaveFile() {
  const name = prbFile, text = prbCurrentText(name);
  return prbFileJob('Uploading ' + name + '…', async () => {
    prbCheckUpload();
    await prbUpload(name, text);
    if (prbDrafts[name] === text) delete prbDrafts[name];
    return name + ' uploaded and checked';
  });
}

// True for a script on the controller that has not been read yet
function prbUnread(name) { return !!prbFiles && prbFiles.includes(name) && !(name in prbText) && !(name in prbDrafts); }

function prbSelectFile(name) {
  prbFile = name;
  prbRenderFiles();
  if (prbUnread(name)) prbFileJob('Reading ' + name + '…', async () => {
    prbText[name] = await prbReadText(name);
    return name + ' read from the controller';
  });
}

// ── Scripts: editor ───────────────────────────────────────────────────────────
function prbCurrentText(name) { return prbDrafts[name] ?? prbText[name] ?? PRB_DEFAULTS[name] ?? ''; }

function prbRenderFiles() {
  const names = [...new Set([...Object.keys(PRB_DEFAULTS), ...(prbFiles || []), ...Object.keys(prbDrafts)])].sort();
  const list = prbEl('prbFileList');
  list.innerHTML = '';
  names.forEach(name => {
    const state = [];
    if (prbFiles) {
      if (!prbFiles.includes(name)) state.push('Not installed');
      else if (!(name in PRB_DEFAULTS)) state.push('Your own script');
      else state.push(prbText[name] === PRB_DEFAULTS[name] ? 'Installed' : 'Installed, differs from default');
    } else state.push('Default');
    if (name in prbDrafts) state.push('edited, not uploaded');
    const div = document.createElement('div');
    div.className = 'prb-file' + (name === prbFile ? ' active' : '');
    div.textContent = name;
    const small = document.createElement('small');
    small.textContent = state.join(' · ');
    div.appendChild(small);
    div.onclick = () => prbSelectFile(name);
    list.appendChild(div);
  });
  const ed = prbEl('prbEditor'), text = prbCurrentText(prbFile);
  if (ed.value !== text) ed.value = text;
  ['prbRefreshBtn', 'prbInstallBtn', 'prbUpdateBtn', 'prbSaveBtn'].forEach(id => { prbEl(id).disabled = prbFileBusy; });
  if (prbUnread(prbFile)) prbEl('prbSaveBtn').disabled = true;
  ed.readOnly = prbFileBusy || prbUnread(prbFile);
  prbEl('prbDefaultBtn').disabled = !(prbFile in PRB_DEFAULTS);
}

function prbSetDraft(name, text) {
  // Without a listing, the default is the best guess at what is on the controller
  if (text === (prbText[name] ?? PRB_DEFAULTS[name])) delete prbDrafts[name];
  else prbDrafts[name] = text;
}
function prbEdited() { prbSetDraft(prbFile, prbEl('prbEditor').value); prbRenderFiles(); }
function prbLoadDefault() { prbSetDraft(prbFile, PRB_DEFAULTS[prbFile]); prbRenderFiles(); }

async function prbOpenLocal(input) {
  const file = input.files[0];
  if (!file) return;
  prbSetDraft(file.name, (await file.text()).replace(/\r\n/g, '\n'));
  prbFile = file.name;
  input.value = '';
  prbRenderFiles();
}

function prbDownload() { fileDownload(prbFile, prbCurrentText(prbFile)); }

function fileDownload(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

window.addEventListener('beforeunload', e => { if (Object.keys(prbDrafts).length || Object.keys(macDrafts).length) e.preventDefault(); });
