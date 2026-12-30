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
  sdFiles = files;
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

// ── Progress of a program that runs from the card ─────────────────────────────
// The status report has the file name, how much of it was read (SD:) and the running line (Ln:). When the
// open program is the same file, they move the progress bar and the executed path
let sdFiles = [];            // { name, size } of the programs on the card when it was last listed
let sdRun = null;            // { name, ended, idle, lines, read, shown }: the last file run from the card. null once a job is streamed
let sdProgram = null;        // the open program, see sdOnProgram()

const sdLeaf = path => path.slice(path.lastIndexOf('/') + 1).toLowerCase();

function sdOnProgram(text, name, size) {
  let at = 0;
  const ends = [];           // for each line of gcodeLines, the share of the file up to its end
  text.split('\n').forEach(l => { at += l.length + 1; if (l.trim()) ends.push(at / text.length); });
  sdProgram = { name, size, ends, map: null };
}

// What grblHAL reports for each line: its N word, or else one more than for the line before it in the file
function sdLineMap() {
  if (sdProgram.map) return sdProgram.map;
  const at = new Map();      // reported number → indexes in gcodeLines
  const macros = [];         // lines that run a macro. The lines after it continue from the macro's own line numbers
  let n = 0;
  gcodeLines.forEach((line, i) => {
    const word = gcStrip(line).match(/^\/?\s*N\s*0*([1-9]\d*)/);
    n = word ? +word[1] : n + gcodeLineNos[i] - (i ? gcodeLineNos[i - 1] : 0);
    if (at.has(n)) at.get(n).push(i); else at.set(n, [i]);
    if (/G6[56](?!\d)|M98(?!\d)/.test(tcWords(line)) || tcSetup.atc && tcIsChange(line)) macros.push(i);
  });
  return sdProgram.map = { at, macros, atc: tcSetup.atc, total: jobFindEnd(0) };
}

// The same name, and the same size if the card was listed
function sdMatches() {
  if (!sdRun || !sdProgram || !gcodeLines.length || sdLeaf(sdProgram.name) !== sdLeaf(sdRun.name)) return false;
  const path = sdRun.name.replace(/^\/+/, '').toLowerCase();
  let card = sdFiles.filter(f => f.name.toLowerCase() === path);
  if (!card.length) card = sdFiles.filter(f => sdLeaf(f.name) === sdLeaf(path));   // SD: leaves out the folder
  return sdProgram.size === undefined || !card.length || card.some(f => f.size === sdProgram.size);
}

function sdStart(path) {
  if (macRun) return;
  sdRun = { name: path, ended: false, idle: 0, lines: false, read: 0, shown: 0 };
  if (sdMatches()) executedSetStart(0);
}

function sdOnEnd() { if (sdRun) { sdRun.ended = true; sdRun.idle = 0; } }
function sdOnClose() { sdRun = null; sdFiles = []; }

function sdOnStatus(parts) {
  if (macRun || running || stopping) return;
  const field = key => { const p = parts.find(p => p.startsWith(key + ':')); return p && p.slice(key.length + 1); };
  const sd = field('SD'), read = parseFloat(sd);
  if (!isNaN(read)) {
    const name = sd.slice(sd.indexOf(',') + 1);
    // Started somewhere else, or once more
    if (!sdRun || sdRun.ended || sdLeaf(sdRun.name) !== sdLeaf(name)) sdStart(name);
  } else if (!sdRun || sdRun.idle > 1 || !sdRun.ended && !tcSdJob) return;   // there is nothing to follow
  if (!sdMatches()) return;
  if (sdProgram.map && sdProgram.map.atc !== tcSetup.atc) sdProgram.map = null;
  const { total } = sdLineMap(), ln = parseInt(field('Ln')), bf = parseInt(field('Bf'));
  if (isNaN(read) && !sdRun.ended) { sdBeforeMacro(ln); return; }
  // The file has been read, but its last moves may still run
  if (sdRun.ended) {
    sdRun.idle = parts[0] === 'Idle' ? sdRun.idle + 1 : 0;
    if (sdRun.idle > 1) { sdShowLine(total - 1); return; }
  }
  if (ln) sdRun.lines = true;
  const { index, about, last } = sdLineAt(sdRun.ended ? 1 : read / 100, ln, bf);
  sdRun.read = last;
  // Without a number, a move that isn't in the file runs, such as parking
  if (index >= 0 && (ln || !sdRun.lines)) sdShowLine(Math.min(index, total - 1), about);
}

// Index of the running line. read: share of the file that was read, which is rounded to 0.1%
function sdLineAt(read, ln, bf) {
  const { at, macros, total } = sdLineMap(), { ends } = sdProgram;
  const lineAt = share => { let lo = 0, hi = total - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (ends[mid] < share) lo = mid + 1; else hi = mid; } return lo; };
  // From the last line read, back over the moves that still wait in the planner
  let guess = lineAt(read);
  const last = lineAt(read + 0.001) + 1;
  for (let left = isNaN(bf) ? 0 : conPlanner - bf; guess > 0; guess--) if ((left -= conLineBlocks(guess)) <= 0) break;

  // Numbers can come more than once, and the line can't be one that was not read yet
  const near = (at.get(ln) || []).filter(i => i <= last).reduce((a, b) => a < 0 || Math.abs(b - guess) < Math.abs(a - guess) ? b : a, -1);
  // After a macro, only a file with N words gets back to its own numbers
  const sure = near >= 0 && (!macros.length || last <= macros[0] || toolpathHasN && Math.abs(near - guess) <= Math.max(20, total / 100));
  return sure ? { index: near, about: false, last } : { index: guess, about: true, last };
}

// While the controller reads a macro, the report has no SD:, and the moves before the macro can still run.
// Then Ln: is one of theirs, or a line number of the macro
function sdBeforeMacro(ln) {
  const { at, macros } = sdLineMap(), macro = macros.find(i => i >= sdRun.read - 2);
  if (macro === undefined || macro !== macros[0] && !toolpathHasN) return;
  const index = (at.get(ln) || []).find(i => i >= sdRun.shown && i <= macro);
  if (index !== undefined) sdShowLine(index);
}

function sdShowLine(index, about) {
  sdRun.shown = index;
  updateProgress(index + 1, sdLineMap().total, about);
  let i = index, key = i + 1;
  if (toolpathHasN) for (key = 0; i >= 0 && !key; i--) key = +(gcStrip(gcodeLines[i]).match(/^\/?\s*N\s*(\d+)/) || [])[1] || 0;
  if (!key) return;
  segmentIndex = key;
  updateExecutedPath(key);
}
