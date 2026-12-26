// ═══════════════════════════════════════════════
// PROGRAM LIMITS
// ═══════════════════════════════════════════════
let progLimits = null;  // { xMin, xMax, yMin, yMax, zMin, zMax } in WCS coords

// limits: { X, Y, Z }, each [min, max] in mm, or null if the program never moves that axis
function setProgLimits({ X, Y, Z }) {
  progLimits = !(X || Y || Z) ? null : {
    xMin: X ? X[0] : 0, xMax: X ? X[1] : 0,
    yMin: Y ? Y[0] : 0, yMax: Y ? Y[1] : 0,
    zMin: Z ? Z[0] : 0, zMax: Z ? Z[1] : 0,
    hasX: !!X, hasY: !!Y, hasZ: !!Z,
  };
  renderProgLimits();
}

function renderProgLimits() {
  const emptyEl   = document.getElementById('limitsEmpty');
  const contentEl = document.getElementById('limitsContent');
  const frameBtn  = document.getElementById('limitsFrameBtn');
  if (!emptyEl || !contentEl) return;

  if (!progLimits) {
    emptyEl.style.display = '';
    contentEl.style.display = 'none';
    if (frameBtn) frameBtn.disabled = true;
    return;
  }

  emptyEl.style.display = 'none';
  contentEl.style.display = '';
  if (frameBtn) frameBtn.disabled = !connected;

  const fmt  = v => v.toFixed(3);
  const span = (mn, mx) => (mx - mn).toFixed(3);
  const dash = '—';

  document.getElementById('limXMin').textContent  = progLimits.hasX ? fmt(progLimits.xMin) : dash;
  document.getElementById('limXMax').textContent  = progLimits.hasX ? fmt(progLimits.xMax) : dash;
  document.getElementById('limXSpan').textContent = progLimits.hasX ? span(progLimits.xMin, progLimits.xMax) : dash;
  document.getElementById('limYMin').textContent  = progLimits.hasY ? fmt(progLimits.yMin) : dash;
  document.getElementById('limYMax').textContent  = progLimits.hasY ? fmt(progLimits.yMax) : dash;
  document.getElementById('limYSpan').textContent = progLimits.hasY ? span(progLimits.yMin, progLimits.yMax) : dash;
  document.getElementById('limZMin').textContent  = progLimits.hasZ ? fmt(progLimits.zMin) : dash;
  document.getElementById('limZMax').textContent  = progLimits.hasZ ? fmt(progLimits.zMax) : dash;
  document.getElementById('limZSpan').textContent = progLimits.hasZ ? span(progLimits.zMin, progLimits.zMax) : dash;
}

function frameProgram() {
  if (!connected || !progLimits || jobRefuses('FRAME')) return;
  const safeZ = parseFloat(document.getElementById('limitsSafeZ').value);
  if (isNaN(safeZ)) { log('err', 'Frame: invalid Safe Z value'); return; }

  const { xMin, xMax, yMin, yMax, hasX, hasY } = progLimits;
  if (!hasX && !hasY) { log('err', 'Frame: the program has no X or Y moves'); return; }
  const f = v => v.toFixed(4);

  log('info', `Framing program — ${[hasX && `X[${xMin.toFixed(3)} → ${xMax.toFixed(3)}]`, hasY && `Y[${yMin.toFixed(3)} → ${yMax.toFixed(3)}]`].filter(Boolean).join(' ')} SafeZ:${safeZ}`);

  sendCmd(`G21 G90 G0 Z${f(safeZ)}`); // the limits are absolute and in mm
  // An axis that the program never moves stays where it is
  const corners = hasX && hasY ? [[xMin, yMin], [xMax, yMin], [xMax, yMax], [xMin, yMax], [xMin, yMin]]
    : [[xMin, yMin], [xMax, yMax], [xMin, yMin]];
  corners.forEach(([x, y]) => sendCmd('G0' + (hasX ? ' X' + f(x) : '') + (hasY ? ' Y' + f(y) : '')));
}
