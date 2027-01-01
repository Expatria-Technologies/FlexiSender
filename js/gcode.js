// ═══════════════════════════════════════════════
// G-CODE TOKENIZER AND MACHINE STATE
// ═══════════════════════════════════════════════
// Reads a program line by line and keeps the state grblHAL will be in. The preview, the
// tool change check and start from line all use it. The job is still sent as written, so
// grblHAL does the real parsing.

const GC_RE = /([A-Z])\s*([+-]?(?:\d+\.?\d*|\.\d+))/g;

// Codes whose effect on the state gcStep() keeps. Start from line refuses other G codes
const GC_KNOWN_G = new Set([0, 1, 2, 3, 4, 10, 17, 18, 19, 20, 21, 28, 28.1, 30, 30.1, 40, 43, 49, 50, 53, 54, 55, 56, 57, 58, 59,
  59.1, 59.2, 59.3, 61, 64, 80, 81, 82, 83, 84, 85, 86, 89, 90, 91, 91.1, 92, 93, 94, 95, 97, 98, 99]);
const GC_KNOWN_M = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 30, 48, 49, 60, 61]);

// Turns a point counterclockwise about 0,0
function gcRotate(x, y, degrees) {
  if (!degrees) return { x, y };
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return { x: x * c - y * s, y: x * s + y * c };
}

function gcStrip(raw) { return raw.replace(/;.*/, '').replace(/\(.*?\)/g, '').trim().toUpperCase(); }

// Splits a line into { text, words, gs, ms }, or null if there is nothing on it. A line may
// carry several G and M words, such as "G90 G99 G81". Of other letters the last one counts.
function gcParse(raw) {
  const text = gcStrip(raw);
  if (!text) return null;
  const words = {}, gs = [], ms = [];
  let m;
  GC_RE.lastIndex = 0;
  while ((m = GC_RE.exec(text)) !== null) {
    const v = parseFloat(m[2]);
    if (m[1] === 'G') gs.push(v);
    else if (m[1] === 'M') ms.push(v);
    else words[m[1]] = v;
  }
  return { text, words, gs, ms };
}

// State at the start of a program. wcsShift: see parseGcodeToToolpath()
function gcStart(wcsShift) {
  return {
    wcsShift,
    line: 0,               // lines read so far
    x: 0, y: 0, z: 0,      // position in the current WCS, in mm
    ox: 0, oy: 0, oz: 0,   // zero of the current WCS, seen from that of the first one the program moves in
    A: 0, B: 0, C: 0,      // rotary axes, as written
    turn: 0,               // rotation of the current WCS against that first one, in degrees
    known: {},             // per axis: true, or false when the program doesn't tell where it is. Unset until it moves
    lost: null,            // { line, text } that made a position unknown
    moved: false,
    wcs: null,             // null until the program selects one
    motion: 0,             // 0 = G0 rapid, 1 = G1, 2/3 arcs, 80-89 canned cycles
    plane: 17,             // G17 / G18 / G19 arc plane
    inches: false,         // G20 / G21; everything but the rotary axes and Q is converted to mm
    absolute: true,        // G90 / G91
    toR: false,            // G99 = retract to R plane, G98 (default) = retract to initial Z
    cycleZ: null, cycleR: null,          // hole bottom and R plane of the current canned cycle, in absolute work Z
    cycleP: null, cycleQ: null,          // dwell, and peck depth as written
    feedMode: 94, feed: null,            // mm/min, or per revolution with G95. Null while undefined
    speed: null, spindle: 5,             // S word, and M3 / M4 / M5
    mist: false, flood: false,
    tool: null, nextTool: null,          // after M6 or M61, and the latest T word
    offset: '',            // G43 or G49 since the last tool change
    ended: false,          // M2 or M30
    refuse: null,          // { line, text }: from here on the state can't be told from the file
    notes: [],             // { line, code } of commands that are not part of the state
  };
}

function gcCopy(st) { return { ...st, known: { ...st.known } }; }

// A point in the current WCS, seen from the first WCS the program moves in
function gcFromFirst(st, x, y, z) {
  const p = gcRotate(x, y, st.turn);
  return { x: p.x + st.ox, y: p.y + st.oy, z: z + st.oz };
}

function gcIsCycle(motion) { return motion >= 81 && motion <= 89; }

// True if the axis words of a line belong to a G code that is no motion
function gcOwnsAxes(gs) { return gs.some(g => g === 10 || g === 28 || g === 30 || Math.floor(g) === 92); }

function gcSelectWcs(st, name) {
  if (st.moved && name !== st.wcs) {
    const d = st.wcsShift(st.wcs, name);
    ({ x: st.ox, y: st.oy, z: st.oz } = gcFromFirst(st, d.x, d.y, d.z));
    st.turn += d.turn;
    // The machine stays where it is, so its work position changes
    ({ x: st.x, y: st.y } = gcRotate(st.x - d.x, st.y - d.y, -d.turn)); st.z -= d.z;
    if (st.cycleZ !== null) st.cycleZ -= d.z;
    if (st.cycleR !== null) st.cycleR -= d.z;
    gcLose(st, Object.keys(st.known), 'changes the work offset');
  }
  st.wcs = name;
}

function gcLose(st, axes, text) {
  if (!axes.length) return;
  axes.forEach(a => { st.known[a] = false; });
  st.lost = { line: st.line, text };
}

function gcRefuse(st, text) { if (!st.refuse) st.refuse = { line: st.line, text }; }

// Carries out one line on the state and returns its tokens. draw is optional, and is told
// about every move: used(wcs), reach(axis, v), move(from, to, rapid) and
// arc(from, end, words, clockwise), which returns false if grblHAL would reject the arc.
// hole(x, y, r, bottom) is optional and comes before the moves of each drilled hole.
function gcStep(st, raw, draw) {
  st.line++;
  const t = gcParse(raw);
  if (!t) return null;
  const { text, words, gs, ms } = t;
  gcCheck(st, text, gs, ms);

  const oldMotion = st.motion;
  for (const g of gs) {
    if (g === 0 || g === 1 || g === 2 || g === 3 || g === 80) st.motion = g;
    else if (gcIsCycle(g) && Number.isInteger(g)) st.motion = g;
    else if (g === 17 || g === 18 || g === 19) st.plane = g;
    else if (g === 20) st.inches = true;
    else if (g === 21) st.inches = false;
    else if (g === 90) st.absolute = true;
    else if (g === 91) st.absolute = false;
    else if (g === 93 || g === 94 || g === 95) { if (st.feedMode !== g) st.feed = null; st.feedMode = g; }
    else if (g === 98) st.toR = false;
    else if (g === 99) st.toR = true;
    else if (WCS_NAMES.includes('G' + g)) gcSelectWcs(st, 'G' + g);
  }

  if (st.inches) for (const k of ['X', 'Y', 'Z', 'I', 'J', 'K', 'R']) if (k in words) words[k] *= 25.4;
  if ('F' in words && st.feedMode !== 93) st.feed = st.inches ? words.F * 25.4 : words.F;
  if ('S' in words) st.speed = words.S;

  // In the order grblHAL takes them: tool number, tool change, spindle, coolant, length offset
  if ('T' in words) st.nextTool = words.T;
  for (const m of ms) {
    if (m === 6) { st.tool = st.nextTool; st.offset = ''; }
    else if (m === 61) { st.tool = st.nextTool = words.Q ?? null; st.offset = ''; }
    else if (m === 3 || m === 4 || m === 5) st.spindle = m;
    else if (m === 7) st.mist = true;
    else if (m === 8) st.flood = true;
    else if (m === 9) st.mist = st.flood = false;
    else if (m === 2 || m === 30) st.ended = true;
  }
  if (gs.includes(43)) st.offset = 'G43' + ('H' in words ? ' H' + words.H : '');
  else if (gs.includes(49)) st.offset = 'G49';

  gcMove(st, t, oldMotion, draw);
  return t;
}

// Notes what start from line can't restore
function gcCheck(st, text, gs, ms) {
  if (/[#[]/.test(text) || /^\/?\s*(N\s*\d+\s*)?O/.test(text)) gcRefuse(st, 'uses expressions, parameters or flow control');
  else if (text.startsWith('$')) gcRefuse(st, 'is a $ command');
  for (const g of gs) {
    if (g === 10 || Math.floor(g) === 92) gcRefuse(st, `moves the work zero (G${g})`);
    else if (!GC_KNOWN_G.has(g)) gcRefuse(st, `uses G${g}`);
  }
  for (const m of ms) {
    if (m >= 70 && m <= 73 || m === 98 || m === 99) gcRefuse(st, `uses M${m}`);
    else if (!GC_KNOWN_M.has(m) && !st.notes.some(n => n.code === 'M' + m)) st.notes = [...st.notes, { line: st.line, code: 'M' + m }];
  }
}

function gcMove(st, { words, gs }, oldMotion, draw) {
  const hasXYZ = 'X' in words || 'Y' in words || 'Z' in words;
  const ownsAxes = gcOwnsAxes(gs), machineCoords = gs.includes(53);
  // An absolute position is known again, an incremental one only if it was before
  const track = axis => { if (st.absolute) st.known[axis] = true; else if (!st.known[axis]) gcLose(st, [axis], 'moves by a distance from a position that is not known'); };

  const named = ['X', 'Y', 'Z', 'A', 'B', 'C'].filter(a => a in words);
  if (gs.includes(28) || gs.includes(30)) gcLose(st, named.length ? named : Object.keys(st.known), 'goes to a stored position');
  else if (machineCoords) gcLose(st, named, 'moves in machine coordinates');
  else if (!ownsAxes) for (const a of ['A', 'B', 'C']) if (a in words) {
    st[a] = st.absolute ? words[a] : st[a] + words[a];
    track(a);
  }

  // ── Canned drilling cycles (G81–G89) ──
  if (gcIsCycle(st.motion)) {
    if (st.motion !== oldMotion) { st.cycleR = st.cycleZ = st.cycleP = st.cycleQ = null; st.cycleX = st.cycleY = 0; }
    // As in grblHAL, incremental distances count from the current Z, and the depth from the R plane
    if ('R' in words) st.cycleR = st.absolute ? words.R : st.z + words.R;
    const rZ = st.cycleR ?? st.z;
    if ('Z' in words) st.cycleZ = st.absolute ? words.Z : rZ + words.Z;
    const bottomZ = st.cycleZ ?? rZ;
    if ('P' in words) st.cycleP = words.P;
    if ('Q' in words) st.cycleQ = words.Q;
    if (!hasXYZ) return;
    if (st.plane !== 17) gcRefuse(st, 'drills in another plane than G17');
    st.moved = true;
    if (draw) draw.used(st.wcs);

    // G98 goes back to where Z was before this hole, which is the R plane after a hole with G99
    const clearZ = st.toR ? rZ : Math.max(st.z, rZ);
    const { absolute } = st;
    const feedRetract = (st.motion === 85 || st.motion === 89); // boring cycles retract at feed
    const repeats = (!absolute && 'L' in words) ? Math.max(1, Math.round(words.L)) : 1;
    if ('X' in words) { track('X'); st.cycleX = absolute ? words.X - st.x : words.X; }
    if ('Y' in words) { track('Y'); st.cycleY = absolute ? words.Y - st.y : words.Y; }
    if (st.toR && absolute) st.known.Z = true;

    for (let i = 0; i < repeats; i++) {
      // Repeats step in X and Y by the last distances of this cycle, also those from earlier lines
      const stepX = 'X' in words || i && st.cycleX, stepY = 'Y' in words || i && st.cycleY;
      const hx = !stepX ? st.x : absolute ? words.X : st.x + st.cycleX;
      const hy = !stepY ? st.y : absolute ? words.Y : st.y + st.cycleY;
      if (draw) {
        if (stepX) draw.reach('X', hx);
        if (stepY) draw.reach('Y', hy);
        draw.reach('Z', rZ); draw.reach('Z', bottomZ);
      }
      if (draw && draw.hole) draw.hole(hx, hy, rZ, bottomZ);
      if (st.z < rZ) gcGo(st, st.x, st.y, rZ, true, draw);   // climb to R plane before moving sideways
      gcGo(st, hx, hy, st.z, true, draw);              // rapid to hole position
      gcGo(st, hx, hy, rZ, true, draw);                // rapid down to R plane
      gcGo(st, hx, hy, bottomZ, false, draw);          // feed to hole bottom (pecks drawn as one plunge)
      gcGo(st, hx, hy, clearZ, !feedRetract, draw);    // retract to R plane (G99) or initial Z (G98)
    }
    return;
  }

  const isArc = st.motion === 2 || st.motion === 3;
  // An arc needs no axis words if the line has the G2 or G3: G2 I5 is a full circle
  if (!hasXYZ && !(isArc && gs.includes(st.motion))) return;
  // G53 moves are in machine coordinates; we can't place them in work space, so skip them
  if (machineCoords) return;
  st.moved = true;
  if (draw) draw.used(st.wcs);

  let nx = st.x, ny = st.y, nz = st.z;
  if ('X' in words) nx = st.absolute ? words.X : st.x + words.X;
  if ('Y' in words) ny = st.absolute ? words.Y : st.y + words.Y;
  if ('Z' in words) nz = st.absolute ? words.Z : st.z + words.Z;
  if (!ownsAxes) for (const a of ['X', 'Y', 'Z']) if (a in words) track(a);
  if (draw) {
    // Axis words on some lines belong to the G code itself, not to the active arc
    if (isArc && !ownsAxes && draw.arc({ X: st.x, Y: st.y, Z: st.z }, { X: nx, Y: ny, Z: nz }, words, st.motion === 2)) {
      st.x = nx; st.y = ny; st.z = nz;
      return;
    }
    if ('X' in words) draw.reach('X', nx);
    if ('Y' in words) draw.reach('Y', ny);
    if ('Z' in words) draw.reach('Z', nz);
  }
  gcGo(st, nx, ny, nz, st.motion === 0, draw);
}

// Arc from start to end, both { X, Y, Z }, the way grblHAL works it out (gcode.c, mc_arc).
// Returns the axes of its plane (a, b) and the one across it (lin), its centre, radius, start angle
// and sweep (counterclockwise, in radians), or null if grblHAL would reject the arc.
function gcArc(st, start, end, words, clockwise) {
  const [a, b, lin, offA, offB] = st.plane === 18 ? ['Z', 'X', 'Y', 'K', 'I']
                                : st.plane === 19 ? ['Y', 'Z', 'X', 'J', 'K']
                                :                ['X', 'Y', 'Z', 'I', 'J'];
  const da = end[a] - start[a], db = end[b] - start[b];
  let i, j;
  if ('R' in words) {
    const d2 = da * da + db * db;
    let h = 4 * words.R * words.R - d2;
    if (!(a in words || b in words) || d2 === 0 || h < -0.0001) return null;
    h = Math.sqrt(Math.max(h, 0) / d2);
    if (clockwise !== (words.R < 0)) h = -h; // negative R asks for the arc over 180°
    i = (da - db * h) / 2;
    j = (db + da * h) / 2;
  } else {
    if (!(offA in words || offB in words)) return null;
    i = words[offA] || 0;
    j = words[offB] || 0;
    const r0 = Math.hypot(i, j), diff = Math.abs(Math.hypot(da - i, db - j) - r0);
    if (diff > 0.5 || (diff > 0.005 && diff > 0.001 * r0)) return null;
  }
  let turns = 1;
  if ('P' in words) {
    turns = words.P;
    if (!Number.isInteger(turns) || turns < 1) return null;
  }

  const ta = da - i, tb = db - j;
  let sweep = Math.atan2(-i * tb + j * ta, -i * ta - j * tb); // counterclockwise, -π to π
  if (clockwise) sweep -= 2 * Math.PI * (sweep < -5e-7 ? turns - 1 : turns);
  else           sweep += 2 * Math.PI * (sweep >  5e-7 ? turns - 1 : turns);
  return { a, b, lin, ca: start[a] + i, cb: start[b] + j, radius: Math.hypot(i, j), a0: Math.atan2(-j, -i), sweep };
}

function gcGo(st, nx, ny, nz, rapid, draw) {
  if (draw) draw.move({ X: st.x, Y: st.y, Z: st.z }, { X: nx, Y: ny, Z: nz }, rapid);
  st.x = nx; st.y = ny; st.z = nz;
}
