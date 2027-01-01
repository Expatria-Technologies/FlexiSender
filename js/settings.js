// ═══════════════════════════════════════════════
// SETTINGS ENGINE — GrblHAL $ESH protocol
//
// Load sequence:
//   1. $EG  → [SETTINGGROUP:id|parent_id|name]  — group tree
//   2. $ESH → tab-separated lines with ALL info including descriptions:
//             id\tname\tunit\tdatatype\tformat\tdescription\tmin\tmax
//   3. $$   → $N=value  — current values
//
// $ESH datatype strings:
//   bool | bitfield | xbitfield | radiobuttons | axismask
//   integer | float | string | password | ipv4
// ═══════════════════════════════════════════════

let settingsGroups   = {};
let settingsDefs     = {};
let settingsValues   = {};
let settingsDirty    = {};
let activeGroupId    = null;
let settingsLoaded   = false;
let esPhase          = 'idle';   // 'groups' | 'defs' | 'values' | 'done'
let esPendingOks     = 0;
let settingsShown    = {};       // id → the result shown on its button, until it is cleared
let controllerAxes   = ['X','Y','Z'];

// dtype string → numeric code matching our widget switch
const DTYPE_MAP = {
  'bool':         0,
  'boolean':      0,
  'bitfield':     1,
  'xbitfield':    2,
  'radiobuttons': 3,
  'radio':        3,
  'axismask':     4,
  'integer':      5,
  'int':          5,
  'float':        6,
  'decimal':      6,
  'string':       7,
  'text':         7,
  'password':     8,
  'ipv4':         9,
};

function settingsLoading() { return esPhase !== 'idle' && esPhase !== 'done'; }

function loadSettings() {
  if (!connected) { log('info', 'Connect first'); return; }
  if (running || controllerBusy()) { log('info', (controllerBusy() || 'A job is running') + '. Read this again when it is over'); return; }
  const unsaved = Object.keys(settingsDirty);
  if (unsaved.length) log('info', 'Settings read again. Changes that were not written are gone: ' + unsaved.map(id => '$' + id).join(', '));
  settingsGroups = {}; settingsDefs = {}; settingsValues = {};
  settingsDirty = {}; activeGroupId = null; settingsLoaded = false;
  document.getElementById('settingsStatus').textContent = 'Reading groups\u2026';
  document.getElementById('settingsGroups').innerHTML =
    '<div class="settings-placeholder" style="height:200px"><div class="settings-placeholder-icon">\u21bb</div><div>Loading\u2026</div></div>';
  document.getElementById('settingsContent').innerHTML = '';
  esPhase = 'groups'; esPendingOks = 1;
  cmdSend('$EG');
}

// What was read belongs to the board of the last connection. Another board, or the same one with a card in it, can
// have other settings: grblHAL leaves out $341 to $346 while a tc.macro handles M6
function settingsOnOpen() {
  esPhase = 'idle'; settingsLoaded = false;
}

// Once the setup is read after connecting. On the other tabs, the settings are read when their tab opens
function settingsOnReady() {
  if (settingsLoaded || settingsLoading() || !document.getElementById('tabpanel-settings').classList.contains('active')) return;
  loadSettings();
}

// ── Intercept during load ─────────────────────────────────────────────────────
function settingsIntercept(raw) {
  if (esPhase === 'idle') return false;

  // Group definition
  if (raw.startsWith('[SETTINGGROUP:')) {
    const p = raw.slice(14, -1).split('|');
    if (p.length >= 3) {
      const id = parseInt(p[0]), parentId = parseInt(p[1]), name = p[2];
      settingsGroups[id] = { id, parentId, name };
    }
    return true;
  }

  // $ESH tab-separated setting line:
  // id\tname\tunit\tdatatype\tformat\tdescription\tmin\tmax
  if (esPhase === 'defs' && raw.match(/^\d+\t/)) {
    const p = raw.split('\t');
    if (p.length >= 4) {
      const id          = parseInt(p[0]);
      const name        = p[1] || ('$' + id);
      const unit        = p[2] || '';
      const dtypeStr    = (p[3] || 'string').toLowerCase();
      const fmt         = p[4] || '';
      const description = p[5] || '';
      const minV        = p[6] || '';
      const maxV        = p[7] || '';
      const dtype       = DTYPE_MAP[dtypeStr] !== undefined ? DTYPE_MAP[dtypeStr] : 7;
      // format field for bitfield/xbitfield/radio = comma-sep labels
      const formatLabels = (dtype >= 1 && dtype <= 3 && fmt) ? fmt.split(',') : [];
      // For axismask the format may also have axis labels — use controllerAxes as fallback
      // Try to find the group for this setting — it's embedded as group_id in $ES but NOT in $ESH.
      // We'll assign to group 0 (ungrouped) and fix up after getting $ES data.
      // Actually $ESH doesn't include group_id, so we need to cross-reference with $ES.
      // Strategy: run $ESH for descriptions, then $ES for group_ids, merge on id.
      settingsDefs[id] = { id, groupId: 0, name, unit, dtype, dtypeStr, fmt, formatLabels, description, minV, maxV, reboot: false, nullOk: false };
    }
    return true;
  }

  // $ES pipe-separated setting line (for group_id):
  // [SETTING:id|group_id|name|unit|dtype|format|min|max|reboot|null_ok]
  if (esPhase === 'defs' && raw.startsWith('[SETTING:')) {
    const p = raw.slice(9, -1).split('|');
    if (p.length >= 2) {
      const id = parseInt(p[0]), groupId = parseInt(p[1]);
      const reboot = p[8] === '1', nullOk = p[9] === '1';
      if (settingsDefs[id]) {
        settingsDefs[id].groupId = groupId;
        settingsDefs[id].reboot  = reboot;
        settingsDefs[id].nullOk  = nullOk;
      } else {
        // $ES line arrived for a setting we haven't seen via $ESH yet
        const name  = p[2] || ('$' + id), unit = p[3] || '';
        const dtype = parseInt(p[4]) || 7;
        const fmt   = p[5] || '', minV = p[6] || '', maxV = p[7] || '';
        const formatLabels = (dtype >= 1 && dtype <= 3 && fmt) ? fmt.split(',') : [];
        settingsDefs[id] = { id, groupId, name, unit, dtype, dtypeStr: '', fmt, formatLabels, description: '', minV, maxV, reboot, nullOk };
      }
    }
    return true;
  }

  // Current value from $$
  if (esPhase === 'values' && raw.match(/^\$\d+=/)) {
    const eq = raw.indexOf('=');
    settingsValues[parseInt(raw.slice(1, eq))] = raw.slice(eq + 1);
    return true;
  }

  // ok — advance phases (never intercept during a running job — those oks belong to the pump)
  if (raw === 'ok') {
    if (running) return false;
    esPendingOks--;
    if (esPendingOks > 0) return true;

    if (esPhase === 'groups') {
      // $EG done — now fetch both $ESH (descriptions+defs) and $ES (group ids) together
      esPhase = 'defs'; esPendingOks = 2;  // wait for 2 oks
      document.getElementById('settingsStatus').textContent = 'Reading setting definitions\u2026';
      cmdSend('$ESH');
      cmdSend('$ES');
      return true;
    }
    if (esPhase === 'defs') {
      esPhase = 'values'; esPendingOks = 1;
      document.getElementById('settingsStatus').textContent = 'Reading current values\u2026';
      cmdSend('$$');
      return true;
    }
    if (esPhase === 'values') {
      esPhase = 'done'; settingsLoaded = true;
      renderSettingsUI();
      return true;
    }
  }

  return false;
}

function tryInterceptValue(raw) {
  if (raw.match(/^\$\d+=/) && esPhase !== 'values') {
    const eq = raw.indexOf('=');
    settingsValues[parseInt(raw.slice(1, eq))] = raw.slice(eq + 1);
    return true;
  }
  return false;
}

// ── Render ────────────────────────────────────────────────────────────────────
function renderSettingsUI() {
  const grpEl = document.getElementById('settingsGroups');
  grpEl.innerHTML = '';

  function addItems(parentId, depth) {
    Object.values(settingsGroups)
      .filter(g => g.parentId === parentId && g.id !== 0)
      .sort((a,b) => a.name.localeCompare(b.name))
      .forEach(g => {
        const hasSettings = Object.values(settingsDefs).some(d => d.groupId === g.id);
        if (!hasSettings) { addItems(g.id, depth+1); return; }
        const d = document.createElement('div');
        d.className = 'sg-item';
        d.style.paddingLeft = (14 + depth*10) + 'px';
        d.textContent = g.name;
        d.dataset.gid = g.id;
        d.onclick = () => showGroup(g.id);
        grpEl.appendChild(d);
        addItems(g.id, depth+1);
      });
  }
  addItems(0, 0);

  // Any settings with groupId=0 go into a catch-all group
  const ungrouped = Object.values(settingsDefs).filter(d => d.groupId === 0);
  if (ungrouped.length) {
    const d = document.createElement('div');
    d.className = 'sg-item';
    d.style.paddingLeft = '14px';
    d.textContent = 'Other';
    d.dataset.gid = 0;
    d.onclick = () => showGroup(0);
    grpEl.appendChild(d);
  }

  const count = Object.keys(settingsDefs).length;
  const withDesc = Object.values(settingsDefs).filter(d => d.description).length;
  document.getElementById('settingsStatus').textContent =
    count + ' settings  \u00b7  ' + withDesc + ' with descriptions  \u00b7  ready';
  document.getElementById('btnWriteAll').disabled = false;

  const first = grpEl.querySelector('.sg-item');
  if (first) { first.classList.add('active'); activeGroupId = parseInt(first.dataset.gid); filterSettings(document.getElementById('settingsSearch').value); }
}

function showGroup(gid) {
  activeGroupId = gid;
  document.querySelectorAll('.sg-item').forEach(el => el.classList.toggle('active', parseInt(el.dataset.gid) === gid));
  renderGroupContent(gid, null);
}

function renderGroupContent(gid, filter) {
  const content = document.getElementById('settingsContent');
  content.innerHTML = '';

  let defs = Object.values(settingsDefs)
    .filter(d => gid == null ? true : d.groupId === gid)
    .sort((a,b) => a.id - b.id);

  if (filter) {
    const q = filter.toLowerCase();
    defs = defs.filter(d =>
      d.name.toLowerCase().includes(q) ||
      ('$' + d.id).includes(q) ||
      (d.description||'').toLowerCase().includes(q)
    );
  }

  if (!defs.length) {
    content.innerHTML = '<div class="settings-placeholder"><div class="settings-placeholder-icon">\u25cb</div><div>No settings</div></div>';
    return;
  }

  const grpName = gid != null ? (settingsGroups[gid]?.name || (gid === 0 ? 'Other' : 'Group ' + gid)) : 'Search Results';
  const hdr = document.createElement('div');
  hdr.className = 'settings-group-header';
  hdr.textContent = grpName;
  content.appendChild(hdr);

  defs.forEach(def => content.appendChild(buildSettingRow(def)));
}

function buildSettingRow(def) {
  const val = settingsValues[def.id] !== undefined ? String(settingsValues[def.id]) : '';
  const dirty = settingsDirty[def.id] !== undefined;

  const row = document.createElement('div');
  row.className = 'setting-row' + (dirty ? ' dirty' : '');
  row.id = 'srow-' + def.id;

  const meta = document.createElement('div');
  meta.className = 'setting-meta';

  const nameEl = document.createElement('div'); nameEl.className = 'setting-name'; nameEl.textContent = def.name; meta.appendChild(nameEl);

  const idEl = document.createElement('div'); idEl.className = 'setting-id';
  idEl.textContent = '$' + def.id + (def.unit ? '  \u00b7  ' + def.unit : '') + (def.reboot ? '  \u00b7  \u27f3 reboot' : '');
  meta.appendChild(idEl);

  if (def.description) {
    const descEl = document.createElement('div'); descEl.className = 'setting-desc'; descEl.textContent = def.description.replace(/\\n/g, '\n'); meta.appendChild(descEl);
  }

  if (def.minV || def.maxV) {
    const rangeEl = document.createElement('div'); rangeEl.className = 'setting-unit';
    rangeEl.textContent = 'Range: ' + (def.minV||'\u2014') + ' \u2026 ' + (def.maxV||'\u221e'); meta.appendChild(rangeEl);
  }

  const ctrl = document.createElement('div'); ctrl.className = 'setting-control';

  let widget;
  if      (def.dtype === 0) widget = buildBoolWidget(def, val);
  else if (def.dtype === 1) widget = buildBitfieldWidget(def, val, false);
  else if (def.dtype === 2) widget = buildBitfieldWidget(def, val, true);
  else if (def.dtype === 3) widget = buildRadioWidget(def, val);
  else if (def.dtype === 4) widget = buildAxisMaskWidget(def, val);
  else                       widget = buildTextWidget(def, val, def.dtype === 8 ? 'password' : 'text');

  const writeBtn = document.createElement('button');
  writeBtn.className = 'setting-write'; writeBtn.id = 'wbtn-' + def.id;
  writeBtn.textContent = 'WRITE $' + def.id; writeBtn.onclick = () => writeSetting(def.id);

  ctrl.appendChild(widget); ctrl.appendChild(writeBtn);
  row.appendChild(meta); row.appendChild(ctrl);
  return row;
}

function buildBoolWidget(def, val) {
  const cur = val === '1';
  const wrap = document.createElement('div'); wrap.className = 'bool-toggle'; wrap.id = 'widget-' + def.id;
  const onBtn  = document.createElement('button'); onBtn.className  = 'bool-btn on'  + (cur  ? ' selected' : ''); onBtn.textContent  = 'ON';
  const offBtn = document.createElement('button'); offBtn.className = 'bool-btn off' + (!cur ? ' selected' : ''); offBtn.textContent = 'OFF';
  onBtn.onclick  = () => { onBtn.classList.add('selected');  offBtn.classList.remove('selected'); markDirty(def.id,'1'); };
  offBtn.onclick = () => { offBtn.classList.add('selected'); onBtn.classList.remove('selected');  markDirty(def.id,'0'); };
  wrap.appendChild(onBtn); wrap.appendChild(offBtn); return wrap;
}

function buildBitfieldWidget(def, val, exclusive) {
  const cur = parseInt(val) || 0;
  const wrap = document.createElement('div'); wrap.className = 'bitmask-grid'; wrap.id = 'widget-' + def.id;
  def.formatLabels.forEach((label, bit) => {
    if (label === 'N/A') return;
    const item = document.createElement('div'); item.className = 'bitmask-item';
    const cb = document.createElement('div');
    cb.className = 'bitmask-cb' + (((cur>>bit)&1) ? ' checked' : '') + (exclusive && bit!==0 && !(cur&1) ? ' disabled' : '');
    cb.dataset.bit = bit;
    const lbl = document.createElement('span'); lbl.className = 'bitmask-label'; lbl.textContent = label;
    cb.onclick = () => {
      if (cb.classList.contains('disabled')) return;
      cb.classList.toggle('checked');
      let v = 0; wrap.querySelectorAll('.bitmask-cb').forEach(c => { if (c.classList.contains('checked')) v |= (1<<parseInt(c.dataset.bit)); });
      if (exclusive) {
        const bit0 = !!(v&1);
        wrap.querySelectorAll('.bitmask-cb').forEach(c => { const b=parseInt(c.dataset.bit); if(b!==0){if(!bit0){c.classList.remove('checked');c.classList.add('disabled');v&=~(1<<b);}else c.classList.remove('disabled');} });
      }
      markDirty(def.id, String(v));
    };
    item.appendChild(cb); item.appendChild(lbl); wrap.appendChild(item);
  });
  return wrap;
}

function buildRadioWidget(def, val) {
  const cur = parseInt(val) || 0;
  const wrap = document.createElement('div'); wrap.className = 'bitmask-grid'; wrap.id = 'widget-' + def.id;
  def.formatLabels.forEach((label, idx) => {
    if (label === 'N/A') return;
    const item = document.createElement('div'); item.className = 'bitmask-item';
    const rb = document.createElement('div'); rb.className = 'bitmask-cb radio-cb' + (cur===idx?' checked':''); rb.dataset.val = idx;
    const lbl = document.createElement('span'); lbl.className = 'bitmask-label'; lbl.textContent = label;
    rb.onclick = () => { wrap.querySelectorAll('.bitmask-cb').forEach(c=>c.classList.remove('checked')); rb.classList.add('checked'); markDirty(def.id, String(idx)); };
    item.appendChild(rb); item.appendChild(lbl); wrap.appendChild(item);
  });
  return wrap;
}

function buildAxisMaskWidget(def, val) {
  const cur = parseInt(val) || 0;
  const wrap = document.createElement('div'); wrap.className = 'bitmask-grid'; wrap.id = 'widget-' + def.id;
  // Use format labels if provided, else fall back to controllerAxes
  const axes = def.formatLabels.length > 0 ? def.formatLabels : controllerAxes.map(a => a + ' axis');
  axes.forEach((label, bit) => {
    if (label === 'N/A') return;
    const item = document.createElement('div'); item.className = 'bitmask-item';
    const cb = document.createElement('div'); cb.className = 'bitmask-cb' + (((cur>>bit)&1)?' checked':''); cb.dataset.bit = bit;
    const lbl = document.createElement('span'); lbl.className = 'bitmask-label'; lbl.textContent = label;
    cb.onclick = () => {
      cb.classList.toggle('checked');
      let v=0; wrap.querySelectorAll('.bitmask-cb').forEach(c=>{if(c.classList.contains('checked'))v|=(1<<parseInt(c.dataset.bit));});
      markDirty(def.id, String(v));
    };
    item.appendChild(cb); item.appendChild(lbl); wrap.appendChild(item);
  });
  return wrap;
}

function buildTextWidget(def, val, type) {
  const inp = document.createElement('input'); inp.type=type; inp.className='setting-input'; inp.value=val; inp.id='widget-'+def.id;
  if (def.dtype===9) inp.placeholder='0.0.0.0';
  else if (def.dtype===6) inp.placeholder='decimal';
  else if (def.dtype===5) inp.placeholder='integer';
  inp.addEventListener('input', () => { inp.classList.toggle('changed', inp.value!==String(settingsValues[def.id]||'')); markDirty(def.id, inp.value); });
  inp.addEventListener('keydown', e => { if(e.key==='Enter') writeSetting(def.id); });
  return inp;
}

function markDirty(id, val) {
  settingsDirty[id] = val;
  const row = document.getElementById('srow-' + id);
  if (row) row.classList.add('dirty');
  document.getElementById('btnWriteAll').disabled = false;
}

// Resolves to true once the controller has stored the value, or to false if it refused.
// The row may be drawn again while waiting, so its button is looked up each time.
function writeSetting(id) {
  const val = settingsDirty[id] !== undefined ? settingsDirty[id] : settingsValues[id];
  if (val === undefined) return Promise.resolve(false);
  const show = (cls, text) => {
    const btn = document.getElementById('wbtn-' + id);
    if (btn) { btn.className = 'setting-write' + cls; btn.textContent = text; }
  };
  const showFor = (ms, cls, text) => {
    show(cls, text);
    const mark = settingsShown[id] = {};
    setTimeout(() => { if (settingsShown[id] === mark) show('', 'WRITE $' + id); }, ms);
  };
  const problem = textProblem('$' + id + '=' + val);
  if (problem) { log('err', problem + '. Not sent: $' + id); showFor(3000, ' err', /[^\x20-\x7E]/.test(val) ? 'PLAIN TEXT ONLY' : 'NOT WITH ! ? ~'); return Promise.resolve(false); }
  return new Promise(resolve => {
    const sent = sendCmd('$' + id + '=' + val, raw => {
      if (raw === 'ok') {
        if (settingsDirty[id] === val) {
          delete settingsDirty[id];
          const row = document.getElementById('srow-' + id);
          if (row) row.classList.remove('dirty');
        }
        showFor(2000, ' ok', 'SAVED \u2713');
      } else showFor(3000, ' err', 'ERR: ' + raw.replace('error:', ''));
      resolve(raw === 'ok');
    });
    if (!sent) { resolve(false); return; }
    settingsShown[id] = null;
    show(' pending', 'WRITING\u2026');
  });
}

// One at a time, so that a long list doesn't overfill the controller's receive buffer
async function writeAllDirty() {
  for (const id of Object.keys(settingsDirty)) {
    if (!connected || jobRefuses('Settings')) return;
    await writeSetting(parseInt(id));
  }
}

// Called for each line that got an ok, also a typed one
function settingOnStored(line) {
  const m = line.match(/^\$(\d+)=(.*)$/);
  if (!m) return;
  const id = parseInt(m[1]);
  settingsValues[id] = m[2];
  if (id === 13) reportSetUnit(m[2]);
  if (id === 39 && prbNewOpt) prbNewOpt = prbNewOpt.map(o => /^RT[+-]$/.test(o) ? (m[2] === '0' ? 'RT-' : 'RT+') : o);   // see textProblem()
  if ([22, 23, 130, 131].includes(id)) vpSetTravel();
  if (JOG_RATE_SETTINGS.includes(id)) jogSetRates();
  if (KEEP_SETTINGS.includes(id)) keepRender();
}

function filterSettings(q) {
  if (!q.trim()) { showGroup(activeGroupId); return; }
  document.querySelectorAll('.sg-item').forEach(el => el.classList.remove('active'));
  renderGroupContent(null, q.trim());
}
