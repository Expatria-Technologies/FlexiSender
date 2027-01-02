// ═══════════════════════════════════════════════
// PROBING
// The routines are grblHAL macros on the controller's file system, called with
// o<name> call. Parameters are passed in numbered variables, with the same
// numbers that Probe Basic uses where it has an equivalent.
// Macros report results as [MSG:PROBE:NAME=value].
// ═══════════════════════════════════════════════
const PRB_MIN_BUILD = 20241116;   // first grblHAL build with named o-calls to files

// check: 'pos' must be above 0, 'min0' must be 0 or more
const PRB_PARAMS = [
  { group: 'Probe' },
  { key: 'tip',      num: 3013, label: 'Tip diameter (mm)', def: 2,    check: 'min0', title: '0 uses the diameter from the tool table' },
  { key: 'tool',     num: 3014, label: 'Tool number',       def: 0,    check: 'min0', title: 'Probing is refused when another tool is loaded. 0 skips the check' },
  { key: 'cal',      num: 3032, label: 'Calibration offset (mm)', def: 0, title: 'Set by the calibration routines' },
  { group: 'Feed rates (mm/min)' },
  { key: 'slow',     num: 3015, label: 'Slow probe',        def: 25,   check: 'min0', title: '0 skips the second, slow touch' },
  { key: 'fast',     num: 3016, label: 'Fast probe',        def: 150,  check: 'pos' },
  { key: 'traverse', num: 3017, label: 'Traverse',          def: 800,  check: 'pos' },
  { group: 'Distances (mm)' },
  { key: 'maxxy',    num: 3018, label: 'Max XY distance',   def: 10,   check: 'pos', title: 'How far to search sideways for a face, past where it is expected' },
  { key: 'clrxy',    num: 3019, label: 'XY clearance',      def: 2,    check: 'pos', title: 'Back off distance before the slow touch' },
  { key: 'maxz',     num: 3020, label: 'Max Z distance',    def: 15,   check: 'pos', title: 'How far to search down for the top' },
  { key: 'clrz',     num: 3021, label: 'Z clearance',       def: 3,    check: 'pos', title: 'Height above the top for moves across the stock' },
  { key: 'depth',    num: 3022, label: 'Extra probe depth', def: 0,    check: 'min0', title: 'Faces are probed one tip diameter below the top, plus this' },
  { key: 'step',     num: 3023, label: 'Step off width',    def: 8,    check: 'pos', title: 'How far to move sideways past an edge before going down' },
  { key: 'edge',     num: 3024, label: 'Edge width',        def: 30,   check: 'pos', title: 'Distance between the two points of an edge angle' },
];

// Expected or known sizes, shown beside the routine that needs them
const PRB_HINTS = {
  dia:    { label: 'Expected diameter (mm)', def: 25 },
  xw:     { label: 'Expected X width (mm)',  def: 50 },
  yw:     { label: 'Expected Y width (mm)',  def: 50 },
  caldia: { label: 'True diameter (mm)',     def: 25 },
  calx:   { label: 'True X width (mm)',      def: 50 },
  caly:   { label: 'True Y width (mm)',      def: 50 },
  // The height map, see height-map.js
  hmx:    { label: 'X start (mm)',           def: 0 },
  hmy:    { label: 'Y start (mm)',           def: 0 },
  hmw:    { label: 'Width, X (mm)',          def: 50 },
  hmh:    { label: 'Height, Y (mm)',         def: 50 },
  hmgx:   { label: 'Grid size X (mm)',       def: 5 },
  hmgy:   { label: 'Grid size Y (mm)',       def: 5 },
};

const PRB_RESULTS = {
  X: 'X edge', Y: 'Y edge', Z: 'Z surface',
  X_CENTRE: 'X centre', Y_CENTRE: 'Y centre', X_WIDTH: 'X width', Y_WIDTH: 'Y width',
  DIAMETER: 'Diameter', EDGE_ANGLE: 'Edge angle (°)', EDGE_DELTA: 'Edge delta', CAL_OFFSET: 'Calibration offset',
};

// ── Tile drawings ─────────────────────────────────────────────────────────────
// 100 × 100, seen from above with Y+ up. Green dot = where to start.
function prbSvg(body) { return '<svg viewBox="0 0 100 100" aria-hidden="true">' + body + '</svg>'; }
function prbRect(x, y, w, h, cls) { return `<rect class="${cls || 'stock'}" x="${x}" y="${y}" width="${w}" height="${h}"/>`; }
function prbCirc(x, y, r, cls) { return `<circle class="${cls}" cx="${x}" cy="${y}" r="${r}"/>`; }
function prbDot(x, y) { return prbCirc(x, y, 5, 'start'); }
function prbArrow(x1, y1, x2, y2) {
  const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const bx = x2 - ux * 9, by = y2 - uy * 9;
  return `<path class="move" d="M${x1} ${y1}L${bx} ${by}"/>` +
    `<path class="head" d="M${x2} ${y2}L${bx - uy * 5.5} ${by + ux * 5.5}L${bx + uy * 5.5} ${by - ux * 5.5}Z"/>`;
}
const PRB_DRAW = {
  z:       () => prbRect(12, 12, 76, 76) + prbDot(50, 50) + prbCirc(50, 50, 13, 'move'),
  outside: (sx, sy) => prbRect(sx < 0 ? 42 : 8, sy < 0 ? 8 : 42, 50, 50) +
    prbArrow(50 + sx * 42, 50 + sy * 10, 50 + sx * 9, 50 + sy * 10) +
    prbArrow(50 - sx * 12, 50 - sy * 42, 50 - sx * 12, 50 - sy * 9) + prbDot(50 - sx * 12, 50 + sy * 10),
  inside:  (sx, sy) => prbRect(8, 8, 84, 84) + prbRect(sx < 0 ? 34 : 8, sy < 0 ? 8 : 34, 58, 58, 'void') +
    prbArrow(50 - sx * 18, 50 + sy * 2, 50 + sx * 15, 50 + sy * 2) +
    prbArrow(50 - sx * 18, 50 + sy * 18, 50 - sx * 18, 50 - sy * 15) + prbDot(50 + sx * 26, 50 - sy * 26),
  edge:    (axis, dir, top) => {
    const s = dir > 0 ? 1 : -1;
    if (axis === 0) return prbRect(s > 0 ? 46 : 8, 12, 46, 76) + prbArrow(50 - s * 42, 50, 50 - s * 5, 50) + prbDot(top ? 50 + s * 12 : 50 - s * 38, 50);
    return prbRect(12, s > 0 ? 8 : 46, 76, 46) + prbArrow(50, 50 + s * 42, 50, 50 + s * 5) + prbDot(50, top ? 50 - s * 12 : 50 + s * 38);
  },
  boss:    round => (round ? prbCirc(50, 50, 25, 'stock') : prbRect(24, 28, 52, 44)) +
    prbArrow(3, 50, 23, 50) + prbArrow(97, 50, 77, 50) +
    (round ? prbArrow(50, 3, 50, 24) + prbArrow(50, 97, 50, 76) : prbArrow(50, 4, 50, 27) + prbArrow(50, 96, 50, 73)) + prbDot(50, 50),
  pocket:  (round, centre) => prbRect(4, 4, 92, 92) + (round ? prbCirc(50, 50, 33, 'void') : prbRect(17, 22, 66, 56, 'void')) +
    prbArrow(42, 50, 19, 50) + prbArrow(58, 50, 81, 50) +
    (round ? prbArrow(50, 42, 50, 19) + prbArrow(50, 58, 50, 81) : prbArrow(50, 42, 50, 24) + prbArrow(50, 58, 50, 76)) +
    (centre ? prbDot(50, 50) : prbDot(10, 50)),
  ridge:   axis => axis === 0
    ? prbRect(34, 8, 32, 84) + prbArrow(6, 50, 33, 50) + prbArrow(94, 50, 67, 50) + prbDot(50, 50)
    : prbRect(8, 34, 84, 32) + prbArrow(50, 6, 50, 33) + prbArrow(50, 94, 50, 67) + prbDot(50, 50),
  valley:  (axis, centre) => axis === 0
    ? prbRect(4, 8, 18, 84) + prbRect(78, 8, 18, 84) + prbArrow(42, 50, 24, 50) + prbArrow(58, 50, 76, 50) + prbDot(centre ? 50 : 13, 50)
    : prbRect(8, 4, 84, 18) + prbRect(8, 78, 84, 18) + prbArrow(50, 42, 50, 24) + prbArrow(50, 58, 50, 76) + prbDot(50, centre ? 50 : 87),
  angle:   (axis, dir) => {
    // Drawn for a left edge, then turned to the side that is probed
    const turn = axis === 0 ? (dir > 0 ? 0 : 180) : (dir > 0 ? 270 : 90);
    // The first point is always at the lower or left end
    const y = axis === 0 ? (dir > 0 ? 72 : 28) : (dir > 0 ? 28 : 72);
    return `<g transform="rotate(${turn} 50 50)"><path class="stock" d="M44 8L92 8L92 92L34 92Z"/>` +
      prbArrow(6, 28, 40, 28) + prbArrow(6, 72, 35, 72) + prbDot(50, y) + '</g>';
  },
  cornerAngle: (sx, sy) => {
    // Drawn for the front left corner, then turned to the corner that is probed
    const turn = sx === sy ? (sx < 0 ? 0 : 180) : (sx < 0 ? 90 : 270);
    return `<g transform="rotate(${turn} 50 50)"><rect class="stock" x="36" y="64" width="56" height="52" transform="rotate(-6 36 64) translate(0 -52)"/>` +
      prbArrow(4, 42, 32, 42) + prbArrow(48, 96, 48, 65) + prbArrow(80, 96, 80, 62) + prbDot(48, 48) + '</g>';
  },
};

const PRB_HELP = {
  outside: 'Start over the stock, within the step off width of both edges and the max Z distance of the top. Sets X, Y and Z.',
  inside:  'Start over the stock at the corner, within the max Z distance of the top. The step off width must carry the tip clear into the pocket. Sets X, Y and Z.',
  edgeTop: 'Start over the stock, within the step off width of the edge and the max Z distance of the top. Sets this axis and Z.',
  edgeSide: 'Start beside the wall, already at probing depth and within the max XY distance. Moves sideways only. Sets this axis.',
  boss:    'Start over the top, at best near the centre, and within the max Z distance. Sets the centre and Z.',
  wallX:   'Start over the left wall, level with the middle and within the max Z distance of the top. The step off width must carry the tip clear into the pocket. Sets the centre and Z.',
  wallY:   'Start over the front wall, within the max Z distance of the top. The step off width must carry the tip clear into the valley. Sets the centre and Z.',
  centre:  'Start anywhere in the opening, at best near the centre, already at probing depth. Sets the centre only.',
  angle:   'Start over the stock, within the step off width of the edge. The second point is the edge width away, towards Y+ or X+. Sets this axis and Z.',
  cornerAngle: 'Start over the stock, within the step off width of both edges. Touches one face once and the other twice, the edge width apart, so it finds the true corner of turned stock. Sets X, Y and Z.',
  cal:     'Uses a feature of known size to find the calibration offset. The work zero is not changed.',
};

function prbCorners(kind, macro) {
  const names = { '-1,1': 'Back left', '1,1': 'Back right', '-1,-1': 'Front left', '1,-1': 'Front right' };
  return ([sx, sy]) => ({ name: names[sx + ',' + sy], help: PRB_HELP[kind], macro, args: () => [sx, sy], svg: PRB_DRAW[kind](sx, sy) });
}
function prbEdge(name, axis, dir, top) {
  return { name, help: top ? PRB_HELP.edgeTop : PRB_HELP.edgeSide, macro: 'probe_edge', args: () => [axis, dir, top], svg: PRB_DRAW.edge(axis, dir, top) };
}
function prbAngle(name, axis, dir) {
  return { name, help: PRB_HELP.angle, macro: 'probe_angle', args: () => [axis, dir], svg: PRB_DRAW.angle(axis, dir), turns: true };
}
function prbCornerAngle(name, sx, sy) {
  return { name, help: PRB_HELP.cornerAngle, macro: 'probe_corner_angle', args: () => [sx, sy], svg: PRB_DRAW.cornerAngle(sx, sy), turns: true };
}
const PRB_Z = { name: 'Z surface', help: 'Start above the surface, within the max Z distance. Sets Z.', macro: 'probe_z', args: () => [], svg: PRB_DRAW.z() };
const prbOut = prbCorners('outside', 'probe_outside_corner'), prbIn = prbCorners('inside', 'probe_inside_corner');

const PRB_PAGES = [
  { id: 'outside', name: 'Outside corners', note: 'Find the top, then the outer faces of the stock. The green dot is where to start.', items: [
    prbOut([-1, 1]), prbEdge('Back edge', 1, -1, 1), prbOut([1, 1]),
    prbEdge('Left edge', 0, 1, 1), PRB_Z, prbEdge('Right edge', 0, -1, 1),
    prbOut([-1, -1]), prbEdge('Front edge', 1, 1, 1), prbOut([1, -1]) ] },
  { id: 'inside', name: 'Inside corners', note: 'Find the inner walls of a pocket. The single walls are probed from beside the wall at the current height.', items: [
    prbIn([-1, 1]), prbEdge('Probe Y+', 1, 1, 0), prbIn([1, 1]),
    prbEdge('Probe X−', 0, -1, 0), PRB_Z, prbEdge('Probe X+', 0, 1, 0),
    prbIn([-1, -1]), prbEdge('Probe Y−', 1, -1, 0), prbIn([1, -1]) ] },
  { id: 'boss', name: 'Boss & pocket', note: 'Find the centre and size.', items: [
    { name: 'Round boss', help: PRB_HELP.boss, macro: 'probe_boss', hints: ['dia'], args: h => [h.dia, h.dia, 1], svg: PRB_DRAW.boss(true) },
    { name: 'Round pocket, from wall', help: PRB_HELP.wallX, macro: 'probe_pocket', hints: ['dia'], args: h => [h.dia, h.dia, 1, 0], svg: PRB_DRAW.pocket(true, false) },
    { name: 'Round pocket, from centre', help: PRB_HELP.centre, macro: 'probe_pocket', hints: ['dia'], args: h => [h.dia, h.dia, 1, 1], svg: PRB_DRAW.pocket(true, true) },
    { name: 'Rectangular boss', help: PRB_HELP.boss, macro: 'probe_boss', hints: ['xw', 'yw'], args: h => [h.xw, h.yw, 0], svg: PRB_DRAW.boss(false) },
    { name: 'Rect. pocket, from wall', help: PRB_HELP.wallX, macro: 'probe_pocket', hints: ['xw', 'yw'], args: h => [h.xw, h.yw, 0, 0], svg: PRB_DRAW.pocket(false, false) },
    { name: 'Rect. pocket, from centre', help: PRB_HELP.centre, macro: 'probe_pocket', hints: ['xw', 'yw'], args: h => [h.xw, h.yw, 0, 1], svg: PRB_DRAW.pocket(false, true) } ] },
  { id: 'ridge', name: 'Ridge & valley', note: 'Find the centre and width along one axis.', items: [
    { name: 'Ridge X', help: PRB_HELP.boss, macro: 'probe_boss', hints: ['xw'], args: h => [h.xw, 0, 0], svg: PRB_DRAW.ridge(0) },
    { name: 'Valley X, from wall', help: PRB_HELP.wallX, macro: 'probe_pocket', hints: ['xw'], args: h => [h.xw, 0, 0, 0], svg: PRB_DRAW.valley(0, false) },
    { name: 'Valley X, from centre', help: PRB_HELP.centre, macro: 'probe_pocket', hints: ['xw'], args: h => [h.xw, 0, 0, 1], svg: PRB_DRAW.valley(0, true) },
    { name: 'Ridge Y', help: PRB_HELP.boss, macro: 'probe_boss', hints: ['yw'], args: h => [0, h.yw, 0], svg: PRB_DRAW.ridge(1) },
    { name: 'Valley Y, from wall', help: PRB_HELP.wallY, macro: 'probe_pocket', hints: ['yw'], args: h => [0, h.yw, 0, 0], svg: PRB_DRAW.valley(1, false) },
    { name: 'Valley Y, from centre', help: PRB_HELP.centre, macro: 'probe_pocket', hints: ['yw'], args: h => [0, h.yw, 0, 1], svg: PRB_DRAW.valley(1, true) } ] },
  { id: 'angle', name: 'Edge angle', note: 'Find how far the stock is turned from the axes of the WCS, from two points on an outer edge. The corners also find the true corner. Keep the max XY distance around the stock clear.', items: [
    prbCornerAngle('Back left + angle', -1, 1), prbAngle('Back edge', 1, -1), prbCornerAngle('Back right + angle', 1, 1),
    prbAngle('Left edge', 0, 1), null, prbAngle('Right edge', 0, -1),
    prbCornerAngle('Front left + angle', -1, -1), prbAngle('Front edge', 1, 1), prbCornerAngle('Front right + angle', 1, -1) ] },
  { id: 'map', name: 'Height map', note: 'Probe the surface on a grid, then adjust the Z values of the open program to follow it. For warped stock, circuit boards and engraving. X and Y are work coordinates in the active WCS.', items: [
    { name: 'Height map', help: 'Start above the surface, clear of everything in the area, and within the max Z distance of its lowest point. The probe moves between the points at the height it starts from. Needs no scripts on the controller.', run: () => hmStart() } ] },
  { id: 'cal', name: 'Calibration', note: 'Measure something of known size, such as a ring gauge or a 1-2-3 block. The result goes into the calibration offset on the left.', items: [
    { name: 'Round boss', help: PRB_HELP.boss.replace(/ Sets.*/, ' ') + PRB_HELP.cal, macro: 'probe_calibrate', hints: ['caldia'], args: h => [0, h.caldia, h.caldia, 1], svg: PRB_DRAW.boss(true) },
    { name: 'Round pocket', help: PRB_HELP.wallX.replace(/ Sets.*/, ' ') + PRB_HELP.cal, macro: 'probe_calibrate', hints: ['caldia'], args: h => [1, h.caldia, h.caldia, 1], svg: PRB_DRAW.pocket(true, false) }, null,
    { name: 'Rectangular boss', help: PRB_HELP.boss.replace(/ Sets.*/, ' ') + PRB_HELP.cal, macro: 'probe_calibrate', hints: ['calx', 'caly'], args: h => [0, h.calx, h.caly, 0], svg: PRB_DRAW.boss(false) },
    { name: 'Rectangular pocket', help: PRB_HELP.wallX.replace(/ Sets.*/, ' ') + PRB_HELP.cal, macro: 'probe_calibrate', hints: ['calx', 'caly'], args: h => [1, h.calx, h.caly, 0], svg: PRB_DRAW.pocket(false, false) } ] },
];

// ── State ─────────────────────────────────────────────────────────────────────
let prbValues = {};          // parameters and hints by key, as typed
let prbMode = 0;             // 0 = set work zero, 1 = measure only
let prbTurn = false;         // the angle routines also rotate the WCS
let prbPage = 'outside';
let prbItem = PRB_PAGES[0].items[6];
let prbRun = null;           // { reject } while a routine runs
let prbLastError = '';       // latest error message from the controller
let prbTriggered = false;
let prbBuild = 0, prbNewOpt = null;   // from $I+

function prbEl(id) { return document.getElementById(id); }
function probeBusy() { return prbRun !== null; }
// While the controller reads a file from its card, it drops commands without an answer.
// The first report that shows it comes a little after $F= was sent
function sdBusy() { return macSdActive || sentQueue.some(s => /^\$F=/i.test(s.line)); }
// $TCADD and the other commands of the ATC plugin run a macro. A line that arrives before their answer breaks it
function atcCmdBusy() { return sentQueue.some(s => /^\$TC[A-Z]/i.test(s.line)); }
// Says what keeps the controller from taking other commands, or ''
function controllerBusy() { return mpgActive ? 'A pendant is in control' : stopping ? 'The machine is stopping' : probeBusy() ? 'Probing is running' : prbFileBusy ? 'Files are being transferred' : stfBusy ? stfBusy : tcActive() || atcCmdBusy() ? 'A tool change is in progress' : macBusy() ? 'A macro is running' : sdBusy() ? 'A program is running from the SD card' : ''; }

function prbLoadState() {
  PRB_PARAMS.forEach(p => { if (p.key) prbValues[p.key] = String(p.def); });
  Object.keys(PRB_HINTS).forEach(k => { prbValues[k] = String(PRB_HINTS[k].def); });
  try {
    const s = JSON.parse(localStorage.getItem('fs-probing') || '{}');
    Object.assign(prbValues, s.values);
    prbMode = s.mode === 1 ? 1 : 0;
    prbTurn = s.turn === true;
  } catch(_) {}
}
function prbSaveState() {
  try { localStorage.setItem('fs-probing', JSON.stringify({ values: prbValues, mode: prbMode, turn: prbTurn })); } catch(_) {}
}

// ── Rendering ─────────────────────────────────────────────────────────────────
function prbInput(key, label, title) {
  return `<div class="prb-param" title="${title || ''}"><label for="prb-${key}">${label}</label>` +
    `<input class="opt-input" id="prb-${key}" type="text" inputmode="decimal" value="${esc(prbValues[key]).replace(/"/g, '&quot;')}" oninput="prbSetValue('${key}',this)"></div>`;
}
function prbSetValue(key, input) {
  prbValues[key] = input.value;
  input.classList.remove('bad');
  prbSaveState();
  if (key.startsWith('hm')) hmOnInput(key);
  else if (!(key in PRB_HINTS)) mstTouch();
}

function prbRender() {
  prbEl('prbParams').innerHTML = PRB_PARAMS.map(p =>
    p.group ? `<div class="prb-title">${p.group}</div>` : prbInput(p.key, p.label, p.title)).join('');
  prbShowPage(prbPage);
  prbShowResults({});
}

function prbShowPage(id) {
  prbPage = id;
  const page = PRB_PAGES.find(p => p.id === id);
  prbEl('prbPages').innerHTML = PRB_PAGES.map(p =>
    `<button class="prb-page-btn${p.id === id ? ' active' : ''}" onclick="prbShowPage('${p.id}')">${esc(p.name)}</button>`).join('') +
    '<button class="prb-page-btn" onclick="macShowScripts()" title="Install, update and edit the scripts on the MACROS tab">Scripts</button>';
  if (!page.items.includes(prbItem) && !probeBusy()) prbItem = page.items[0];
  prbEl('prbNote').textContent = page.note;
  prbEl('prbGrid').innerHTML = page.items.map((it, i) => it
    ? `<button class="prb-tile${it === prbItem ? ' active' : ''}" onclick="prbSelect(${i})">${prbSvg(it.svg)}${esc(it.name)}</button>` : '<span></span>').join('');
  prbEl('prbTiles').style.display = id === 'map' ? 'none' : '';
  prbEl('hmPage').style.display = id === 'map' ? '' : 'none';
  prbRenderItem();
}

function prbSelect(i) {
  if (probeBusy()) return;
  prbItem = PRB_PAGES.find(p => p.id === prbPage).items[i];
  prbShowPage(prbPage);
}

function prbRenderItem() {
  prbEl('prbSelName').textContent = prbItem.name;
  prbEl('prbSelHelp').textContent = prbItem.help;
  prbEl('prbHints').innerHTML = (prbItem.hints || []).map(k => prbInput(k, PRB_HINTS[k].label)).join('');
  prbRenderButtons();
}

function prbRenderButtons() {
  const busy = probeBusy(), cal = prbItem.macro === 'probe_calibrate';
  prbEl('prbModeSet').classList.toggle('active', prbMode === 0 && !cal);
  prbEl('prbModeMeasure').classList.toggle('active', prbMode === 1 || cal);
  prbEl('prbStart').disabled = busy || prbFileBusy;
  prbEl('prbStop').disabled = !busy;
  prbEl('prbWcs').disabled = busy;
  prbEl('prbTurnClear').disabled = busy;
  prbEl('prbTurnRow').style.display = prbItem.turns ? '' : 'none';
  prbEl('prbTurn').checked = prbTurn;
  prbEl('prbTurn').disabled = busy || prbMode === 1;
  prbEl('prbMode').style.display = prbItem.run ? 'none' : '';
  hmRenderButtons();
}

// ── WCS rotation ──────────────────────────────────────────────────────────────
function prbSetTurn(on) { prbTurn = on; prbSaveState(); }

function prbShowTurn() {
  const text = wcoR ? `${wcsActive || 'WCS'} is rotated ${+wcoR.toFixed(3)}°` : '';
  if (prbEl('prbTurnedText').textContent === text) return;
  prbEl('prbTurnedText').textContent = text;
  prbEl('prbTurned').style.display = text ? '' : 'none';
}

// The WCS turns about its own zero, so clearing the rotation leaves the zero where it is
function prbClearTurn() {
  const failed = why => prbStatus(`${why}. The rotation was not cleared.`, 'err');
  if (sendCmd('G10 L2 P0 R0', raw => { if (raw !== 'ok') failed(raw); })) prbStatus('');
  else failed(!connected ? 'Not connected' : controllerBusy() || 'A job is running');
}

// Firmware that turns the WCS about its own zero reports the angle as WCR:. Other firmware
// turns it about machine zero and loses its position, see issue #9. Waits for the report.
async function prbCheckTurn(run, angle) {
  for (let i = 0; i < 40; i++) {
    if (Math.abs(wcoR - angle) < 0.02) return;
    await Promise.race([run.stopped, new Promise(done => setTimeout(done, 100))]);
  }
  const p = WCS_NAMES.indexOf(wcsActive) + 1;
  throw new Error(`Don't move the machine. This firmware does not report the rotation of the WCS, so its position is not reliable. Send G10 L2 P${p} R0, then press RESET before any move. Rotation needs firmware that reports WCR.`);
}

// The routines measure in the active WCS and set its zero
function prbSetWcs(code) {
  const failed = why => prbStatus(`${why}. The WCS was not changed.`, 'err');
  if (setWCS(code, failed)) prbStatus('');
  else failed(!connected ? 'Not connected' : controllerBusy() || 'A job is running');
}

function prbSetMode(m) { prbMode = m; prbSaveState(); prbRenderButtons(); }

function prbStatus(text, cls) {
  const el = prbEl('prbStatus');
  el.textContent = text;
  el.className = 'prb-status ' + (cls || '');
}

function prbShowResults(results) {
  const names = Object.keys(results);
  prbEl('prbResults').innerHTML = names.length
    ? names.map(n => `<div class="prb-row"><span>${PRB_RESULTS[n] || esc(n)}</span><span>${results[n]}</span></div>`).join('') +
      '<div class="prb-note" style="margin-top:8px">Positions are in the work coordinates from before the run.</div>'
    : '<div class="prb-note">None yet</div>';
}

// ── Input from the controller ─────────────────────────────────────────────────
function probeOnStatus(parts) {
  const pn = parts.find(p => p.startsWith('Pn:'));
  const pins = pn ? pn.slice(3) : '';
  prbTriggered = pins.includes('P');
  prbShowTurn();
  prbShowWarning();
  hmOnPins(pins);
  prbEl('prbLed').classList.toggle('on', prbTriggered);
  // O is grblHAL's own probe disconnected flag, set by an input pin or command 0xA4
  prbEl('prbLedText').textContent = pins.includes('O')
    ? (prbTriggered ? 'Probe disconnected, triggered' : 'Probe disconnected')
    : (prbTriggered ? 'Triggered' : 'Not triggered');
}

function probeOnMessage(raw) {
  let m;
  if ((m = raw.match(/^\[VER:[^\]]*?(\d{8})/))) { prbBuild = parseInt(m[1]); prbShowWarning(); }
  if ((m = raw.match(/^\[NEWOPT:(.*)\]$/))) { prbNewOpt = m[1].split(','); prbShowWarning(); }
  if (!prbRun) return;
  if ((m = raw.match(/^\[MSG:PROBE:(\w+)=(-?[\d.]+)\]$/))) {
    prbRun.results[m[1]] = m[2];
    prbShowResults(prbRun.results);
  } else if ((m = raw.match(/^\[PRB:([^:]+):(\d)\]$/))) {
    prbRun.contact = { z: parseFloat(m[1].split(',')[2]) * reportUnit, hit: m[2] === '1' };
  } else if ((m = raw.match(/^\[MSG:Err(?:or)?:\s*(.*)\]$/))) prbLastError = m[1];
}

function prbShowWarning() {
  let text = '';
  if (connected && prbBuild && prbBuild < PRB_MIN_BUILD)
    text = `This controller runs grblHAL build ${prbBuild}. The probing scripts need build ${PRB_MIN_BUILD} or later.`;
  else if (connected && prbNewOpt && !prbNewOpt.includes('EXPR'))
    text = 'This firmware was built without expression support (NGC_EXPRESSIONS_ENABLE). The probing scripts cannot run without it.';
  const missing = text ? 0 : macMissingScripts().length, all = Object.keys(PRB_DEFAULTS).length;
  if (missing) text = missing === all ? 'The probing scripts were not found on the controller. Probing needs them.'
    : `${missing} of ${all} probing scripts were not found on the controller. Probing needs all of them.`;
  else if (!text && connected && macFailed) text = 'The SD card could not be read, so the probing scripts were not found. Check the card, then open this tab again.';
  else if (!text && connected && prbNewOpt && !macFiles && prbEl('stateText').textContent !== 'IDLE') text = 'The probing scripts will be checked once the machine is idle.';
  prbEl('prbWarnInstall').disabled = prbFileBusy;
  if (prbEl('prbWarnText').textContent === text) return;
  prbEl('prbWarnText').textContent = text;
  prbEl('prbWarnInstall').style.display = missing ? '' : 'none';
  prbEl('prbWarn').style.display = text ? 'flex' : 'none';
}

// Ends a running routine from outside: reset, alarm or lost connection
function probeAbort(reason) {
  if (!prbRun) return;
  sentQueue.length = 0; rxInFlight = 0;   // the lines in flight will not be answered
  prbRun.reject(new Error(reason));
}
function probeOnClose() {
  probeAbort('Connection lost');
  linkFail('Connection lost');
  prbNewOpt = null; prbBuild = 0;
  macOnClose();
  prbShowWarning();
  prbEl('prbLed').classList.remove('on');
  prbEl('prbLedText').textContent = 'Controller not connected';
}

// ── Running a routine ─────────────────────────────────────────────────────────
function prbInRange(v, check) { return Number.isFinite(v) && !(check === 'pos' && v <= 0) && !(check === 'min0' && v < 0); }

// Reads a number typed by the user, and marks the field when it is not usable
function prbNumber(key, check, label) {
  const text = prbValues[key].trim(), v = Number(text);
  const ok = text !== '' && prbInRange(v, check);
  const input = prbEl('prb-' + key);
  if (input) input.classList.toggle('bad', !ok);
  if (!ok) throw new Error(`${label.replace(/ \(.*/, '')} is not valid`);
  return +v.toFixed(4);
}

// Changes a parameter from code
function prbPutValue(key, value) {
  prbValues[key] = String(value);
  const input = prbEl('prb-' + key);
  input.value = prbValues[key];
  input.classList.remove('bad');
  prbSaveState();
}

// Sends one line and waits for its ok
function prbSend(run, line, opts) {
  return Promise.race([run.stopped, new Promise((resolve, reject) => {
    cmdSend(line, raw => raw === 'ok' ? resolve() : reject(new Error(raw)), opts);
  })]);
}

function prbErrorText(e, macro) {
  if (e.message === 'error:20' && prbItem.turns && prbTurn && prbMode === 0) return 'error:20. Rotating the WCS needs firmware built with ROTATION_ENABLE.';
  // Current scripts only refuse a rotated WCS when they are started without this page
  if (/WCS is rotated/.test(prbLastError)) return 'The scripts on the controller are too old for a rotated WCS. Use UPDATE PROBING SCRIPTS on the MACROS tab, or clear the rotation.';
  if (prbLastError) return prbLastError;
  if (e.message === 'ALARM:4') return 'ALARM:4. The probe was already triggered at the start of a move. The XY or Z clearance may be too small.';
  if (macro && /^error:(39|60|64|84)$/.test(e.message)) return `${e.message}. ${macro}.macro could not be opened. Install the probing scripts on the MACROS tab and check that the card is mounted.`;
  return codeExplain(e.message);
}

async function prbStartRoutine() {
  if (controllerBusy()) return;
  if (prbItem.run) { prbItem.run(); return; }
  const item = prbItem, turn = !!item.turns && prbTurn && prbMode === 0;
  let lines;
  try {
    prbCheckReady();
    if (mstWaiting()) throw new Error(MST_WAIT_TEXT);
    if (prbTriggered) throw new Error('The probe is already triggered');
    lines = PRB_PARAMS.filter(p => p.key).map(p => `#${p.num}=${prbNumber(p.key, p.check, p.label)}`);
    // #3031=1 makes the angle scripts rotate the WCS. #3033=1 lets the scripts run in a rotated
    // WCS, see the check below
    lines.push('#3030=' + prbMode, '#3031=' + (turn ? 1 : 0), '#3033=1');
    const hints = {};
    (item.hints || []).forEach(k => { hints[k] = prbNumber(k, 'pos', PRB_HINTS[k].label); });
    lines.push(`o<${item.macro}> call` + item.args(hints).map(a => ` [${a}]`).join(''));
  } catch(e) { prbStatus(e.message, 'err'); return; }

  await prbWork(item, async run => {
    for (const line of lines) await prbSend(run, line);
    if (run.results.CAL_OFFSET !== undefined) {
      prbPutValue('cal', run.results.CAL_OFFSET);
      mstTouch();
    }
    if (turn) await prbCheckTurn(run, parseFloat(run.results.EDGE_ANGLE));
    return 'Done: ' + item.name + (turn ? `. ${wcsActive || 'The WCS'} now follows the stock.` : '');
  }, lines[lines.length - 1]);
}

// Runs the steps of a routine, and shows the text they return or the error that ended them
async function prbWork(item, steps, note) {
  const run = { results: {} };
  run.stopped = new Promise((_, reject) => { run.reject = reject; });
  prbRun = run; prbLastError = '';
  prbShowResults({});
  prbRenderButtons();
  prbStatus('Probing: ' + item.name + '…', 'run');
  log('tx', note);
  try {
    // grblHAL refuses G-code after an error until it gets an empty line
    await prbSend(run, '');
    // In a rotated WCS, the position is only reliable if the firmware reports the rotation
    await prbSend(run, '$#', { quiet: true, offsets: true });
    const at = wcsTable[wcsActive];
    if (at && at.turn) await prbCheckTurn(run, at.turn);
    prbStatus(await steps(run), 'ok');
  } catch(e) {
    const text = prbErrorText(e, item.macro) + (e.after || '');
    prbStatus(text, 'err');
    log('err', 'Probing: ' + text);
    if (/^error:/.test(e.message)) cmdSend('');   // so that the next command is accepted
  }
  prbRun = null;
  prbRenderButtons();
}
