// ═══════════════════════════════════════════════
// SD CARD — file browser & run
// ═══════════════════════════════════════════════
const SD_EXTS = new Set(['.nc','.gcode','.g','.ngc','.tap','.gc']);

function getHttpBase() {
  const wsUrl = document.getElementById('wsUrl').value.trim();
  return wsUrl.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/+$/, '');
}

function toggleSdPanel() {
  const panel = document.getElementById('sdPanel');
  const btn   = document.getElementById('sdCardBtn');
  if (panel.classList.contains('visible')) {
    closeSdPanel();
  } else {
    // Position panel below the button
    const wrap = document.getElementById('sdBtnWrap');
    const rect = wrap.getBoundingClientRect();
    panel.style.top  = (rect.bottom + 6) + 'px';
    panel.style.left = rect.left + 'px';
    panel.classList.add('visible');
    btn.classList.add('open');
  }
}

function closeSdPanel() {
  document.getElementById('sdPanel').classList.remove('visible');
  document.getElementById('sdCardBtn').classList.remove('open');
}

// Close when clicking outside the panel or button
document.addEventListener('click', e => {
  const panel = document.getElementById('sdPanel');
  if (!panel.classList.contains('visible')) return;
  if (panel.contains(e.target)) return;
  if (document.getElementById('sdBtnWrap').contains(e.target)) return;
  closeSdPanel();
});

async function sdRefreshFiles() {
  const refreshBtn = document.getElementById('sdRefreshBtn');
  const select     = document.getElementById('sdFileSelect');
  const runBtn     = document.getElementById('sdRunBtn');
  const info       = document.getElementById('sdFileInfo');

  refreshBtn.classList.add('loading');
  refreshBtn.textContent = '⟳ LOADING…';
  select.innerHTML = '<option disabled>Fetching file list…</option>';
  runBtn.disabled = true;
  info.textContent = '';

  const base = getHttpBase();

  // Try FluidNC /sdfiles endpoint first, then GrblHAL /sdcard
  let files = null;
  for (const path of ['/sdfiles', '/sdcard', '/sd']) {
    try {
      const resp = await fetch(base + path, { signal: AbortSignal.timeout(8000) });
      if (!resp.ok) continue;
      const json = await resp.json();
      // FluidNC: { files: [{name, size},...] }
      // GrblHAL: { files: [{name, size},...] }  (same schema)
      if (Array.isArray(json.files)) { files = json.files; break; }
      // Some firmware returns array directly
      if (Array.isArray(json)) { files = json; break; }
    } catch (_) {}
  }

  refreshBtn.classList.remove('loading');
  refreshBtn.textContent = '⟳ REFRESH';

  if (!files) {
    select.innerHTML = '<option disabled>⚠ Could not fetch file list — check connection</option>';
    log('err', 'SD card: could not reach controller HTTP server at ' + base);
    return;
  }

  // Filter to NC-type extensions
  const ncFiles = files.filter(f => {
    const name = (f.name || f.filename || '').toLowerCase();
    return SD_EXTS.has(name.slice(name.lastIndexOf('.')));
  });

  if (!ncFiles.length) {
    select.innerHTML = '<option disabled>No NC files found on SD card</option>';
    log('info', 'SD card: ' + files.length + ' file(s) found, none with NC extension');
    return;
  }

  select.innerHTML = ncFiles.map(f => {
    const name = f.name || f.filename || '';
    const size = f.size != null ? ' (' + fmtBytes(f.size) + ')' : '';
    return `<option value="${esc(name)}">${esc(name)}${esc(size)}</option>`;
  }).join('');

  select.selectedIndex = 0;
  sdOnSelectChange();
  log('info', `SD card: ${ncFiles.length} NC file(s) listed`);
}

function sdOnSelectChange() {
  const select  = document.getElementById('sdFileSelect');
  const runBtn  = document.getElementById('sdRunBtn');
  const info    = document.getElementById('sdFileInfo');
  const val     = select.value;
  runBtn.disabled = !val;
  info.textContent = val ? val : '';
}

function sdRunSelected() {
  const select = document.getElementById('sdFileSelect');
  const file   = select.value;
  if (!file) return;
  if (!connected) { log('err', 'Not connected — cannot run SD file'); return; }
  // GrblHAL / FluidNC: $F=/filename.nc
  const cmd = '$F=/' + file.replace(/^\/+/, '');
  if (sendCmd(cmd)) log('info', `Running SD file: ${file}`);
  closeSdPanel();
}

// Update run button when selection changes
document.addEventListener('change', e => {
  if (e.target && e.target.id === 'sdFileSelect') sdOnSelectChange();
});

function fmtBytes(b) {
  if (b >= 1048576) return (b/1048576).toFixed(1) + ' MB';
  if (b >= 1024)    return (b/1024).toFixed(1) + ' KB';
  return b + ' B';
}
