// ═══════════════════════════════════════════════
// TOOLPATH BUILDER — draws what gcStep() reads from the program
// ═══════════════════════════════════════════════
// wcsShift(from, to) gives where the zero of work offset `to` is in `from`, and how far `to` is
// turned against it: { x, y, z, turn }.
// Names are 'G54' to 'G59.3', or null for the one that is active when the program starts.
function parseGcodeToToolpath(lines, wcsShift) {
  const segments = [];
  const lineEnds = new Map();
  const lineMoves = new Map();   // for each line that moves, by index: 0 for a straight move, [radius, angle] for an arc
  // [min, max] of each axis the program moves, in mm, seen from the first WCS it moves in
  const limits = { X: null, Y: null, Z: null };
  const badArcs = [];    // lines with an arc grblHAL would reject
  const toolChanges = []; // lines with M6, counted from 0
  const wcsUsed = new Set(); // every WCS the program moves in, in order
  let cutCount=0, rapidCount=0;
  const st = gcStart(wcsShift);

  // Z → Three.js Y (up), Y → Three.js -Z (away from viewer)
  const toVec = p => { const q = gcFromFirst(st, p.X, p.Y, p.Z); return new THREE.Vector3(q.x, q.z, -q.y); };
  const move = (a, b, isRapid) => {
    const from = toVec(a), to = toVec(b);
    if (from.distanceTo(to) < 0.0001) return;
    segments.push({ from, to, isRapid });
    reachTurned(to);
    if (isRapid) rapidCount++; else cutCount++;
  };
  const reach = (axis, v) => {
    if (st.turn && axis !== 'Z') return;   // see reachTurned()
    widen(axis, v + { X: st.ox, Y: st.oy, Z: st.oz }[axis]);
  };
  // In a section that is turned against the first one, each axis moves both X and Y, so the
  // limits come from the points drawn
  const reachTurned = p => { if (st.turn) { widen('X', p.x); widen('Y', -p.z); } };
  const widen = (axis, v) => {
    const l = limits[axis];
    if (!l) limits[axis] = [v, v];
    else { if (v < l[0]) l[0] = v; if (v > l[1]) l[1] = v; }
  };

  // Arc from start to end, the way grblHAL works it out (gcode.c, mc_arc).
  // Returns false, without drawing, if grblHAL would reject the arc.
  const drawArc = (start, end, words, clockwise) => {
    const [a, b, lin, offA, offB] = st.plane === 18 ? ['Z', 'X', 'Y', 'K', 'I']
                                  : st.plane === 19 ? ['Y', 'Z', 'X', 'J', 'K']
                                  :                ['X', 'Y', 'Z', 'I', 'J'];
    const da = end[a] - start[a], db = end[b] - start[b];
    let i, j;
    if ('R' in words) {
      const d2 = da * da + db * db;
      let h = 4 * words.R * words.R - d2;
      if (!(a in words || b in words) || d2 === 0 || h < -0.0001) return false;
      h = Math.sqrt(Math.max(h, 0) / d2);
      if (clockwise !== (words.R < 0)) h = -h; // negative R asks for the arc over 180°
      i = (da - db * h) / 2;
      j = (db + da * h) / 2;
    } else {
      if (!(offA in words || offB in words)) return false;
      i = words[offA] || 0;
      j = words[offB] || 0;
      const r0 = Math.hypot(i, j), diff = Math.abs(Math.hypot(da - i, db - j) - r0);
      if (diff > 0.5 || (diff > 0.005 && diff > 0.001 * r0)) return false;
    }
    let turns = 1;
    if ('P' in words) {
      turns = words.P;
      if (!Number.isInteger(turns) || turns < 1) return false;
    }

    const radius = Math.hypot(i, j), ca = start[a] + i, cb = start[b] + j;
    const a0 = Math.atan2(-j, -i);
    const ta = da - i, tb = db - j;
    let sweep = Math.atan2(-i * tb + j * ta, -i * ta - j * tb); // counterclockwise, -π to π
    if (clockwise) sweep -= 2 * Math.PI * (sweep < -5e-7 ? turns - 1 : turns);
    else           sweep += 2 * Math.PI * (sweep >  5e-7 ? turns - 1 : turns);

    // Limits: the start, the end, and every quadrant point the arc passes
    for (const k of [a, b]) { reach(k, start[k]); reach(k, end[k]); }
    if (lin in words) reach(lin, end[lin]);
    const lo = Math.min(a0, a0 + sweep), hi = Math.max(a0, a0 + sweep), q = Math.PI / 2;
    for (let n = Math.ceil(lo / q), c = 0; n * q <= hi && c < 4; n++, c++) {
      const quad = ((n % 4) + 4) % 4;
      if (quad % 2 === 0) reach(a, ca + (quad ? -radius : radius));
      else                reach(b, cb + (quad === 3 ? -radius : radius));
    }

    // Draw with chords within 0.01 mm of the arc, and at most 6° each
    const step = Math.min(Math.PI / 30, 2 * Math.acos(Math.max(0, 1 - 0.01 / Math.max(radius, 0.01))));
    const count = Math.max(1, Math.ceil(Math.abs(sweep) / step));
    let from = toVec(start);
    reachTurned(from);
    for (let n = 1; n <= count; n++) {
      const t = a0 + sweep * n / count, p = {};
      p[a] = ca + radius * Math.cos(t);
      p[b] = cb + radius * Math.sin(t);
      p[lin] = start[lin] + (end[lin] - start[lin]) * n / count;
      const to = toVec(n === count ? end : p);
      segments.push({ from, to, isRapid: false });
      reachTurned(to);
      from = to;
    }
    cutCount++;
    lineMove([radius, sweep]);
    return true;
  };

  let raw, at = 0;
  const lineMove = m => { if (lineMoves.has(at)) lineMoves.get(at).push(m); else lineMoves.set(at, [m]); };
  const draw = {
    used: wcs => wcsUsed.add(wcs), reach,
    move: (a, b, isRapid) => { if (a.X !== b.X || a.Y !== b.Y || a.Z !== b.Z) lineMove(0); move(a, b, isRapid); },
    arc: (start, end, words, clockwise) => {
      if (drawArc(start, end, words, clockwise)) return true;
      badArcs.push(raw);
      return false;
    },
  };

  // The controller reports the N word of the running line (Ln:)
  const hasN = lines.some(l => /^\s*\/?\s*N\s*\d/i.test(l));
  for (let i = 0; i < lines.length; i++) {
    raw = lines[i]; at = i;
    const t = gcStep(st, raw, draw);
    if (t && t.ms.includes(6)) toolChanges.push(i);
    const lineNo = !hasN ? i + 1 : t && 'N' in t.words ? t.words.N : null;
    if (lineNo !== null) lineEnds.set(lineNo, segments.length);
  }
  return { segments, cutCount, rapidCount, lineEnds, lineMoves, hasN, limits, badArcs, toolChanges, wcsUsed: [...wcsUsed] };
}

let executedFrom = 0;          // segments before the line the job started from

function executedSetStart(index) {
  executedFrom = 0;
  if (executedLine) executedLine.geometry.setDrawRange(0, 0);
  // Without N words the map has every line, and with them those that have one
  for (let i = index - 1; i >= 0; i--) {
    const m = toolpathHasN ? gcStrip(gcodeLines[i]).match(/^\/?\s*N\s*(\d+)/) : [0, i + 1];
    if (m) { executedFrom = toolpathLineEnds.get(+m[1]) || 0; return; }
  }
}

function buildToolpathMesh(segments) {
  // Remove old
  if (rapidLines) { pathGroup.remove(rapidLines); rapidLines.geometry.dispose(); }
  if (cutLines) { pathGroup.remove(cutLines); cutLines.geometry.dispose(); }
  if (executedLine) { pathGroup.remove(executedLine); executedLine.geometry.dispose(); }

  const rapidPts = [], cutPts = [];
  segments.forEach(s => {
    if (s.isRapid) { rapidPts.push(s.from, s.to); }
    else { cutPts.push(s.from, s.to); }
  });

  if (rapidPts.length > 0) {
    const g = new THREE.BufferGeometry().setFromPoints(rapidPts);
    rapidLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xff4444, transparent: true, opacity: 0.5 }));
    pathGroup.add(rapidLines);
  }
  if (cutPts.length > 0) {
    const g = new THREE.BufferGeometry().setFromPoints(cutPts);
    cutLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x00d4ff, transparent: true, opacity: 0.85 }));
    pathGroup.add(cutLines);
  }
  executedPoints = [];
  executedLine = null;
}

// Highlight everything up to the end of the G-code line the controller is running
function updateExecutedPath(lineNumber) {
  const segIdx = toolpathLineEnds.get(lineNumber);
  if (segIdx === undefined || toolpathSegments.length === 0) return;
  if (!executedLine) {
    // One line for the whole program, of which only the executed part is drawn
    const pts = [];
    toolpathSegments.forEach(s => pts.push(s.from, s.to));
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    executedLine = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x00ff88, linewidth: 2, transparent: true }));
    executedLine.renderOrder = 1; // on top of the cut and rapid lines, which are transparent
    pathGroup.add(executedLine);
  }
  executedLine.geometry.setDrawRange(executedFrom * 2, Math.max(0, segIdx - executedFrom) * 2);
}
