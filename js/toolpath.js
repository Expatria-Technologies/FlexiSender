// ═══════════════════════════════════════════════
// G-CODE PARSER & TOOLPATH BUILDER
// ═══════════════════════════════════════════════
// wcsShift(from, to) gives how far the zero of work offset `to` is from that of `from`.
// Names are 'G54' to 'G59.3', or null for the one that is active when the program starts.
function parseGcodeToToolpath(lines, wcsShift) {
  const segments = [];
  const lineEnds = new Map();
  const limits = { X: null, Y: null, Z: null }; // [min, max] of each axis the program moves, in mm
  const badArcs = [];    // lines with an arc grblHAL would reject
  // Position in the current WCS (G-code axes); converted to Three.js space when segments are emitted.
  let x=0,y=0,z=0;
  let wcs = null;        // current WCS, null until the program selects one
  let ox=0,oy=0,oz=0;    // its zero, seen from the zero of the first WCS the program moves in
  const wcsUsed = new Set(); // every WCS the program moves in, in order
  let motion = 0;        // 0=G0 rapid, 1=G1, 2/3 arcs, 80-89 canned cycles
  let plane = 17;        // G17 / G18 / G19 arc plane
  let inches = false;    // G20 / G21; everything is converted to mm
  let absolute = true;   // G90 / G91
  let retractToR = false;// G99 = retract to R plane, G98 (default) = retract to initial Z
  let cycleInitZ = null; // Z level when the current canned cycle started
  let cycleZ = null, cycleR = null; // modal Z depth and R plane for canned cycles
  let cutCount=0, rapidCount=0;

  // Z → Three.js Y (up), Y → Three.js -Z (away from viewer)
  const toVec = (px, py, pz) => new THREE.Vector3(px + ox, pz + oz, -(py + oy));
  // The machine stays where it is when the WCS changes, so its work position changes
  const selectWcs = name => {
    if (wcsUsed.size && name !== wcs) {
      const d = wcsShift(wcs, name);
      ox += d.x; oy += d.y; oz += d.z;
      x -= d.x; y -= d.y; z -= d.z;
      if (cycleInitZ !== null) cycleInitZ -= d.z;
    }
    wcs = name;
  };
  const move = (nx, ny, nz, isRapid) => {
    const from = toVec(x, y, z), to = toVec(nx, ny, nz);
    x=nx; y=ny; z=nz;
    if (from.distanceTo(to) < 0.0001) return;
    segments.push({ from, to, isRapid });
    if (isRapid) rapidCount++; else cutCount++;
  };
  const reach = (axis, v) => {
    const l = limits[axis];
    if (!l) limits[axis] = [v, v];
    else { if (v < l[0]) l[0] = v; if (v > l[1]) l[1] = v; }
  };

  // Arc from the current position to end, the way grblHAL works it out (gcode.c, mc_arc).
  // Returns false, without moving, if grblHAL would reject the arc.
  const arc = (end, words, clockwise) => {
    const [a, b, lin, offA, offB] = plane === 18 ? ['Z', 'X', 'Y', 'K', 'I']
                                  : plane === 19 ? ['Y', 'Z', 'X', 'J', 'K']
                                  :                ['X', 'Y', 'Z', 'I', 'J'];
    const start = { X: x, Y: y, Z: z };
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
    let from = toVec(x, y, z);
    for (let n = 1; n <= count; n++) {
      const t = a0 + sweep * n / count, p = {};
      p[a] = ca + radius * Math.cos(t);
      p[b] = cb + radius * Math.sin(t);
      p[lin] = start[lin] + (end[lin] - start[lin]) * n / count;
      const to = n === count ? toVec(end.X, end.Y, end.Z) : toVec(p.X, p.Y, p.Z);
      segments.push({ from, to, isRapid: false });
      from = to;
    }
    x = end.X; y = end.Y; z = end.Z;
    cutCount++;
    return true;
  };

  // The controller reports the N word of the running line (Ln:)
  const hasN = lines.some(l => /^\s*\/?\s*N\s*\d/i.test(l));
  let lineNo = null, index = 0;
  const endLine = () => { if (lineNo !== null) lineEnds.set(lineNo, segments.length); };

  for (const raw of lines) {
    endLine();
    index++;
    lineNo = hasN ? null : index;
    let line = raw.replace(/;.*/,'').replace(/\(.*?\)/g,'').trim().toUpperCase();
    if (!line) continue;

    // Parse word-value pairs (a line may carry several G words, e.g. "G90 G99 G81")
    const words = {};
    const gCodes = [];
    const re = /([A-Z])\s*([+-]?(?:\d+\.?\d*|\.\d+))/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const v = parseFloat(m[2]);
      if (m[1] === 'G') gCodes.push(v); else words[m[1]] = v;
    }
    if (hasN && 'N' in words) lineNo = words.N;

    let machineCoords = false;
    for (const g of gCodes) {
      if (g === 0 || g === 1 || g === 2 || g === 3) { motion = g; cycleInitZ = null; }
      else if (g === 80) { motion = 80; cycleInitZ = null; }
      else if (g >= 81 && g <= 89 && Number.isInteger(g)) {
        if (motion !== g || cycleInitZ === null) cycleInitZ = z;
        motion = g;
      }
      else if (g === 17 || g === 18 || g === 19) plane = g;
      else if (g === 20) inches = true;
      else if (g === 21) inches = false;
      else if (g === 90) absolute = true;
      else if (g === 91) absolute = false;
      else if (g === 98) retractToR = false;
      else if (g === 99) retractToR = true;
      else if (g === 53) machineCoords = true;
      else if (WCS_NAMES.includes('G' + g)) selectWcs('G' + g);
    }

    if (inches) for (const k of ['X', 'Y', 'Z', 'I', 'J', 'K', 'R']) if (k in words) words[k] *= 25.4;

    const hasXYZ = 'X' in words || 'Y' in words || 'Z' in words;

    // ── Canned drilling cycles (G81–G89) ──
    if (motion >= 81 && motion <= 89) {
      if ('R' in words) cycleR = words['R'];
      if ('Z' in words) cycleZ = words['Z'];
      if (!hasXYZ) continue;
      if (cycleInitZ === null) cycleInitZ = z;
      wcsUsed.add(wcs);

      // Resolve R plane and hole bottom in absolute work Z
      let rZ, bottomZ;
      if (absolute) {
        rZ = cycleR != null ? cycleR : z;
        bottomZ = cycleZ != null ? cycleZ : rZ;
      } else {
        rZ = cycleInitZ + (cycleR != null ? cycleR : 0);
        bottomZ = rZ + (cycleZ != null ? cycleZ : 0);
      }
      const clearZ = retractToR ? rZ : Math.max(cycleInitZ, rZ);
      const feedRetract = (motion === 85 || motion === 89); // boring cycles retract at feed
      const repeats = (!absolute && 'L' in words) ? Math.max(1, Math.round(words['L'])) : 1;

      for (let i = 0; i < repeats; i++) {
        const hx = 'X' in words ? (absolute ? words['X'] : x + words['X']) : x;
        const hy = 'Y' in words ? (absolute ? words['Y'] : y + words['Y']) : y;
        if ('X' in words) reach('X', hx);
        if ('Y' in words) reach('Y', hy);
        reach('Z', rZ); reach('Z', bottomZ);
        if (z < rZ) move(x, y, rZ, true);   // climb to R plane before moving sideways
        move(hx, hy, z, true);              // rapid to hole position
        move(hx, hy, rZ, true);             // rapid down to R plane
        move(hx, hy, bottomZ, false);       // feed to hole bottom (pecks drawn as one plunge)
        move(hx, hy, clearZ, !feedRetract); // retract to R plane (G99) or initial Z (G98)
      }
      continue;
    }

    const isArc = motion === 2 || motion === 3;
    // An arc needs no axis words if the line has the G2 or G3: G2 I5 is a full circle
    if (!hasXYZ && !(isArc && gCodes.includes(motion))) continue;
    // G53 moves are in machine coordinates; we can't place them in work space, so skip them
    if (machineCoords) continue;
    wcsUsed.add(wcs);

    let nx = x, ny = y, nz = z;
    if ('X' in words) nx = absolute ? words['X'] : x + words['X'];
    if ('Y' in words) ny = absolute ? words['Y'] : y + words['Y'];
    if ('Z' in words) nz = absolute ? words['Z'] : z + words['Z'];
    // Axis words on these lines belong to the G code itself, not to the active arc
    const ownsAxes = gCodes.some(g => g === 10 || g === 28 || g === 30 || Math.floor(g) === 92);
    if (isArc && !ownsAxes) {
      if (arc({ X: nx, Y: ny, Z: nz }, words, motion === 2)) continue;
      badArcs.push(raw);
    }
    if ('X' in words) reach('X', nx);
    if ('Y' in words) reach('Y', ny);
    if ('Z' in words) reach('Z', nz);
    move(nx, ny, nz, motion === 0);
  }
  endLine();
  return { segments, cutCount, rapidCount, lineEnds, limits, badArcs, wcsUsed: [...wcsUsed] };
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
  executedLine.geometry.setDrawRange(0, segIdx * 2);
}
