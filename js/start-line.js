// ═══════════════════════════════════════════════
// START FROM LINE
// ═══════════════════════════════════════════════
// The operator picks a line and jogs above the resume point. FlexiSender puts the state
// from gcStep() back on the controller, corrects X and Y, feeds Z down and streams the
// rest. slLead() lists the lines that do this. They go ahead of the program, see startJob().

const SL_REACH = 10;          // mm in X and Y the spindle may be away from the resume point
const SL_STEP = 2000;         // lines between two saved states
const SL_ROW = 28;            // px, height of a row in the list
let slShown = false;
let slLine = 0;               // chosen line, counted from 0 in gcodeLines
let slSaved = [];             // state before every SL_STEPth line, filled as far as needed
let slPlan = null;            // slMakePlan() of the chosen line
let slMode = null;            // $32: 0 mill, 1 laser, 2 lathe. null until asked, undefined while asking, NaN if unknown

const slMarker = new THREE.Group();
slMarker.add(
  new THREE.Mesh(new THREE.RingGeometry(1.6, 2.4, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, depthTest: false, transparent: true })),
  new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 12, 0)]), new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true })));
slMarker.children.forEach(o => { o.renderOrder = 2; });
slMarker.visible = false;
pathGroup.add(slMarker);

// The same jog buttons as in the tool change panel. jog.js connects them once the page is loaded
document.getElementById('slJog').innerHTML = document.getElementById('tcJog').innerHTML;

function slNum(v, inches) { return String(+(inches ? v / 25.4 : v).toFixed(inches ? 5 : 4)); }

// ── The state at a line ───────────────────────────────────────────────────────
function slStateAt(index) {
  if (!slSaved.length) slSaved.push(gcStart(wcsShift));
  const st = gcCopy(slSaved[Math.min(Math.floor(index / SL_STEP), slSaved.length - 1)]);
  while (st.line < index) {
    gcStep(st, gcodeLines[st.line]);
    if (st.line === slSaved.length * SL_STEP) slSaved.push(gcCopy(st));
  }
  return st;
}

// A line without its own motion word, such as "X20 Y5", would run as whatever the restart
// did last. This finds the first line that depends on it, and returns it with the G word,
// and for a drilling cycle the depth and other values, that it had from earlier lines.
function slFix(from) {
  const { motion } = from, st = gcCopy(from);
  for (let i = st.line; i < gcodeLines.length; i++) {
    const t = gcParse(gcodeLines[i]);
    if (t && !t.text.startsWith('$') && !gcOwnsAxes(t.gs) && !t.gs.some(g => g >= 43.1 && g < 44)) {
      const { text, words, gs } = t;
      const own = gs.find(g => [0, 1, 2, 3, 5, 33, 38, 73, 76].includes(Math.floor(g)) || g >= 80 && g <= 89);
      const moves = ['X', 'Y', 'Z', 'A', 'B', 'C'].some(a => a in words);
      if (own !== undefined && !(gcIsCycle(motion) && own === motion)) return null;
      if (own !== undefined || moves || (gcIsCycle(motion) && 'R' in words)) {
        if (motion === 80) return null;
        const inches = gs.reduce((v, g) => g === 20 ? true : g === 21 ? false : v, st.inches);
        const absolute = gs.reduce((v, g) => g === 90 ? true : g === 91 ? false : v, st.absolute);
        let add = '';
        if (gcIsCycle(motion)) {
          const rZ = 'R' in words ? words.R * (inches ? 25.4 : 1) + (absolute ? 0 : st.z) : st.cycleR;
          if (!('Z' in words) && st.cycleZ !== null) add += ' Z' + slNum(absolute ? st.cycleZ : st.cycleZ - rZ, inches);
          if (!('R' in words) && rZ !== null) add += ' R' + slNum(absolute ? rZ : rZ - st.z, inches);
          for (const k of ['P', 'Q']) if (!(k in words) && st['cycle' + k] !== null) add += ' ' + k + st['cycle' + k];
        }
        const line = own !== undefined ? text : text.replace(/^(\/?\s*(?:N\s*\d+\s*)?)/, `$1G${motion} `);
        return { index: i, line: line + add, lost: gcIsCycle(motion) ? slLostRepeat(st, i) : '' };
      }
    }
    gcStep(st, gcodeLines[i]);
  }
  return null;
}

// With L, grblHAL repeats a hole by the last X and Y distances of the cycle. Those from before
// the start line can't be given back without drilling somewhere else
function slLostRepeat(st, index) {
  const { motion } = st, left = new Set(['X', 'Y'].filter(a => st['cycle' + a]));
  for (let i = index; left.size && i < gcodeLines.length; i++) {
    const t = gcStep(st, gcodeLines[i]);
    if (st.motion !== motion) break;
    if (!t) continue;
    for (const a of [...left]) if (a in t.words) left.delete(a);
    if (left.size && t.words.L > 1 && !st.absolute) return `Line ${gcodeLineNos[i]} repeats a hole by a distance from before this line. Pick an earlier line, or one after the drilling cycle.`;
  }
  return '';
}

// Everything about a start line that comes from the file. problem: why it can't be used
function slMakePlan(index) {
  const st = slStateAt(index), at = n => 'Line ' + gcodeLineNos[n - 1];
  const lost = Object.keys(st.known).filter(a => !st.known[a]);
  let problem = '';
  if (st.refuse) problem = `${at(st.refuse.line)} ${st.refuse.text}, so the state after it can't be read from the file.`;
  else if (st.ended) problem = 'The program has ended before this line.';
  else if (lost.length) problem = `The ${lost.join(', ')} position is not known here. ${at(st.lost.line)} ${st.lost.text}. Pick a line after the next absolute move of ${lost.join(' and ')}.`;
  const fix = problem ? null : slFix(st);
  return { index, st, problem: problem || (fix && fix.lost) || '', fix };
}

// ── What is sent before the program ───────────────────────────────────────────
function slLead({ st }, feed) {
  const at = a => st.known[a] ? ` ${a}${slNum(st[a.toLowerCase()])}` : '';
  const lines = [`G80 G21 G90 G94 G${st.plane}` + (st.wcs ? ' ' + st.wcs : '')];
  if (st.offset) lines.push(st.offset);
  if (st.nextTool !== st.tool) lines.push('T' + st.nextTool);
  lines.push((st.speed !== null ? 'S' + st.speed + ' ' : '') + 'M' + st.spindle, 'M9');
  if (st.mist) lines.push('M7');
  if (st.flood) lines.push('M8');
  if (at('X') || at('Y')) lines.push(`G1${at('X')}${at('Y')} F${feed}`);
  const units = st.inches ? 'G20' : 'G21';
  const rotary = ['A', 'B', 'C'].filter(a => st.known[a]).map(a => ' ' + a + slNum(st[a])).join('');
  if (rotary) lines.push(`${units} G1${rotary} F${slNum(feed, st.inches)}`, 'G21');
  if (at('Z')) lines.push(`G1${at('Z')} F${feed}`);
  lines.push(`${units} ${st.absolute ? 'G90' : 'G91'} ${st.toR ? 'G99' : 'G98'} G${st.feedMode}` + (st.feed !== null ? ' F' + slNum(st.feed, st.inches) : ''));
  return lines;
}

// ── Checks against the machine ────────────────────────────────────────────────
function slOffset({ st }) {
  const dx = st.known.X ? st.x - machineX : 0, dy = st.known.Y ? st.y - machineY : 0;
  return { xy: Math.hypot(dx, dy), above: st.known.Z ? machineZ - st.z : null };
}

function slFeed() { return parseFloat(document.getElementById('slFeed').value); }

// What still has to happen before START works. todo: the wrong work offset, which has a button
function slTodo(plan) {
  if (plan.problem) return [plan.problem];
  if (!connected) return ['Connect to the controller.'];
  if (controllerBusy()) return [controllerBusy() + '.'];
  const state = macState().split(':')[0], { st } = plan, list = [];
  if (state === 'ALARM') return ['The controller is in alarm. If it lost its position, home the machine. Otherwise use UNLOCK.'];
  if (state !== 'IDLE' || running) return ['Wait until the machine is idle.'];
  if (slMode === 1 || slMode === 2) return [`Start from line doesn't support ${slMode === 1 ? 'laser' : 'lathe'} mode ($32).`];
  if (slMode == null || !wcsActive) return ['Reading the controller…'];
  if (slWrongWcs(plan)) return [`This part of the program runs in ${st.wcs}, and ${wcsActive} is active.`];
  const { xy, above } = slOffset(plan);
  if (xy > SL_REACH) list.push(`Jog within ${SL_REACH} mm of the resume point in X and Y.`);
  if (above !== null && above < -0.005) list.push('Raise Z above the resume point.');
  if (!(slFeed() > 0)) list.push('Enter an entry feed.');
  return list;
}

function slWrongWcs({ st }) { return !!st.wcs && !!wcsActive && st.wcs !== wcsActive; }

function slWarnings({ st }) {
  const list = [];
  if (slLine === jobLast && slStopped() === jobLast)
    list.push('The job was stopped. The controller had read up to this line, and was still cutting an earlier one. Pick the line where the cut ended.');
  if (st.tool !== null && st.tool !== currentToolNumber)
    list.push(`The program uses T${st.tool} here, and T${currentToolNumber} is loaded. To change it, send T${st.tool} M6 in the console.`);
  if (!st.wcs && jobWcs && jobWcs !== wcsActive) list.push(`The job was started in ${jobWcs}, and ${wcsActive} is active now.`);
  st.notes.forEach(n => list.push(`Line ${gcodeLineNos[n.line - 1]} uses ${n.code}, which is not repeated. Set it yourself if it is still needed.`));
  return list;
}

// Called by startJob() at the moment of starting. Returns { lead, fix }, or null
function slBegin(index) {
  const plan = slMakePlan(index), todo = slTodo(plan);
  if (todo.length) { log('err', 'Start from line: ' + todo[0]); return null; }
  slClose();
  return { lead: slLead(plan, slFeed()), fix: plan.fix };
}

async function slReadMode() {
  slMode = undefined;
  delete settingsValues[32];
  if (await new Promise(resolve => cmdSend('$32', resolve, { quiet: true })) !== 'ok') cmdSend('', null, { quiet: true });
  slMode = parseInt(settingsValues[32]);
  slRender();
}

// ── Panel ─────────────────────────────────────────────────────────────────────
function slOpen() {
  if (!gcodeLines.length) { log('err', 'No file loaded'); return; }
  if (slShown) { slClose(); return; }
  slShown = true; slMode = null;
  slSaved = [];               // the work offsets may have changed
  slRender();                 // the list needs its size before it can scroll
  slPick(slStopped() ?? Math.min(slLine, gcodeLines.length - 1), true);
}

function slClose() { slShown = false; slRender(); }

// A new program is loaded
function slReset() { slSaved = []; slLine = 0; slClose(); }

// The line a stopped job was at: the one grblHAL reported last if the file has N words,
// otherwise the last one it accepted. null if no job was stopped
function slStopped() {
  if (jobLast === null) return null;
  if (segmentIndex) for (let i = jobLast; i >= 0; i--) {
    const m = gcStrip(gcodeLines[i]).match(/^\/?\s*N\s*(\d+)/);
    if (m && parseInt(m[1]) === segmentIndex) return i;
  }
  return jobLast;
}

function slPick(index, scroll) {
  slLine = Math.max(0, Math.min(gcodeLines.length - 1, index));
  slPlan = slMakePlan(slLine);
  const input = document.getElementById('slInput'), list = document.getElementById('slList');
  if (document.activeElement !== input) input.value = gcodeLineNos[slLine];
  document.getElementById('slRows').style.height = gcodeLines.length * SL_ROW + 'px';   // or it can't scroll that far
  if (scroll) list.scrollTop = slLine * SL_ROW - (list.clientHeight - SL_ROW) / 2;
  slRenderList();
  slRender();
}

// Typed line numbers are those of the file, which also counts its empty lines
function slTyped() {
  const n = parseInt(document.getElementById('slInput').value);
  if (isNaN(n)) return;
  let lo = 0, hi = gcodeLines.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (gcodeLineNos[mid] < n) lo = mid + 1; else hi = mid; }
  slPick(lo, true);
}

function slRenderList() {
  const list = document.getElementById('slList');
  const first = Math.max(0, Math.floor(list.scrollTop / SL_ROW) - 2), rows = [];
  for (let i = first; i < Math.min(gcodeLines.length, first + 12); i++)
    rows.push(`<div class="sl-row${i === slLine ? ' active' : ''}" data-i="${i}" style="top:${i * SL_ROW}px"><span>${gcodeLineNos[i]}</span>${esc(gcodeLines[i])}</div>`);
  document.getElementById('slRows').innerHTML = rows.join('');
}

document.getElementById('slList').addEventListener('scroll', slRenderList);
document.getElementById('slList').addEventListener('click', e => {
  const row = e.target.closest('.sl-row');
  if (row) { document.activeElement.blur(); slPick(+row.dataset.i); }   // so that the arrow keys jog again
});

function slOnStatus() {
  if (jobEnding && macState() === 'IDLE') { jobEnding = false; jobLast = null; }
  if (!slShown) return;
  if (running) { slClose(); return; }
  if (slMode === null && macReady() && !sentQueue.length) slReadMode();
  slRender();
}

function slRender() {
  const shown = slShown && !tc;     // a tool change has its panel in the same place
  document.getElementById('slPanel').classList.toggle('show', shown);
  const plan = slPlan, usable = shown && plan && !plan.problem;
  slMarker.visible = !!(usable && (plan.st.known.X || plan.st.known.Y));
  if (!shown || !plan) return;

  const { st } = plan, todo = slTodo(plan), rows = [];
  if (usable) {
    const at3d = gcFromFirst(st, st.x, st.y, st.z);
    slMarker.position.set(at3d.x, at3d.z, -at3d.y);
    slMarker.scale.setScalar(spherical.radius / 120);
    const at = ['X', 'Y', 'Z', 'A', 'B', 'C'].filter(a => st.known[a]).map(a => a + ' ' + st[/[XYZ]/.test(a) ? a.toLowerCase() : a].toFixed(3));
    rows.push(['Resume at', at.join('  ') || 'The program has not moved yet']);
    if (connected && !slWrongWcs(plan)) {
      const { xy, above } = slOffset(plan);
      rows.push(['Spindle is', xy.toFixed(1) + ' mm away' + (above === null ? '' : `, ${Math.abs(above).toFixed(1)} mm ${above < 0 ? 'below' : 'above'}`)]);
    }
    rows.push(['Offset', st.wcs || wcsActive || 'Active one']);
    if (st.tool !== null) rows.push(['Tool', 'T' + st.tool]);
    rows.push(['Spindle', st.spindle === 5 ? 'Off' : (st.spindle === 3 ? 'CW' : 'CCW') + (st.speed !== null ? ' ' + st.speed + ' RPM' : '')]);
    rows.push(['Coolant', [st.mist && 'Mist', st.flood && 'Flood'].filter(Boolean).join(' and ') || 'Off']);
    if (st.feed !== null) rows.push(['Feed', slNum(st.feed) + (st.feedMode === 95 ? ' mm/rev' : ' mm/min')]);
  }
  const notes = (cls, items) => items.map(t => `<div class="${cls}">${esc(t)}</div>`).join('');
  tcSetHtml('slBody', (rows.length ? '<table class="sl-facts">' + rows.map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('') + '</table>' : '') +
    notes('tc-note', todo) + (usable ? notes('tc-warn', slWarnings(plan)) : ''));
  const wrong = usable && slWrongWcs(plan) && macReady();
  tcSetHtml('slButtons', (wrong ? `<button class="tb-btn wide" onclick="setWCS('${st.wcs}')">SELECT ${st.wcs}</button>` : '') +
    `<button class="tb-btn success" onclick="startJob(false, slLine)"${todo.length ? ' disabled' : ''}>START</button><button class="tb-btn" onclick="slClose()">CANCEL</button>`);
  document.getElementById('slTip').textContent = 'New bit with the same tool number? Set its length first' + (tcSetup.atc ? ', with $TCREMEASURE.' : ': jog it to Z zero on the work and zero Z.');
}
