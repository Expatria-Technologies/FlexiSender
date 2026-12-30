// ═══════════════════════════════════════════════
// JOB PLACEMENT — puts the toolpath where the job will run in the machine's travel
// ═══════════════════════════════════════════════
const WCS_NAMES = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59', 'G59.1', 'G59.2', 'G59.3'];
let wcsActive = null;            // from the WCS: field, null until the controller has sent it
let wcsTable = {};               // stored offset and rotation of each WCS, from $#
let wcsStale = true;             // wcsTable may be out of date
let wcsLastState = '';
let placeStart = null;           // the WCS a program without its own G54 to G59.3 starts in
let placeZero = { x: 0, y: 0, z: 0, turn: 0 };  // machine position of the program's work zero, and its rotation
let placeWcs = [];               // every WCS the program moves in, see parseGcodeToToolpath()
let placeShifts = '';            // the distances between them that the toolpath was drawn with

function wcsAsking() { return sentQueue.some(s => s.offsets); }

// Rotation of a WCS in degrees, about its own zero. Firmware that doesn't report WCR: for a
// rotated WCS turns it about machine zero instead. That isn't supported, so it counts as 0.
function wcsTurn(name) {
  const t = wcsTable[name], a = wcsTable[wcsActive];
  return t && !(a && a.turn && !wcoR) ? t.turn : 0;
}

// Machine position of a WCS's zero, null when it is not known. WCO: holds the active WCS
// plus G92 and the tool length offset, and those two apply to every WCS.
function wcsZero(name) {
  if (name === wcsActive) return { x: wcoX, y: wcoY, z: wcoZ, turn: wcoR };
  const t = wcsTable[name], a = wcsTable[wcsActive];
  if (wcsStale || wcsAsking() || !t || !a) return null;
  return { x: t.x + wcoX - a.x, y: t.y + wcoY - a.y, z: t.z + wcoZ - a.z, turn: wcsTurn(name) };
}

// See parseGcodeToToolpath()
function wcsShift(from, to) {
  from = from || placeStart; to = to || placeStart;
  const a = wcsTable[from], b = wcsTable[to];
  if (!a || !b) return { x: 0, y: 0, z: 0, turn: 0 };
  return { ...gcRotate(b.x - a.x, b.y - a.y, -wcsTurn(from)), z: b.z - a.z, turn: wcsTurn(to) - wcsTurn(from) };
}

function placeShiftKey() {
  return placeWcs.slice(1).map(n => { const d = wcsShift(placeWcs[0], n); return [d.x, d.y, d.z, d.turn].map(v => v.toFixed(3)); }).join(' ');
}

function parseProgram() {
  const result = parseGcodeToToolpath(gcodeLines, wcsShift);
  toolpathSegments = result.segments;
  toolpathLineEnds = result.lineEnds;
  toolpathLineMoves = result.lineMoves;
  toolpathHasN = result.hasN;
  toolpathToolChanges = result.toolChanges;
  placeWcs = result.wcsUsed;
  placeShifts = placeShiftKey();
  buildToolpathMesh(toolpathSegments);
  return result;
}

function placeJob() {
  const zero = wcsZero(placeWcs[0] || placeStart);
  if (zero) placeZero = zero;    // otherwise it stays where it was until the offsets are read
  const { x, y, z } = placeZero, at = pathGroup.position, turn = placeZero.turn * Math.PI / 180;
  if (at.x !== x || at.z !== -y) {
    if (viewFitted) { target.x += x - at.x; target.z += -y - at.z; updateCamera(); }
    at.set(x, 0, -y);
  }
  if (pathGroup.rotation.y !== turn) {
    pathGroup.rotation.y = turn;
    if (viewFitted) fitView();
  }
  toolGroup.position.set(mposX, mposZ - z, -mposY);
  wmUpdate();
  renderLimitsNote();
}

function placeOnStatus() {
  const state = macState().split(':')[0];
  const resting = !running && ['IDLE', 'JOG', 'ALARM'].includes(state);
  if (resting) placeStart = wcsActive;   // a running program may select another one
  if (state === 'IDLE' && !['IDLE', 'JOG'].includes(wcsLastState)) wcsStale = true;  // a program can change offsets
  wcsLastState = state;

  const names = placeWcs.map(n => n || placeStart);
  if (wcsStale && !!prbNewOpt && macReady() && names.some(n => n !== wcsActive)) {
    wcsStale = false;
    cmdSend('$#', placeOnStatus, { quiet: true, offsets: true });
  }
  if (resting && !wcsStale && !wcsAsking() && placeWcs.length > 1 && placeShiftKey() !== placeShifts) {
    const executed = !!executedLine;
    setProgLimits(parseProgram().limits);
    if (executed) updateExecutedPath(segmentIndex);
    placeJob();
    if (viewFitted) fitView();
  } else placeJob();
}

// Takes the [G54:x,y,z] lines of $#, or [G54:x,y,z:degrees] from firmware with rotation. Returns true if the console should not show the line
function placeOnLine(raw) {
  const m = raw.match(/^\[(G5\d(?:\.\d)?):([^:\]]+):?([-\d.]*)/);
  if (m && WCS_NAMES.includes(m[1])) {
    const [x, y, z] = m[2].split(',').map(v => parseFloat(v) * reportUnit);
    wcsTable[m[1]] = { x, y, z, turn: parseFloat(m[3]) || 0 };
  }
  return !!(sentQueue[0] && sentQueue[0].offsets) && raw.startsWith('[') && !raw.startsWith('[MSG:');
}
