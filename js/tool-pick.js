// ═══════════════════════════════════════════════
// CHANGE TO A TOOL FROM THE TOOL TABLE
// ═══════════════════════════════════════════════
// A tap on a tool opens a strip under its row, in the tab and in the tile. Its buttons send
// the change, so one tap never moves the machine. Without a list there is a box to type a
// tool number, with the same strip. The change itself is followed by tool-change.js.

let tpTool = null;   // the tool tapped or typed
let tpDia  = null;   // diameter typed for it but not saved yet

function tpPick(tool) {
  tpTool = tool === tpTool ? null : tool;
  tpDia = null;
  tpRenderRows();
  ['tpStripTab', 'tpStripTile'].forEach(id => {
    const el = document.getElementById(id);
    if (el && el.offsetParent) el.closest('tr').scrollIntoView({ block: 'nearest' });
  });
}

function tpTyped(input) {
  tpTool = /^\d+$/.test(input.value.trim()) ? parseInt(input.value) : null;
  tpInputs().forEach(other => { if (other !== input) other.value = input.value; });
  tpRender();
}

function tpInputs() { return ['tpNumTab', 'tpNumTile'].map(id => document.getElementById(id)); }

// A button was pressed or the list is read again. Close the strip: it would show other
// buttons in the same place, under a finger that may tap twice
function tpClear() {
  tpTool = null; tpDia = null;
  tpInputs().forEach(input => { input.value = ''; });
  tpRenderRows();
}

function tpRenderRows() { renderToolTableRows(); renderModTT(); tpRender(); }

// The strip's row in the tables, below the row of its tool
// The field is outside the part that status reports render again, or they would interrupt typing
function tpRow(tool, id) {
  if (tool !== tpTool) return '';
  return `<tr class="tp-row"><td colspan="8"><div class="tp-strip"><div id="${id}"></div>
    <div class="tp-dia">
      <label for="${id}Dia">Diameter (mm)</label>
      <input class="tp-input" id="${id}Dia" type="number" inputmode="decimal" min="0" step="any" value="${tpDia ?? tpStoredDia()}"
        oninput="tpDiaTyped(this)" onkeydown="if (event.key === 'Enter') tpSaveDia()">
      <button class="tb-btn tp-save" onclick="tpSaveDia()">SAVE DIAMETER</button>
    </div></div></td></tr>`;
}

// Also called for every status report, because the machine's state decides which buttons work
function tpRender() {
  const box = connected && ttNoList;
  document.getElementById('tpBoxTab').classList.toggle('show', box);
  document.getElementById('tpBoxTile').classList.toggle('show', box);
  const html = tpTool === null ? '' : tpHtml(tpView(tpTool));
  ['tpStripTab', 'tpStripTile'].forEach(id => { if (document.getElementById(id)) tcSetHtml(id, html); });
  document.querySelectorAll('.tp-save').forEach(btn => { btn.disabled = !!tpProblem() || tpNewDia() === null; });
  ['tpStripBoxTab', 'tpStripBoxTile'].forEach(id => tcSetHtml(id, box ? html : ''));
}

function tpHtml(view) {
  return `<div class="tp-title">${esc(view.title)}</div>` + view.notes.map(t => `<div class="tp-note">${esc(t)}</div>`).join('') +
    (view.problem ? `<div class="tp-note tp-problem">${esc(view.problem)}.</div>` : '') +
    `<div class="tp-buttons">${view.buttons.map(([label, action, enabled, cls]) =>
      `<button class="tb-btn ${cls || ''}" onclick="${action}"${enabled ? '' : ' disabled'}>${label}</button>`).join('')}</div>`;
}

// What keeps every button of the strip from working, or ''
function tpProblem() {
  if (!connected) return 'Not connected';
  if (running) return 'A job is running';
  if (controllerBusy()) return controllerBusy();
  if (tcReading) return 'The settings of the controller are being read';
  return macState() === 'IDLE' ? '' : 'The machine has to be idle';
}

// What keeps M6 from working, or ''. It would end in an error, or open the drawbar of a turning spindle
function tpChangeProblem() {
  if (!tcHomedEnough()) return 'Home the machine to change tools';
  return tcSpindleOn ? 'Stop the spindle to change tools' : '';
}

function tpView(tool) {
  const { mode, atc } = tcSetup, current = currentToolNumber;
  const find = n => ttEntries.find(e => e.tool === n), pocketOf = n => (find(n) || { pocket: 0 }).pocket;
  const describe = n => ['T' + n, (find(n) || {}).name, pocketOf(n) > 0 && 'Pocket ' + pocketOf(n)].filter(Boolean).join(' · ');
  const busy = tpProblem(), blocked = busy ? '' : tpChangeProblem();

  if (tool === 0 || tool === current) {
    if (current === 0) return { title: 'The spindle is empty', notes: [], buttons: [] };
    const empty = ['SPINDLE IS EMPTY', 'tpSetLoaded(0)', !busy];
    const view = { title: describe(current), problem: busy, buttons: [empty] };
    // The $341 modes want a touch-off after T0 M6, with no tool to touch off
    if (!atc || tcSetup.keepsT0) {
      view.notes = ['This tool is in the spindle. After you take it out by hand, press SPINDLE IS EMPTY to tell the controller. Nothing moves.'];
      return view;
    }
    view.notes = [pocketOf(current) > 0 ? `This tool is in the spindle. The ATC will put it back in pocket ${pocketOf(current)} and leave the spindle empty.`
                                        : 'This tool is in the spindle. The controller will ask you to take it out by hand.',
                  'SPINDLE IS EMPTY only tells the controller that it is already out. Nothing moves.'];
    view.problem = busy || blocked;
    if (!blocked) view.buttons.unshift(['UNLOAD T' + current, 'tpChange(0)', !busy, 'primary']);
    return view;
  }

  const view = { title: describe(tool), notes: [], problem: busy, buttons: [['ALREADY IN SPINDLE', `tpSetLoaded(${tool})`, !busy]] };
  if (mode === 4) view.notes.push('The controller ignores tool changes ($341 = 4). Fit the tool by hand, then press ALREADY IN SPINDLE.');
  else {
    const out = atc && current !== 0 && pocketOf(current) === 0 ? `You take out T${current} by hand. ` : '';
    view.notes.push(out + (!atc ? 'You fit it by hand. A panel guides you through it.'
      : pocketOf(tool) > 0 ? `The ATC will fetch it from pocket ${pocketOf(tool)}.`
      : 'You fit it by hand when the controller asks.'));
    view.problem = busy || blocked;
    if (!blocked) view.buttons.unshift(['CHANGE TO T' + tool, `tpChange(${tool})`, !busy, 'primary']);
  }
  view.notes.push('ALREADY IN SPINDLE only tells the controller that it is loaded. Nothing moves. ' +
    (tpHasLength(tool) ? 'Its stored length is used.' : 'Its length is not known, so measure it or zero Z before a job.'));
  return view;
}

function tpHasLength(tool) { const entry = ttEntries.find(e => e.tool === tool); return !!entry && !!entry.z; }

function tpChange(tool) {
  if (tpProblem() || tpChangeProblem()) return;
  if (sendCmd(`T${tool} M6`)) tpClear();
}

// Tells grblHAL which tool is loaded
async function tpSetLoaded(tool) {
  if (tpProblem()) return;
  // M61 does nothing for a tool that is already selected, for example by a change that
  // failed. So select the present one first
  const lines = ['T' + currentToolNumber, 'M61 Q' + tool];
  // It also keeps the length offset of the tool before it, and a later Tn M6 for the same tool is skipped
  if (tool && tpHasLength(tool)) lines.push('G43 H' + tool);
  tpClear();
  for (const line of lines)
    if (await new Promise(resolve => { if (!sendCmd(line, resolve)) resolve(''); }) !== 'ok') return;
}

// ── Diameter ──────────────────────────────────────────────────────────────────
function tpStoredDia() { return (ttEntries.find(e => e.tool === tpTool) || {}).d || 0; }

function tpDiaTyped(input) {
  tpDia = input.value;
  document.querySelectorAll('.tp-dia input').forEach(other => { if (other !== input) other.value = input.value; });
  tpRender();
}

// The typed diameter if it can be saved and differs from the stored one, or null
function tpNewDia() {
  const dia = parseFloat(tpDia);
  return Number.isFinite(dia) && dia >= 0 && dia !== tpStoredDia() ? dia : null;
}

// grblHAL takes the radius. Without axis words the offsets of the tool stay as they are
function tpSaveDia() {
  const dia = tpNewDia();
  if (dia === null || tpProblem()) return;
  // A program can leave the controller in inches. Read the table again to show what was stored
  sendCmd(`G10 L1 P${tpTool} R${+(dia / 2).toFixed(4)} G21`, raw => { if (raw === 'ok') loadToolTable(); });
}
