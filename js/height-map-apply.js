// ═══════════════════════════════════════════════
// HEIGHT MAP IN THE PROGRAM — adds the heights of a map to the Z values of a program
// ═══════════════════════════════════════════════
// gcStep() reads the program, and every line that moves is written again with its Z moved by the
// height of the map at its end. Cuts are split where they cross the grid, because between two grid
// lines the map is (almost) straight. All other lines stay as they are.

const HM_FLAT = 0.001;       // mm, a move isn't split when a straight line stays this close to the surface
const HM_BEND = 0.005;       // mm, a part of a split move is halved when its middle is further off than this

// Height at a position, between the four points around it. Outside of the map, that of its nearest edge
function hmHeight(map, x, y) {
  const at = (v, min, max, n) => {
    const p = Math.max(0, Math.min(1, (v - min) / (max - min))) * (n - 1), i = Math.min(Math.floor(p), n - 2);
    return [i, p - i];
  };
  const [i, u] = at(x, map.xMin, map.xMax, map.nx), [j, v] = at(y, map.yMin, map.yMax, map.ny);
  const z = (a, b) => map.z[a * map.ny + b];
  return (z(i, j) * (1 - v) + z(i, j + 1) * v) * (1 - u) + (z(i + 1, j) * (1 - v) + z(i + 1, j + 1) * v) * u;
}

// Shares of a straight move at which it crosses the lines of the grid
function hmCrossings(map, from, to) {
  const shares = [], length = Math.hypot(to.X - from.X, to.Y - from.Y);
  const along = (a, b, min, max, n) => {
    if (Math.abs(b - a) < 1e-6) return;
    for (let i = 0; i < n; i++) shares.push((min + (max - min) * i / (n - 1) - a) / (b - a));
  };
  along(from.X, to.X, map.xMin, map.xMax, map.nx);
  along(from.Y, to.Y, map.yMin, map.yMax, map.ny);
  const far = 0.02 / length;   // no moves shorter than this
  let last = 0;
  return shares.sort((a, b) => a - b).filter(t => t > last + far && t < 1 - far && (last = t));
}

// lines: the program. wcs: the WCS the map was probed in, or null. active: the WCS the program starts in
// Returns the new lines. Throws when the program can't be changed safely
function hmApply(map, lines, wcs, active) {
  const out = [], highest = Math.max(...map.z), range = highest - Math.min(...map.z);
  const cell = Math.min((map.xMax - map.xMin) / (map.nx - 1), (map.yMax - map.yMin) / (map.ny - 1));
  const hasN = lines.some(l => /^\s*\/?\s*N\s*\d/i.test(l));
  const st = gcStart(() => ({ x: 0, y: 0, z: 0, turn: 0 }));
  const sent = { X: null, Y: null, Z: null };   // position after the lines written so far, in mm. null when not known
  let motion = 0;            // the motion mode they leave behind
  let n = 0, count = 0, used = null;

  let steps, holes;
  const draw = {
    used: name => {
      used = used || name || active;
      if ((name || active) !== used) throw new Error('uses a second WCS. A height map belongs to one');
      if (wcs && used && used !== wcs) throw new Error(`runs in ${used}, and the map was probed in ${wcs}`);
    },
    reach: () => {},
    move: (from, to, rapid) => { if (!gcIsCycle(st.motion)) steps.push({ from, to, rapid }); },
    arc: (from, to, words, clockwise) => {
      const arc = gcArc(st, from, to, words, clockwise);
      if (!arc) throw new Error('has an arc that is not valid');
      steps.push({ from, to, arc, clockwise });
      return true;
    },
    hole: (x, y, r, bottom) => holes.push({ x, y, r, bottom }),
  };

  const write = (skip, text) => out.push((skip ? '/' : '') + (hasN ? `N${++n} ` : '') + text);

  const change = raw => {
    const before = { ...st.known };
    steps = []; holes = [];
    const t = gcStep(st, raw, draw);
    if (!t || t.text === '%') { out.push(raw); return; }
    if (st.refuse) throw new Error(st.refuse.text);
    const { words, gs, ms, text } = t, skip = text.startsWith('/');
    if (['A', 'B', 'C', 'U', 'V', 'W'].some(a => a in words)) throw new Error('moves another axis than X, Y and Z');
    const own = gs.filter(g => [0, 1, 2, 3, 80].includes(g) || gcIsCycle(g)).pop();

    // The line as it is. It gets its motion word if the lines written before it left another one
    const keep = () => {
      const moves = (words.X ?? words.Y ?? words.Z) !== undefined && !gcOwnsAxes(gs);
      const code = raw.trim().replace(/^\/?\s*(N\s*\d+\s*)?/i, '');
      write(skip, (moves && own === undefined && motion !== st.motion ? `G${st.motion} ` : '') + code);
      if (own !== undefined || moves) motion = st.motion;
      for (const a of ['X', 'Y']) if (!st.known[a]) sent[a] = null; else if (moves) sent[a] = st[a.toLowerCase()];
      if (!st.known.Z) sent.Z = null;
    };
    // A tool change can leave the spindle anywhere, so it counts as an unknown position
    if (ms.includes(6)) {
      keep();
      gcLose(st, ['X', 'Y', 'Z'], 'changes the tool');
      sent.X = sent.Y = sent.Z = null;
      return;
    }
    if (!steps.length && !holes.length || gcOwnsAxes(gs) || st.motion === 80) { keep(); return; }

    const named = ['X', 'Y', 'Z'].filter(a => a in words), rapid = !holes.length && steps.every(s => s.rapid);
    const placed = st.known.X && st.known.Y, wasPlaced = before.X && before.Y && before.Z;
    if (!st.absolute && named.some(a => !st.known[a]) && !(rapid && !st.known.Z)) throw new Error('moves by a distance from a position that the program has not set');
    if (!st.known.Z && !holes.length) { keep(); return; }   // nothing to adjust until the program sets Z
    if (!rapid && st.feedMode === 93) throw new Error('uses inverse time feed (G93)');

    // ── Everything else on the line goes with the first new line, a program stop with the last ──
    const unit = st.inches ? 25.4 : 1, digits = st.inches ? 5 : 4;
    const isArc = !holes.length && !!steps[0].arc, head = [], tail = [];
    for (const m of text.matchAll(GC_RE)) {
      const v = parseFloat(m[2]);
      if ('NXYZ'.includes(m[1]) || m[1] === 'G' && ([0, 1, 2, 3].includes(v) || gcIsCycle(v))) continue;
      if ((isArc ? 'IJKRP' : holes.length ? 'RPQL' : '').includes(m[1])) continue;
      (m[1] === 'M' && [0, 1, 2, 30, 60].includes(v) ? tail : head).push(m[1] + m[2]);
    }
    const notes = (raw.match(/\(.*?\)|;.*/g) || []).join(' '), fresh = [];
    const round = v => +(v / unit).toFixed(digits) * unit;
    const num = v => String(+(v / unit).toFixed(digits));
    // The word that moves an axis to a position. In G91 it counts from what was really written before
    const word = (axis, v, always) => {
      const to = round(v), from = sent[axis];
      sent[axis] = to;
      if (st.absolute) return always || from === null || Math.abs(to - from) > 1e-7 ? ` ${axis}${num(to)}` : '';
      return Math.abs(to - from) > 1e-7 ? ` ${axis}${num(to - from)}` : '';
    };
    const line = (g, rest) => {
      if (!rest) return;
      fresh.push((g !== motion || !fresh.length && own !== undefined ? 'G' + g : '') + rest);
      motion = g;
    };

    if (holes.length) {
      if (!placed) throw new Error('drills before the program has set X and Y');
      holes.forEach(({ x, y, r, bottom }) => {
        const up = hmHeight(map, x, y), top = round(r + up), deep = round(bottom + up);
        const at = word('X', x, true) + word('Y', y, true);
        const z = st.absolute ? ` Z${num(deep)} R${num(top)}` : ` Z${num(deep - top)} R${num(top - sent.Z)}`;
        fresh.push(`G${st.motion}${at}${z}` + (st.cycleP !== null ? ' P' + st.cycleP : '') + (st.cycleQ !== null ? ' Q' + st.cycleQ : ''));
        motion = st.motion;
        if (sent.Z !== null || st.toR) sent.Z = st.toR ? top : Math.max(sent.Z, top);
      });
      count++;
    } else for (const { from, to, rapid, arc, clockwise } of steps) {
      const sideways = arc || 'X' in words || 'Y' in words;
      if (!wasPlaced && sideways && !rapid && (to.Z < 0 || arc)) throw new Error('cuts before the program has set X, Y and Z');
      const up = p => placed ? hmHeight(map, p.X, p.Y) : highest;
      const between = t => {
        const p = { X: from.X + (to.X - from.X) * t, Y: from.Y + (to.Y - from.Y) * t, Z: from.Z + (to.Z - from.Z) * t };
        if (arc) {
          p[arc.a] = arc.ca + arc.radius * Math.cos(arc.a0 + arc.sweep * t);
          p[arc.b] = arc.cb + arc.radius * Math.sin(arc.a0 + arc.sweep * t);
        }
        return p;
      };
      const flat = arc && arc.lin === 'Z', length = arc && arc.radius * Math.abs(arc.sweep);
      const split = k => Array.from({ length: Math.ceil(k) - 1 }, (_, i) => (i + 1) / Math.ceil(k));
      let shares = [];
      if (arc && !flat) {
        // Arcs in G18 and G19 become short lines, within 0.005 mm
        const step = 2 * Math.acos(Math.max(0, 1 - 0.005 / Math.max(arc.radius, 0.005)));
        shares = split(Math.max(1, Math.abs(arc.sweep) / step, length / (cell / 2)));
      } else if (!wasPlaced || !placed || rapid && Math.min(from.Z, to.Z) > range) shares = [];   // a rapid this high can't touch the surface
      else {
        shares = flat ? split(Math.max(1, length / (cell / 2))) : hmCrossings(map, from, to);
        const a = up(from), b = up(to);
        if (shares.every(t => Math.abs(up(between(t)) - a - (b - a) * t) < HM_FLAT)) shares = [];
        // Inside a cell the surface can still bend, when its corners are not in one plane
        const halve = (t0, z0, t1, z1, depth) => {
          const t = (t0 + t1) / 2, z = up(between(t));
          if (!depth || Math.abs(z - (z0 + z1) / 2) < HM_BEND) return [];
          return [...halve(t0, z0, t, z, depth - 1), t, ...halve(t, z, t1, z1, depth - 1)];
        };
        let t0 = 0, z0 = a;
        shares = [...shares, 1].flatMap(t => { const z = up(between(t)), list = [...halve(t0, z0, t, z, 3), t]; t0 = t; z0 = z; return list; }).slice(0, -1);
      }
      const centre = flat ? [arc.ca, arc.cb] : null;
      [...shares, 1].forEach(t => {
        const p = t === 1 ? to : between(t), always = a => t === 1 && a in words;
        const start = flat ? [sent.X ?? from.X, sent.Y ?? from.Y] : null;
        const at = (st.known.X ? word('X', p.X, always('X')) : '') + (st.known.Y ? word('Y', p.Y, always('Y')) : '');
        const z = word('Z', p.Z + up(p), always('Z'));
        // Rounded to the same point, a tiny arc would become a full circle
        const tiny = flat && !at.trim() && Math.abs(arc.sweep) / (shares.length + 1) < 1;
        if (flat && !tiny) line(clockwise ? 2 : 3, `${at || ` X${num(st.absolute ? sent.X : 0)}`}${z} I${num(centre[0] - start[0])} J${num(centre[1] - start[1])}`);
        else line(rapid ? 0 : 1, at + z);
      });
      count++;
    }
    if (!fresh.length) fresh.push(own !== undefined ? 'G' + (motion = own) : '');
    fresh[0] = [...head, fresh[0]].filter(Boolean).join(' ');
    fresh[fresh.length - 1] = [fresh[fresh.length - 1], ...tail].filter(Boolean).join(' ');
    fresh[0] += notes && ' ' + notes;   // last, because a ; ends the line
    fresh.filter(Boolean).forEach(f => write(skip, f.trim()));
  };

  for (let i = 0; i < lines.length; i++) {
    if (st.ended) { out.push(lines[i]); continue; }
    try { change(lines[i]); } catch(e) { throw new Error(`Line ${i + 1} ${e.message}.`); }
  }
  if (!count) throw new Error('The program never sets a Z position, so there is nothing to adjust.');
  return out;
}
