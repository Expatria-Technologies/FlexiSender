// ═══════════════════════════════════════════════
// OPTIONS — CONNECTION MODE
// ═══════════════════════════════════════════════
function optSetConnMode(mode) {
  if (connected) { log('err', 'Disconnect before changing connection type'); return; }
  connMode = mode;
  document.body.classList.toggle('conn-serial',    mode === 'serial');
  document.body.classList.toggle('conn-websocket', mode === 'websocket');
  document.getElementById('connBtnWs').classList.toggle('active',     mode === 'websocket');
  document.getElementById('connBtnSerial').classList.toggle('active', mode === 'serial');
  document.getElementById('optWsSection').style.display     = mode === 'websocket' ? '' : 'none';
  document.getElementById('optSerialSection').style.display = mode === 'serial'    ? '' : 'none';
  // Show unsupported banner if serial chosen but API absent
  document.body.classList.toggle('serial-unsupported', mode === 'serial' && !navigator.serial);
  optSaveConnSettings();
}

function optSaveConnSettings() {
  try {
    localStorage.setItem('fs-opt-conn', JSON.stringify({
      mode:     connMode,
      url:      document.getElementById('wsUrl').value.trim(),
      baud:     document.getElementById('optBaudRate').value,
      dataBits: document.getElementById('optDataBits').value,
      stopBits: document.getElementById('optStopBits').value,
      parity:   document.getElementById('optParity').value,
    }));
  } catch(_) {}
}

function optLoadConnSettings() {
  try {
    const s = JSON.parse(localStorage.getItem('fs-opt-conn') || '{}');
    if (s.url)      document.getElementById('wsUrl').value       = s.url;
    if (s.baud)     document.getElementById('optBaudRate').value = s.baud;
    if (s.dataBits) document.getElementById('optDataBits').value = s.dataBits;
    if (s.stopBits) document.getElementById('optStopBits').value = s.stopBits;
    if (s.parity)   document.getElementById('optParity').value   = s.parity;
    optSetConnMode(s.mode || 'websocket');
  } catch(_) {
    optSetConnMode('websocket');
  }
}

// ═══════════════════════════════════════════════
// OPTIONS — COLOUR THEME
// ═══════════════════════════════════════════════
const OPT_COLOR_DEFAULTS = {
  text:    '#f1f5f9',
  text2:   '#94a3b8',
  bg:      '#0f0e0c',
  surface: '#1a1814',
  accent:  '#ff8c42',
};

const OPT_COLOR_CSS_VARS = {
  text:    '--text',
  text2:   '--text2',
  bg:      '--bg',
  surface: '--surface',
  accent:  '--accent',
};

function optApplyColor(key, hex) {
  document.documentElement.style.setProperty(OPT_COLOR_CSS_VARS[key], hex);
  const swatch = document.getElementById('optSwatch' + key.charAt(0).toUpperCase() + key.slice(1));
  if (swatch) swatch.style.background = hex;
  const hexInput = document.getElementById('optHex' + key.charAt(0).toUpperCase() + key.slice(1));
  if (hexInput && hexInput !== document.activeElement) hexInput.value = hex;
  optSaveColors();
}

function optHexChange(key, val) {
  if (!/^#[0-9a-fA-F]{6}$/.test(val)) return;
  const picker = document.getElementById('optColor' + key.charAt(0).toUpperCase() + key.slice(1));
  if (picker) picker.value = val;
  optApplyColor(key, val);
}

function optResetColor(key) {
  const def = OPT_COLOR_DEFAULTS[key];
  const capKey = key.charAt(0).toUpperCase() + key.slice(1);
  const picker = document.getElementById('optColor' + capKey);
  const hexInp = document.getElementById('optHex'   + capKey);
  if (picker) picker.value = def;
  if (hexInp) hexInp.value = def;
  optApplyColor(key, def);
}

function optResetAllColors() {
  Object.keys(OPT_COLOR_DEFAULTS).forEach(k => optResetColor(k));
}

function optSaveColors() {
  try {
    const saved = {};
    Object.keys(OPT_COLOR_DEFAULTS).forEach(k => {
      saved[k] = getComputedStyle(document.documentElement).getPropertyValue(OPT_COLOR_CSS_VARS[k]).trim();
    });
    localStorage.setItem('fs-opt-colors', JSON.stringify(saved));
  } catch(_) {}
}

function optLoadColors() {
  try {
    const saved = JSON.parse(localStorage.getItem('fs-opt-colors') || '{}');
    Object.keys(OPT_COLOR_DEFAULTS).forEach(k => {
      const hex = saved[k] || OPT_COLOR_DEFAULTS[k];
      const capKey = k.charAt(0).toUpperCase() + k.slice(1);
      const picker = document.getElementById('optColor' + capKey);
      const hexInp = document.getElementById('optHex'   + capKey);
      const swatch = document.getElementById('optSwatch' + capKey);
      if (picker) picker.value = hex;
      if (hexInp) hexInp.value = hex;
      if (swatch) swatch.style.background = hex;
      document.documentElement.style.setProperty(OPT_COLOR_CSS_VARS[k], hex);
    });
  } catch(_) {}
}

// ═══════════════════════════════════════════════
// OPTIONS — TAB LOCK
// ═══════════════════════════════════════════════
// Tabs that can be locked (options itself cannot be locked — it's the control panel)
const OPT_LOCKABLE_TABS = [
  { id: 'settings',  label: 'SETTINGS: GRBL' },
  { id: 'probing',   label: 'PROBING' },
  { id: 'macros',    label: 'MACROS' },
  { id: 'tooltable', label: 'TOOL TABLE' },
];

let _lockedTabs = new Set();

function optBuildTabLockList() {
  const container = document.getElementById('optTabLockList');
  if (!container) return;
  container.innerHTML = '';
  OPT_LOCKABLE_TABS.forEach(t => {
    const row = document.createElement('div');
    row.className = 'opt-tab-lock-item';
    row.id = 'optlockrow-' + t.id;

    const name = document.createElement('span');
    name.className = 'opt-tab-lock-name';
    name.textContent = t.label;

    const status = document.createElement('span');
    status.className = 'opt-tab-lock-status';
    status.id = 'optlockstatus-' + t.id;
    status.textContent = _lockedTabs.has(t.id) ? '🔒 LOCKED' : '🔓 UNLOCKED';

    const btn = document.createElement('button');
    btn.className = 'opt-tab-lock-btn' + (_lockedTabs.has(t.id) ? ' locked' : '');
    btn.id = 'optlockbtn-' + t.id;
    btn.textContent = _lockedTabs.has(t.id) ? 'Unlock' : 'Lock';
    btn.onclick = () => optToggleTabLock(t.id);

    row.appendChild(name);
    row.appendChild(status);
    row.appendChild(btn);
    container.appendChild(row);
  });
}

function optToggleTabLock(tabId) {
  if (_lockedTabs.has(tabId)) {
    _lockedTabs.delete(tabId);
  } else {
    // If locking the currently active tab, switch away first
    const activeTab = document.querySelector('.tab-btn.active');
    if (activeTab && activeTab.id === 'tab-' + tabId) {
      switchTab('options');
    }
    _lockedTabs.add(tabId);
  }
  optApplyTabLocks();
  optSaveTabLocks();
  optBuildTabLockList();
}

function optApplyTabLocks() {
  OPT_LOCKABLE_TABS.forEach(t => {
    const btn = document.getElementById('tab-' + t.id);
    if (!btn) return;
    if (_lockedTabs.has(t.id)) {
      btn.classList.add('tab-locked');
    } else {
      btn.classList.remove('tab-locked');
    }
  });
}

function optSaveTabLocks() {
  try { localStorage.setItem('fs-opt-tablocks', JSON.stringify([..._lockedTabs])); } catch(_) {}
}

function optLoadTabLocks() {
  try {
    const saved = JSON.parse(localStorage.getItem('fs-opt-tablocks') || '[]');
    _lockedTabs = new Set(saved);
    optApplyTabLocks();
  } catch(_) {}
}

// Initialise options on page load
window.addEventListener('load', () => {
  optLoadConnSettings();
  optLoadColors();
  optLoadTabLocks();
  optBuildTabLockList();
});
