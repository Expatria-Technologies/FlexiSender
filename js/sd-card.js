// ═══════════════════════════════════════════════
// SD CARD — file browser & run
// ═══════════════════════════════════════════════
const SD_EXTS = new Set(['.nc','.gcode','.g','.ngc','.tap','.gc']);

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
    if (connected) sdRefreshFiles();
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

// Lists the programs over the open connection, in every folder of the card
function sdRefreshFiles() {
  return prbFileJob('Reading the card…', async () => {
    const files = sdPrograms(await fileList());
    sdShowFiles(files);
    return files.length ? '' : 'There are no programs on the card';
  }, 'sdStatus');
}

function sdPrograms(text) {
  return [...text.matchAll(/^\[FILE:\/?([^|]+)\|SIZE:(\d+)/gm)].map(m => ({ name: m[1], size: +m[2] }))
    .filter(f => SD_EXTS.has(f.name.slice(f.name.lastIndexOf('.')).toLowerCase()));
}

function sdShowFiles(files, chosen) {
  const select = document.getElementById('sdFileSelect');
  select.innerHTML = files.map(f => `<option value="${esc(f.name)}">${esc(f.name)} (${fmtBytes(f.size)})</option>`).join('');
  select.selectedIndex = Math.max(0, files.findIndex(f => f.name === chosen));
  sdOnSelectChange();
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
