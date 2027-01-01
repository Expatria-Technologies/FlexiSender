// ═══════════════════════════════════════════════
// MACROS TAB — every macro on the controller's card, in groups, with an editor
// ═══════════════════════════════════════════════
// grblHAL looks for a macro in the root folder first, then in /littlefs, the controller's own flash memory.
// A file is known by its key: the path without the first slash, in small letters. The card may keep names in capitals
const MAC_JOG3K = ['Up', 'Down', 'Left', 'Right', 'Raise', 'Lower', 'Home'];   // the buttons of the pendant, from P3000 on
const MAC_JOG3K_COUNT = 11;
const MAC_ATC = {
  'tc.macro':   'Tool change, runs on M6',
  'ts.macro':   'Tool select, runs on T',
  'p200.macro': 'Positions and probe setup',
  'p201.macro': 'Wait for the PicoHAL',
  'p390.macro': 'Fetch a tool from its pocket',
  'p391.macro': 'Return a tool to its pocket',
  'p392.macro': 'Load a tool by hand',
  'p393.macro': 'Unload a tool by hand',
  'p394.macro': 'Measure the tool length',
  'p395.macro': '',
  'p396.macro': '',
};
// always: names that are listed when they are not on the card
const MAC_GROUPS = [
  { id: 'button', name: 'FlexiSender', always: Array.from({ length: MAC_COUNT }, (_, i) => macName(i)),
    has: leaf => macSlot(leaf) >= 0,
    note: 'Each of these has its own button in the Macros module on the RUN page. The first line sets the name on the button: (TITLE: Spindle warm-up). A macro needs no end line. M30 also works, but it stops the spindle and coolant and switches to G54.' },
  { id: 'jog3k', name: 'Jog3K', always: Array.from({ length: MAC_JOG3K_COUNT }, (_, i) => `P${3000 + i}.macro`),
    has: leaf => /^p30\d\d\.macro$/.test(leaf),
    note: 'The Jog3K pendant runs these. Hold SL1 or SL2 and press the button. A first line such as (TITLE: Go to the vise) sets the name in this list.' },
  { id: 'atc', name: 'FlexiHAL ATC', always: [],
    has: leaf => leaf in MAC_ATC,
    note: 'The tool changer runs these. New values in P200.macro only count once it has run again, with G65 P200 or at the next start of the controller.' },
  { id: 'probe', name: 'Probing', always: null,   // PRB_DEFAULTS, which is filled in later
    has: leaf => /^probe_.*\.macro$/.test(leaf),
    note: 'The routines on the PROBING tab run these. They need all of the scripts that come with FlexiSender.' },
  { id: 'other', name: 'Other macros', always: [], has: () => true,
    note: 'Run a macro with a number from 100 up with G65, such as G65 P500 for P500.macro. Run one with a name with an O word, such as o<name> call.' },
];
const MAC_GROUPS_KEY = 'fs-macro-groups';

let macFiles = null;         // key → { path, size, text }, null until read. No text: not read yet
let macRead = false;         // the card was read, or could not be, since connecting
let macFailed = false;       // the last read failed
let macCheckDue = false;     // the PROBING tab was opened, so look at the card again
let macDrafts = {};          // key → edited text not uploaded yet
let macNew = {};             // key → name of a macro that was added here and is not on the card
let macSel = 'button1.macro';
let macTried = new Set();    // keys that could not be read, so that they are not tried again and again
let macClosed = new Set(['probe']);   // groups that are folded in the list

const macLeaf = key => key.replace(/^littlefs\//, '');
const macGroup = key => MAC_GROUPS.find(g => g.has(macLeaf(key)));
const macAlways = g => g.always || Object.keys(PRB_DEFAULTS);
function macFile(key) { return macFiles && macFiles[key] || null; }
// Key of the file that grblHAL uses for this name, or null when it isn't there
function macFind(name) {
  const leaf = name.toLowerCase();
  return macFile(leaf) ? leaf : macFile('littlefs/' + leaf) ? 'littlefs/' + leaf : null;
}
// An interrupted upload leaves an empty file. That counts as missing for a probing script
function macMissing(name) { const file = macFile(macFind(name)); return !file || !file.size; }
function macMissingScripts() { return macFiles ? Object.keys(PRB_DEFAULTS).filter(macMissing) : []; }
// The name to show, and to give a file that is uploaded
function macPath(key) {
  const file = macFile(key);
  return file ? file.path : macNew[key] || macAlways(macGroup(key)).find(n => n.toLowerCase() === key) || key;
}
function macUnread(key) { const file = macFile(key); return !!file && file.text === undefined && !(key in macDrafts); }

// The text on the card, or else the default of a probing script
function macBase(key) {
  const file = macFile(key), def = PRB_DEFAULTS[macLeaf(key)];
  return file && (file.size || def === undefined) ? file.text : def ?? '';
}
function macText(key) { return macDrafts[key] ?? macBase(key) ?? ''; }

function macKeys() {
  const always = MAC_GROUPS.flatMap(g => macAlways(g)).filter(n => !macFind(n)).map(n => n.toLowerCase());
  return [...new Set([...always, ...Object.keys(macFiles || {}), ...Object.keys(macNew), ...Object.keys(macDrafts)])]
    .sort((a, b) => macLeaf(a).localeCompare(macLeaf(b), 'en', { numeric: true }) || a.length - b.length);
}

// ── Files on the card ─────────────────────────────────────────────────────────
function macStatus(text, cls) { prbFileStatus(text, cls, 'macStatus'); }
function macJob(text, job, quiet) { return prbFileJob(text, job, 'macStatus', quiet); }

// keep: known texts stay, when the size is still the same
async function macList(keep) {
  const files = {};
  for (const f of await prbReadFolder('macro', true)) {
    const key = f.name.toLowerCase(), old = macFile(key);
    files[key] = { path: f.name, size: f.size, text: !f.size ? '' : keep && old && old.size === f.size ? old.text : undefined };
  }
  return files;
}

async function macReadText(files, key) {
  if (files[key].text === undefined) files[key].text = await prbReadText(files[key].path);
}

function macTabOpen() { return document.getElementById('tabpanel-macros').classList.contains('active'); }
// The list shows the titles of the pendant's macros, and which probing scripts differ from the default
function macShowsText(key) { return ['jog3k', 'probe'].includes(macGroup(key).id); }

// auto: a read that the user did not ask for
function macLoad(auto) {
  return macJob('Reading the macros…', async () => {
    macRead = true; macCheckDue = false;
    macTried.clear();
    try {
      const files = await macList(auto), all = !auto || macTabOpen();
      for (const key in files) if (macSlot(macLeaf(key)) >= 0 || all && macShowsText(key)) await macReadText(files, key);
      macFiles = files; macFailed = false;
    } catch(e) {
      if (e.message === 'Stopped') macRead = false;   // try again later
      else { macFiles = null; macFailed = true; }
      throw e;
    }
    Object.keys(macNew).forEach(key => { if (macFile(key)) delete macNew[key]; });
    Object.keys(macDrafts).forEach(key => macSetDraft(key, macDrafts[key]));
    const n = Object.keys(macFiles).length;
    return auto ? '' : n ? `${n} macro${n > 1 ? 's' : ''} on the card` : 'There are no macros on the card yet';
  }, auto);
}

// Reads what the tab shows and was not read before
function macReadShown() {
  if (!macFiles || !macTabOpen()) return;
  const keys = [macSel, ...Object.keys(macFiles).filter(macShowsText)].filter(key => macUnread(key) && !macTried.has(key));
  if (!keys.length) return;
  return macJob('Reading ' + (keys.length > 1 ? 'the macros…' : macPath(keys[0]) + '…'), async () => {
    keys.forEach(key => macTried.add(key));
    for (const key of keys) if (macFile(key)) await macReadText(macFiles, key);
    macStatus('');
  });
}

// The PROBING tab was opened. The card may have been changed or taken out since it was read
function macCheckCard() {
  if (!connected) return;
  macCheckDue = true;
  macReadWhenFree();
}

// Called with each status report
function macReadWhenFree() {
  if (!prbNewOpt || !macReady() || sentQueue.length || settingsLoading() || ttPhase !== 'idle') return;
  if (!macRead || macCheckDue) macLoad(true);
  else macReadShown();
}

function macFilesOnClose() {
  macFiles = null; macRead = macFailed = macCheckDue = false;   // the next connection may be to another controller
  macTried.clear();
  macStatus('');
}

// Runs inside a job. The path of a file on the card keeps its letters
async function macUpload(key, text) {
  const path = macPath(key);
  const put = text => { macFiles[key] = { path, size: text.length, text }; };
  try { put(await fileUpload(path, text)); }
  catch(e) {
    // The old macro may be gone, so a button for it must not stay
    try { put(await prbReadText(path)); }
    catch(_) { delete macFiles[key]; macRead = false; }
    throw e;
  }
  delete macNew[key];
}

function macSave() {
  const key = macSel, text = macText(key), group = macGroup(key).id;
  const problem = group === 'button' ? macProblem(text) : text.trim() ? '' : 'The macro is empty';
  if (problem) { macStatus(problem, 'err'); return; }
  return macJob('Uploading ' + macPath(key) + '…', async () => {
    prbCheckUpload();
    if (!macFiles) throw new Error('The card has not been read yet. Click REFRESH first');
    await macUpload(key, text);
    if (macDrafts[key] === text) delete macDrafts[key];
    return macPath(key) + ' uploaded and checked' + (/[^\x00-\x7f]/.test(text) ? '. Special characters became plain ones' : '') + (group !== 'button' || macTitle(text) ? '' : '. It has no title, so its button shows the file name');
  });
}

function macDelete() {
  const key = macSel, file = macFile(key);
  if (!file) return;
  const used = { atc: ' The tool changer needs it.', probe: ' The probing routines need it.' }[macGroup(key).id] || '';
  if (!confirm(`Delete ${macTitle(file.text || '') || 'this macro'} (${file.path}) from the card?${used}`)) return;
  return macJob('Deleting ' + file.path + '…', async () => {
    await linkCommand('$FD=/' + file.path);
    delete macFiles[key];
    return file.path + ' deleted';
  });
}

// ── Editor ────────────────────────────────────────────────────────────────────
function macSetDraft(key, text) {
  if (text === macBase(key)) delete macDrafts[key];
  else macDrafts[key] = text;
}
function macEdited() { macSetDraft(macSel, document.getElementById('macEditor').value); macRender(); }
function macUndo() { delete macDrafts[macSel]; delete macNew[macSel]; macRender(); macReadWhenFree(); }
function macLoadDefault() { macSetDraft(macSel, PRB_DEFAULTS[macLeaf(macSel)]); macRender(); }

function macSelect(key) {
  macSel = key;
  macTried.delete(key);
  macRender();
  if (macUnread(key)) {
    macReadWhenFree();
    if (!prbFileBusy) macStatus(`${macPath(key)} can be read once the machine is idle`);
  }
}

function macReplaceText(text) {
  if (macSel in macDrafts && !confirm('Replace your changes that are not uploaded yet?')) return;
  macSetDraft(macSel, text);
  macRender();
}
function macLoadStarter(select) {
  const starter = MAC_STARTERS[select.value];
  select.value = '';
  if (starter) macReplaceText(starter.text);
}
async function macPickedFile(input) {
  const file = input.files[0];
  if (!file) return null;
  const text = (await file.text()).replace(/\r\n/g, '\n');
  input.value = '';
  return { name: file.name, text };
}
async function macOpenLocal(input) {
  const file = await macPickedFile(input);
  if (file) macReplaceText(file.text);
}

// Selects the macro with this name, and adds it when there is none. Returns false when the name can't be used
function macAdd(text) {
  const name = text.trim().replace(/^\/+/, '').replace(/\.macro$/i, '') + '.macro', key = name.toLowerCase();
  if (!/^[\w-][\w.-]*\.macro$/i.test(name) || name.length > 40) {
    macStatus('A name can have letters, digits, - and _, such as P500', 'err');
    return false;
  }
  const at = macFind(name) || key;
  if (!macKeys().includes(at)) macNew[at] = name;
  macStatus('');
  macOpenGroup(macGroup(at).id);
  macSelect(at);
  document.querySelector('#macList .active').scrollIntoView({ block: 'nearest' });
  return true;
}
function macAddTyped() {
  const input = document.getElementById('macNewName');
  if (macAdd(input.value)) { input.value = ''; document.getElementById('macEditor').focus(); }
}
async function macAddFile(input) {
  const file = await macPickedFile(input);
  if (file && macAdd(file.name)) macReplaceText(file.text);
}

// ── List ──────────────────────────────────────────────────────────────────────
try { macClosed = new Set(JSON.parse(localStorage.getItem(MAC_GROUPS_KEY)) || macClosed); } catch(_) {}
function macSaveGroups() { try { localStorage.setItem(MAC_GROUPS_KEY, JSON.stringify([...macClosed])); } catch(_) {} }
function macOpenGroup(id) { macClosed.delete(id); macSaveGroups(); }
function macToggleGroup(id) {
  if (!macClosed.delete(id)) macClosed.add(id);
  macSaveGroups();
  macRender();
  document.querySelector(`#macList .mac-group[data-group="${id}"]`).focus();
}

// From the PROBING tab
function macShowScripts() {
  macOpenGroup('probe');
  macSelect('probe_begin.macro');
  switchTab('macros');
  document.querySelector('#macList .active').scrollIntoView({ block: 'center' });
}

// The two lines of a macro in the list
function macLabel(key, group) {
  const leaf = macLeaf(key), file = macFile(key), text = macText(key), title = macTitle(text);
  const named = title || (text.trim() || macUnread(key) ? 'No title' : 'Free');
  const def = PRB_DEFAULTS[leaf], about = [];
  let name = macPath(key);
  if (group.id === 'button') { about.push(name); name = `${macSlot(leaf) + 1}. ${named}`; }
  else if (group.id === 'jog3k') {
    const button = MAC_JOG3K[leaf.slice(1, 5) - 3000];
    if (button) { about.push(name); name = `${button}: ${named}`; }
    else about.push(named);
  }
  else if (MAC_ATC[leaf]) about.push(MAC_ATC[leaf]);
  else if (title) about.push(title);

  if (!macFiles) { if (def !== undefined) about.push('default'); }
  else if (!file) { if (def !== undefined) about.push('not installed'); else if (key in macNew) about.push('new'); }
  else if (!file.size) about.push(def === undefined ? 'empty file' : 'not installed');
  else if (macFind(leaf) !== key) about.push('not used, the one on the card comes first');
  else if (def === undefined) about.push(key === leaf ? 'on the card' : 'in flash memory');
  else about.push(file.text === undefined ? 'installed' : file.text === def ? 'installed, default' : 'installed, differs from default');
  return { name, about: about.join(' · ') };
}

function macRenderList() {
  const list = document.getElementById('macList'), keys = macKeys(), top = list.scrollTop;
  list.innerHTML = '';
  for (const g of MAC_GROUPS) {
    const own = keys.filter(key => macGroup(key) === g);
    if (!own.length) continue;
    const open = !macClosed.has(g.id), used = own.filter(key => macFile(key) && macFile(key).size).length;
    const head = document.createElement('button');
    head.className = `mac-group ${g.id}`;
    head.dataset.group = g.id;
    head.setAttribute('aria-expanded', open);
    head.textContent = g.name;
    const count = document.createElement('span');
    count.textContent = !macFiles ? '' : used === own.length ? used : `${used} of ${own.length}`;
    head.appendChild(count);
    head.onclick = () => macToggleGroup(g.id);
    list.appendChild(head);
    if (open) own.forEach(key => {
      const { name, about } = macLabel(key, g), div = document.createElement('div');
      div.className = `mac-file ${g.id}` + (key === macSel ? ' active' : '');
      div.textContent = name;
      const small = document.createElement('small');
      small.textContent = about;
      if (key in macDrafts) {
        const edited = document.createElement('b');
        edited.textContent = (about ? ' · ' : '') + 'edited, not uploaded';
        small.appendChild(edited);
      }
      div.appendChild(small);
      div.onclick = () => macSelect(key);
      list.appendChild(div);
    });
  }
  list.scrollTop = top;
}

function macRender() {
  if (!macKeys().includes(macSel)) macSel = macKeys().find(key => macSlot(macLeaf(key)) === 0);
  macRenderList();
  const el = id => document.getElementById(id), group = macGroup(macSel), unread = macUnread(macSel);
  const isScript = macLeaf(macSel) in PRB_DEFAULTS;
  el('macTitle').className = 'mac-title ' + group.id;
  el('macTitle').textContent = `${group.name}: ${macPath(macSel)}`;
  el('macNote').textContent = group.note;

  const ed = el('macEditor'), text = macText(macSel);
  if (ed.value !== text) ed.value = text;
  ed.readOnly = prbFileBusy || unread;
  ed.placeholder = unread ? 'Not read from the card yet' : ['button', 'jog3k'].includes(group.id) ? '(TITLE: Name of the macro)' : '';

  const show = (id, on) => { el(id).style.display = on ? '' : 'none'; };
  show('macDefaultBtn', isScript);
  show('macStarter', group.id === 'button' || group.id === 'jog3k');
  const set = (id, disabled) => { el(id).disabled = disabled; };
  ['macRefreshBtn', 'macNewBtn', 'macAddBtn', 'macUpdateBtn'].forEach(id => set(id, prbFileBusy));
  // INSTALL stands out while scripts are missing, and has nothing to do once all are there
  const missing = macMissingScripts().length;
  el('macInstallBtn').classList.toggle('primary', missing > 0);
  set('macInstallBtn', prbFileBusy || !!macFiles && !missing);
  ['macSaveBtn', 'macStarter', 'macOpenBtn', 'macDefaultBtn'].forEach(id => set(id, prbFileBusy || unread));
  set('macCopyBtn', unread);
  set('macUndoBtn', prbFileBusy || !(macSel in macDrafts || macSel in macNew));
  set('macDeleteBtn', prbFileBusy || !macFile(macSel));
  macRenderButtons();
  prbShowWarning();
}

document.getElementById('macStarter').innerHTML = '<option value="">Load a starter…</option>' +
  MAC_STARTERS.map((s, i) => `<option value="${i}">${s.name}</option>`).join('');
