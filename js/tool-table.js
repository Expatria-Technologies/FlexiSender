// ═══════════════════════════════════════════════
// TOOL TABLE
// Sends $TTLIST and parses LinuxCNC-format lines, which may be wrapped in [TOOL: ]:
//   P<pocket> T<tool> [X<off>] [Y<off>] [Z<off>] [D<dia>] [; name]
// Pocket > 0 → tool physically in carousel slot.
// Pocket = 0 → tool known but hand-loaded / stored.
// Current tool number is tracked from Ct: in status reports.
// ═══════════════════════════════════════════════

let ttEntries       = [];     // parsed entries from last $TTLIST response
let currentToolNumber = 0;   // updated from Ct: status field
let ttPhase         = 'idle'; // 'idle' | 'loading'
let _ttLines        = [];     // raw lines accumulating during load
let ttPlain         = false;  // the plain $TTLIST is being tried
let ttNoList        = false;  // read, and there are no tools to list

// Current tool in the position module, 0 is no tool. A dash until the controller has reported it
function showTool(known) {
  document.getElementById('droToolNumber').textContent = known ? currentToolNumber : '—';
}

// ── Parse one LinuxCNC tool-table line ────────────────────────────────────────
function parseToolTableLine(line) {
  line = line.replace(/^\[TOOL:(.*)\]$/, '$1');
  const semi  = line.indexOf(';');
  const name  = semi >= 0 ? line.slice(semi + 1).trim() : '';
  const body  = semi >= 0 ? line.slice(0, semi) : line;
  const entry = { pocket: 0, tool: 0, x: null, y: null, z: null, d: null, name };
  const re    = /([PTXYZD])([+-]?[\d.]+)/gi;
  let m;
  while ((m = re.exec(body)) !== null) {
    const k = m[1].toUpperCase(), v = parseFloat(m[2]);
    if      (k === 'P') entry.pocket = v;
    else if (k === 'T') entry.tool   = v;
    else if (k === 'X') entry.x      = v;
    else if (k === 'Y') entry.y      = v;
    else if (k === 'Z') entry.z      = v;
    else if (k === 'D') entry.d      = v;
  }
  return entry;
}

// ── Format an offset value for display ───────────────────────────────────────
function fmtOffset(v) {
  if (v === null || v === undefined) return '<span style="color:var(--text3)">—</span>';
  const s = v.toFixed(3);
  if (v === 0) return '<span style="color:var(--text3)">' + s + '</span>';
  return s;
}

// ── Re-render just the table body rows (called on Ct: updates too) ────────────
function renderToolTableRows() {
  const tbody = document.getElementById('ttTableBody');
  if (!tbody) return;

  const sorted = [...ttEntries].sort((a, b) => {
    if (a.pocket > 0 && b.pocket > 0) return a.pocket - b.pocket;
    if (a.pocket > 0) return -1;
    if (b.pocket > 0) return 1;
    return a.tool - b.tool;
  });

  tbody.innerHTML = sorted.map(e => {
    const inCarousel = e.pocket > 0;
    const isCurrent  = e.tool === currentToolNumber && currentToolNumber !== 0;
    let rowClass = 'tt-row';
    if (e.tool === tpTool) rowClass += ' picked';
    if (isCurrent)        rowClass += ' current-tool';
    else if (inCarousel)  rowClass += ' in-carousel';

    const pocketCell = inCarousel
      ? `<span style="color:var(--accent);font-weight:700">P${e.pocket}</span>`
      : `<span style="color:var(--text3)">P0</span>`;

    let statusPill;
    if (isCurrent) {
      statusPill = `<span class="tt-status-pill active"><span class="ico ico-run" aria-hidden="true"></span>ACTIVE</span>`;
    } else if (inCarousel) {
      statusPill = `<span class="tt-status-pill carousel">⬡ POCKET ${e.pocket}</span>`;
    } else {
      statusPill = `<span class="tt-status-pill hand">○ STORED</span>`;
    }

    return `<tr class="${rowClass}" onclick="tpPick(${e.tool})">
      <td class="tt-td pocket-badge">${pocketCell}</td>
      <td class="tt-td tool-id">T${e.tool}</td>
      <td class="tt-td tool-name">${e.name || '<span style="color:var(--text3)">—</span>'}</td>
      <td class="tt-td">${fmtOffset(e.x)}</td>
      <td class="tt-td">${fmtOffset(e.y)}</td>
      <td class="tt-td">${fmtOffset(e.z)}</td>
      <td class="tt-td">${fmtOffset(e.d)}</td>
      <td class="tt-td">${statusPill}</td>
    </tr>` + tpRow(e.tool, 'tpStripTab');
  }).join('');
  tpRender();
}

// ── Full render — shows/hides table vs empty state ────────────────────────────
function renderToolTable() {
  const table = document.getElementById('ttTable');
  const empty = document.getElementById('ttEmpty');
  const count = document.getElementById('ttToolCount');

  if (!ttEntries.length) {
    table.style.display = 'none';
    empty.style.display = 'flex';
    count.textContent = '';
    renderModTT();
    tpRender();
    return;
  }

  renderToolTableRows();
  const carouselCount = ttEntries.filter(e => e.pocket > 0).length;
  count.textContent = `${ttEntries.length} tool${ttEntries.length !== 1 ? 's' : ''} · ${carouselCount} in carousel`;
  table.style.display = '';
  empty.style.display = 'none';
  renderModTT();
}

// ── Module tool table render ──────────────────────────────────────────────────
function renderModTT() {
  const modCard = document.getElementById('mod-tooltable');
  if (!modCard || modCard.classList.contains('mod-hidden')) return;

  const table = document.getElementById('modTTTable');
  const empty = document.getElementById('modTTEmpty');
  const count = document.getElementById('modTTCount');
  const tbody = document.getElementById('modTTBody');
  if (!table || !empty || !tbody) return;

  if (!ttEntries.length) {
    table.style.display = 'none';
    empty.style.display = 'flex';
    if (count) count.textContent = '';
    return;
  }

  const sorted = [...ttEntries].sort((a, b) => {
    if (a.pocket > 0 && b.pocket > 0) return a.pocket - b.pocket;
    if (a.pocket > 0) return -1;
    if (b.pocket > 0) return 1;
    return a.tool - b.tool;
  });

  tbody.innerHTML = sorted.map(e => {
    const inCarousel = e.pocket > 0;
    const isCurrent  = e.tool === currentToolNumber && currentToolNumber !== 0;
    let rowClass = 'tt-row';
    if (e.tool === tpTool) rowClass += ' picked';
    if (isCurrent)       rowClass += ' current-tool';
    else if (inCarousel) rowClass += ' in-carousel';

    const pocketCell = inCarousel
      ? `<span style="color:var(--accent);font-weight:700">P${e.pocket}</span>`
      : `<span style="color:var(--text3)">P0</span>`;

    let statusPill;
    if (isCurrent)       statusPill = `<span class="tt-status-pill active"><span class="ico ico-run" aria-hidden="true"></span>ACTIVE</span>`;
    else if (inCarousel) statusPill = `<span class="tt-status-pill carousel">⬡ ${e.pocket}</span>`;
    else                 statusPill = `<span class="tt-status-pill hand">○</span>`;

    return `<tr class="${rowClass}" onclick="tpPick(${e.tool})">
      <td class="tt-td mod-tt-pocket-col">${pocketCell}</td>
      <td class="tt-td tool-id">T${e.tool}</td>
      <td class="tt-td tool-name mod-tt-name-col">${e.name || '<span style="color:var(--text3)">—</span>'}</td>
      <td class="tt-td mod-tt-off-col">${fmtOffset(e.x)}</td>
      <td class="tt-td mod-tt-off-col">${fmtOffset(e.y)}</td>
      <td class="tt-td">${fmtOffset(e.z)}</td>
      <td class="tt-td mod-tt-dia-col">${fmtOffset(e.d)}</td>
      <td class="tt-td mod-tt-status-col">${statusPill}</td>
    </tr>` + tpRow(e.tool, 'tpStripTile');
  }).join('');
  tpRender();

  table.style.display = '';
  empty.style.display = 'none';
  const carouselCount = ttEntries.filter(e => e.pocket > 0).length;
  if (count) count.textContent = `${ttEntries.length}T · ${carouselCount}P`;
}

// ── Status bar helper ─────────────────────────────────────────────────────────
function ttSetStatus(msg) {
  const el  = document.getElementById('ttStatus');
  const mel = document.getElementById('modTTStatus');
  if (el)  { if (msg) { el.textContent  = msg; el.style.display  = ''; } else { el.style.display  = 'none'; } }
  if (mel) { if (msg) { mel.textContent = msg; mel.style.display = ''; } else { mel.style.display = 'none'; } }
}

// ── Text shown in the tab and the tile while there are no tools to list ───────
function ttSetEmpty(tabMsg, tileMsg = tabMsg) {
  document.querySelector('#ttEmpty div:last-child').textContent = tabMsg;
  document.querySelector('#modTTEmpty div:last-child').textContent = tileMsg;
}
function ttEmptyReset() { ttSetEmpty('Connect and click Refresh to load tool table', 'Connect and click ↻ to load'); }

// ── Called when the tab is opened or Refresh is clicked ──────────────────────
function loadToolTable() {
  // Disable both refresh buttons
  const tabBtn = document.getElementById('btnTTRefresh');
  const modBtn = document.getElementById('modTTRefresh');

  if (!connected) {
    ttSetStatus('');
    document.getElementById('ttTable').style.display = 'none';
    document.getElementById('ttEmpty').style.display = 'flex';
    ttEmptyReset();
    document.getElementById('ttToolCount').textContent = '';
    renderModTT();
    return;
  }
  if (running || controllerBusy()) { log('info', (controllerBusy() || 'A job is running') + '. Read this again when it is over'); return; }
  tpClear();
  ttSetStatus('Loading tool table…');
  ttEmptyReset();
  ttEntries  = [];
  _ttLines   = [];
  ttPhase    = 'loading';
  if (tabBtn) tabBtn.disabled = true;
  if (modBtn) modBtn.disabled = true;
  // grblHAL refuses the plain $TTLIST since build 20261204, unless the plugin says
  // that it takes no arguments. Then an older build can refuse the =, so try both
  ttPlain = false;
  sendCmd('$TTLIST=');
}

// ── Intercept $TTLIST response lines inside parseResponse ─────────────────────
function toolTableIntercept(raw) {
  // $TTLIST output: one LinuxCNC-format line per tool, terminated by 'ok'
  if (raw === 'ok' || raw === 'OK') {
    ttPhase   = 'idle';
    ttEntries = _ttLines.map(parseToolTableLine).filter(e => e.tool > 0);
    _ttLines  = [];
    ttNoList = !ttEntries.length;
    ttSetEmpty('The tool table is empty');
    renderToolTable();
    ttSetStatus('');
    const tabBtn = document.getElementById('btnTTRefresh');
    const modBtn = document.getElementById('modTTRefresh');
    if (tabBtn) tabBtn.disabled = false;
    if (modBtn) modBtn.disabled = false;
    log('info', 'Tool table: ' + ttEntries.length + ' entr' + (ttEntries.length === 1 ? 'y' : 'ies'));
    return true;
  }
  if (raw === 'error:3' && !ttPlain) {
    ttPlain  = true;
    _ttLines = [];
    sendCmd('$TTLIST');
    return true;
  }
  if (raw.startsWith('error:')) {
    ttPhase  = 'idle';
    _ttLines = [];
    // Both forms are unknown to the controller: it was built without a tool table
    const missing = raw === 'error:3';
    if (missing) {
      ttNoList = true;
      ttSetEmpty('This controller has no tool table');
      renderToolTable();
    }
    ttSetStatus(missing ? '' : '⚠ ' + raw);
    const tabBtn = document.getElementById('btnTTRefresh');
    const modBtn = document.getElementById('modTTRefresh');
    if (tabBtn) tabBtn.disabled = false;
    if (modBtn) modBtn.disabled = false;
    if (missing) log('info', 'This controller has no tool table');
    else log('err', '$TTLIST: ' + raw);
    cmdSend('', null, { quiet: true });   // grblHAL refuses G-code after an error until an empty line
    return true;
  }
  // Accumulate any data line — $TTLIST emits one LinuxCNC-format entry per tool
  // then terminates with 'ok'. We accept every non-empty line rather than
  // second-guessing the exact format; parseToolTableLine filters junk out.
  if (raw.length > 0) {
    _ttLines.push(raw);
    return true;
  }
  return false;
}
