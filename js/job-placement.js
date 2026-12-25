// ═══════════════════════════════════════════════
// JOB PLACEMENT — puts the toolpath where the job will run in the machine's travel
// ═══════════════════════════════════════════════
const WCS_NAMES = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59', 'G59.1', 'G59.2', 'G59.3'];
let wcsActive = null;            // from the WCS: field, null until the controller has sent it
let wcsTable = {};               // stored offset of each WCS, from $#
let wcsStale = true;             // wcsTable may be out of date
let wcsLastState = '';
let placeStart = null;           // the WCS a program without its own G54 to G59.3 starts in
let placeZero = { x: 0, y: 0, z: 0 };  // machine position of the program's work zero
let placeWcs = [];               // every WCS the program moves in, see parseGcodeToToolpath()
let placeShifts = '';            // the distances between them that the toolpath was drawn with

function wcsAsking() { return sentQueue.some(s => s.offsets); }

// Machine position of a WCS's zero, null when it is not known. WCO: holds the active WCS
// plus G92 and the tool length offset, and those two apply to every WCS.
function wcsZero(name) {
  if (name === wcsActive) return { x: wcoX, y: wcoY, z: wcoZ };
  const t = wcsTable[name], a = wcsTable[wcsActive];
  if (wcsStale || wcsAsking() || !t || !a) return null;
  return { x: t.x + wcoX - a.x, y: t.y + wcoY - a.y, z: t.z + wcoZ - a.z };
}

function wcsShift(from, to) {
  const a = wcsTable[from || placeStart], b = wcsTable[to || placeStart];
  return a && b ? { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z } : { x: 0, y: 0, z: 0 };
}

function placeShiftKey() {
  return placeWcs.slice(1).map(n => { const d = wcsShift(placeWcs[0], n); return [d.x, d.y, d.z].map(v => v.toFixed(3)); }).join(' ');
}

function parseProgram() {
  const result = parseGcodeToToolpath(gcodeLines, wcsShift);
  toolpathSegments = result.segments;
  toolpathLineEnds = result.lineEnds;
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
  const { x, y, z } = placeZero, at = pathGroup.position;
  if (at.x !== x || at.z !== -y) {
    if (viewFitted) { target.x += x - at.x; target.z += -y - at.z; updateCamera(); }
    at.set(x, 0, -y);
  }
  toolGroup.position.set(mposX, mposZ - z, -mposY);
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

// Takes the [G54:x,y,z] lines of $#. Returns true if the console should not show the line
function placeOnLine(raw) {
  const m = raw.match(/^\[(G5\d(?:\.\d)?):([^:\]]+)/);
  if (m && WCS_NAMES.includes(m[1])) {
    const [x, y, z] = m[2].split(',').map(parseFloat);
    wcsTable[m[1]] = { x, y, z };
  }
  return !!(sentQueue[0] && sentQueue[0].offsets) && raw.startsWith('[') && !raw.startsWith('[MSG:');
}
