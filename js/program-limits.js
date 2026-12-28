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

// As ioSender's outline: around the program's X and Y limits at a feed rate, never moving Z
function frameProgram() {
  if (!connected || !progLimits || jobRefuses('FRAME')) return;
  const feed = parseFloat(document.getElementById('limitsFrameFeed').value);
  if (!(feed > 0)) { log('err', 'Frame: enter a feed above zero'); return; }

  const { xMin, xMax, yMin, yMax, hasX, hasY } = progLimits;
  if (!hasX && !hasY) { log('err', 'Frame: the program has no X or Y moves'); return; }
  const f = v => v.toFixed(4);

  log('info', `Framing program — ${[hasX && `X[${xMin.toFixed(3)} → ${xMax.toFixed(3)}]`, hasY && `Y[${yMin.toFixed(3)} → ${yMax.toFixed(3)}]`].filter(Boolean).join(' ')} F${feed}`);

  // An axis that the program never moves stays where it is
  const corners = hasX && hasY ? [[xMin, yMin], [xMax, yMin], [xMax, yMax], [xMin, yMax], [xMin, yMin]]
    : [[xMin, yMin], [xMax, yMax], [xMin, yMin]];
  // The limits are absolute and in mm
  corners.forEach(([x, y], i) => sendCmd((i ? 'G1' : 'G21 G90 G94 G1') + (hasX ? ' X' + f(x) : '') + (hasY ? ' Y' + f(y) : '') + (i ? '' : ' F' + feed)));
}

const FRAME_FEED_KEY = 'fs-frame-feed';
function frameSaveFeed() { try { localStorage.setItem(FRAME_FEED_KEY, document.getElementById('limitsFrameFeed').value); } catch(_) {} }
try { document.getElementById('limitsFrameFeed').value = parseFloat(localStorage.getItem(FRAME_FEED_KEY)) || 500; } catch(_) {}
