// ═══════════════════════════════════════════════
// MACHINE SETTINGS
// ═══════════════════════════════════════════════
// The probe settings and the camera offset describe the machine, so they are kept in a file
// on the controller's card. The browser keeps a copy to work with. Each sync reads the file,
// takes over what is different there, and writes back what was changed on this device.
const MST_FILE = 'flexisender.json';
const MST_WAIT_TEXT = 'The machine settings are still being read from the SD card. Try again in a moment';
const MST_SAVE_DELAY = 2000;   // ms after the last change, so that typing does not save each digit

const MST_FIELDS = [
  ...PRB_PARAMS.filter(p => p.key).map(p => ({ key: p.key, label: p.label, def: p.def,
    ok: v => prbInRange(v, p.check), text: () => prbValues[p.key].trim(), set: v => prbPutValue(p.key, v) })),
  ...['X', 'Y'].map(a => ({ key: 'cam' + a, label: `Camera offset ${a} (mm)`, def: 0,
    ok: Number.isFinite, text: () => String(a === 'X' ? camOffsetX : camOffsetY), set: v => camSetOffset(a, v) })),
];

// What this browser knows about the file, kept between visits:
// id      which file it was, so that another machine's file is not taken for it
// base    its values at the last sync. A value here that differs was changed on this device
// writing the values of an upload that has not been confirmed. An interrupted one empties the file
// declined  the user did not want a new file
let mstStore = { base: {} };
try { mstStore = { ...mstStore, ...JSON.parse(localStorage.getItem('fs-machine') || '{}') }; } catch(_) {}
function mstSaveStore() { try { localStorage.setItem('fs-machine', JSON.stringify(mstStore)); } catch(_) {} }

// '' until read, then ok, missing, damaged, nocard, noupload (firmware without YMODEM) or failed
let mstState = '';
let mstBusy = false;
let mstDue = 0;              // when to sync again, 0 for never
let mstTries = 0;
let mstApproved = false;     // the user wants this device's values in the file
let mstDismissed = false;    // the question about the present state was closed
let mstProblem = '';
let mstReplaced = {};        // key → { from, to }, until the user has seen it

function mstUsable(f, v) { return typeof v === 'number' && f.ok(v); }

// The usable values on this device, by key
function mstLocal() {
  const values = {};
  MST_FIELDS.forEach(f => {
    const text = f.text(), v = +Number(text).toFixed(4);
    if (text !== '' && f.ok(v)) values[f.key] = v;
  });
  return values;
}

// True while the values on this device may not be the machine's
function mstWaiting() { return connected && !!prbNewOpt && !mstState; }

function mstSetState(state) {
  if (state !== mstState) mstDismissed = false;
  mstState = state;
}

// Called after each change on this device
function mstTouch() {
  if (mstState === 'ok') { mstDue = Date.now() + MST_SAVE_DELAY; mstTries = 0; }
  mstRender();
}

function mstOnStatus() {
  if (mstState && !(mstDue && Date.now() >= mstDue)) return;
  if (!mstState && mstDue && Date.now() < mstDue) return;
  // The macros are read first
  if (macRead && prbNewOpt && macReady() && !sentQueue.length && !settingsLoading() && ttPhase === 'idle') mstSync();
}

function mstOnClose() {
  mstState = ''; mstDue = 0; mstTries = 0; mstApproved = false; mstDismissed = false;
  mstRender();
}

// ── Reading and writing the file ──────────────────────────────────────────────
// Returns { id, values }, or null when the text is not a complete settings file
function mstParse(text) {
  try {
    const { id, values } = JSON.parse(text);
    return typeof id === 'string' && values && typeof values === 'object' ? { id, values } : null;
  } catch(_) { return null; }
}

async function mstSync() {
  mstBusy = true;
  mstDue = 0;
  let started = false;
  await prbFileJob('', async () => {
    started = true;
    try { await mstSyncFile(); }
    catch(e) {
      if (!connected) return;
      mstProblem = e.message.replace(/\. The copy of .*/, '');
      log('info', 'Machine settings: ' + mstProblem);
      if (e.message.startsWith('Stopped') || ++mstTries < 4) mstDue = Date.now() + 3000 * (mstTries || 1);
      else { mstSetState('failed'); mstDismissed = false; }
    }
  }, 'mstStatus', true);
  if (!started && connected) mstDue = mstDue || Date.now() + 1000;   // something else came first
  mstBusy = false;
  mstRender();
}

async function mstSyncFile() {
  let files;
  try { files = await prbReadFolder('json'); }
  catch(e) {
    if (!e.message.includes('could not be listed')) throw e;
    mstSetState('nocard');
    return;
  }
  const file = files.find(f => f.name.toLowerCase() === MST_FILE);
  const card = file ? mstParse(await prbReadText(file.name)) : null;
  let id, values;
  if (card) {
    const { edits, unreadable } = mstTake(card);
    id = card.id;
    values = { ...card.values, ...(mstApproved ? mstLocal() : edits) };
    mstSetState(unreadable && !mstApproved ? 'damaged' : 'ok');
    if (Object.keys(values).every(k => values[k] === card.values[k])) { mstDone(); return; }
  } else if (file && mstStore.writing) {
    // An upload from this device was cut off, which leaves the file empty. Repeat it
    id = mstStore.id;
    values = { ...mstStore.writing, ...mstLocal() };
    mstSetState('ok');
    log('info', 'Machine settings: repeating a save that was interrupted');
  } else if (mstApproved) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
    values = mstLocal();
    mstStore.base = {};
  } else {
    mstSetState(file ? 'damaged' : prbNewOpt.includes('YM') ? 'missing' : 'noupload');
    return;
  }
  if (!prbNewOpt.includes('YM')) { mstSetState('noupload'); return; }
  mstStore.id = id;
  mstStore.writing = values;
  mstSaveStore();
  await fileUpload(MST_FILE, JSON.stringify({ about: 'FlexiSender machine settings', id, values }, null, 1));
  MST_FIELDS.forEach(f => { if (mstUsable(f, values[f.key])) mstStore.base[f.key] = values[f.key]; });
  delete mstStore.declined;
  if (!card) mstSetState('ok');
  log('info', 'Machine settings saved on the SD card');
  mstDone();
}

function mstDone() {
  delete mstStore.writing;
  mstSaveStore();
  mstApproved = false; mstTries = 0; mstProblem = '';
}

// Takes over the values from the file. Returns the ones that were changed on this device since
// the last sync and not in the file. When both changed, the file wins.
// unreadable: the file has no usable value for some fields, which stay as they are here
function mstTake(card) {
  const local = mstLocal(), same = card.id === mstStore.id, base = {}, edits = {};
  const { writing = {} } = mstStore;
  let unreadable = false;
  MST_FIELDS.forEach(f => {
    const v = card.values[f.key], mine = local[f.key];
    const usable = mstUsable(f, v);
    // An upload may have arrived without its confirmation
    const was = !same ? undefined : usable && writing[f.key] === v ? v : mstStore.base[f.key];
    const edited = was !== undefined && mine !== undefined && mine !== was;
    base[f.key] = usable ? v : was ?? mine;
    if (!usable) {
      if (edited) edits[f.key] = mine;
      else unreadable = true;
    } else if (mine !== v) {
      if (edited && was === v) edits[f.key] = mine;
      else if (mine !== undefined || !mstState) {   // a field may be empty while the user types
        const from = mstReplaced[f.key] ? mstReplaced[f.key].from : f.text() || 'empty';
        log('info', `Machine settings: ${f.label} changed from ${f.text() || 'empty'} to ${v}, as on the SD card`);
        mstReplaced[f.key] = { from, to: v };
        f.set(v);
      }
    }
  });
  mstStore.id = card.id;
  mstStore.base = base;
  mstSaveStore();
  return { edits, unreadable };
}

// ── Notices and the card on the OPTIONS tab ───────────────────────────────────
// Saves this device's values in a new or damaged file, or tries again after a failure
function mstSave() {
  if (mstState === 'missing' || mstState === 'damaged') mstApproved = true;
  mstDue = Date.now(); mstTries = 0; mstDismissed = true;
  mstRender();
}

function mstNotNow() {
  mstDismissed = true;
  if (mstState === 'missing') { mstStore.declined = true; mstSaveStore(); }
  mstRender();
}

function mstDismissChanged() { mstReplaced = {}; mstRender(); }

function mstRow(f, text) { return `<div>${esc(f.label)}: ${esc(text)}</div>`; }

function mstRender() {
  const set = (id, prop, value) => { document.getElementById(id)[prop] = value; };
  const show = (id, on) => document.getElementById(id).classList.toggle('show', on);
  const local = mstLocal();

  const replaced = MST_FIELDS.filter(f => mstReplaced[f.key]);
  show('mstChanged', replaced.length > 0);
  set('mstChangedList', 'innerHTML', replaced.map(f => mstRow(f, `${mstReplaced[f.key].from} → ${mstReplaced[f.key].to}`)).join(''));

  const own = MST_FIELDS.filter(f => local[f.key] !== undefined && local[f.key] !== f.def);
  const offsets = MST_FIELDS.filter(f => f.key === 'cal' || f.key.startsWith('cam'));
  const verb = mstStore.writing ? 'saved' : 'read';
  const status = {
    '': connected ? 'Waiting for the machine to be idle to read the SD card.'
      : 'Not connected. Changes stay in this browser and are saved on the card after you connect.',
    ok: MST_FIELDS.some(f => local[f.key] !== undefined && local[f.key] !== mstStore.base[f.key])
      ? 'A change is waiting to be saved. This happens when the machine is idle.' : 'Saved on the SD card.',
    missing: 'Not on the SD card yet. The values are kept in this browser only.',
    damaged: 'The file on the SD card is empty or damaged. The values from this browser are in use.',
    nocard: 'No SD card could be read. The values are kept in this browser only.',
    noupload: 'This firmware cannot receive files, because it was built without YMODEM (SDCARD_ENABLE 2). Changes are kept in this browser only.',
    failed: `The settings could not be ${verb}: ${mstProblem}. The values from this browser are in use.`,
  }[mstState];
  set('mstStatus', 'textContent', status);
  set('mstStatus', 'className', 'prb-status ' + ({ ok: 'ok', damaged: 'err', failed: 'err' }[mstState] || ''));
  const action = { missing: 'Save to controller', damaged: 'Save to controller', failed: 'Try again', nocard: 'Try again' }[mstState];
  set('mstBtn', 'textContent', action || '');
  document.getElementById('mstBtn').style.display = action && !mstApproved ? '' : 'none';

  // A device that was never set up has nothing worth asking about
  const ask = !mstDismissed && !mstBusy && (mstState === 'damaged' || mstState === 'failed' ||
    mstState === 'missing' && !mstStore.declined && own.length > 0);
  show('mstAsk', ask);
  if (!ask) return;
  set('mstAskText', 'textContent', mstState === 'missing'
    ? 'The machine settings are not on the SD card yet. Save the values from this device there, so that every device uses them?'
    : `${mstState === 'failed' ? `The machine settings could not be ${verb} (${mstProblem}).` : 'The machine settings on the SD card are empty or damaged.'} This device uses its own values. Check them before you probe or use the camera:`);
  set('mstAskList', 'innerHTML', [...new Set(mstState === 'missing' ? own : [...offsets, ...own])].map(f => mstRow(f, f.text() || 'empty')).join(''));
  set('mstAskSave', 'textContent', action);
}
