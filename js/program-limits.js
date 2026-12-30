// ═══════════════════════════════════════════════
// PROGRAM LIMITS
// ═══════════════════════════════════════════════
let progLimits = null;  // { xMin, xMax, yMin, yMax, zMin, zMax } seen from the first WCS the program moves in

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

  renderLimitsNote();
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

// Says where the limits are measured from, unless that is the active WCS and the only one
function renderLimitsNote() {
  const names = wmProgramNames(), many = names.length > 1;
  const text = many && !names.every(n => wmZeros[n]) ? `Wrong until the offsets of ${names.join(', ')} are read from the controller`
    : many || names[0] && wcsActive && names[0] !== wcsActive ? `From the zero of ${names[0]}${many ? ', for all of ' + names.join(', ') : ''}` : '';
  const el = document.getElementById('limitsNote');
  if (el.textContent !== text) el.textContent = text;
}

// As ioSender's outline: around the program's X and Y limits at a feed rate, never moving Z
function frameProgram() {
  if (!connected || !progLimits || jobRefuses('FRAME')) return;
  const feed = parseFloat(document.getElementById('limitsFrameFeed').value);
  if (!(feed > 0)) { log('err', 'Frame: enter a feed above zero'); return; }

  const { xMin, xMax, yMin, yMax, hasX, hasY } = progLimits;
  if (!hasX && !hasY) { log('err', 'Frame: the program has no X or Y moves'); return; }
  // A job in the active WCS is framed in work coordinates. One that uses others is framed in
  // machine coordinates, which are the same whichever WCS is active.
  const names = wmProgramNames(), zero = names.some(n => n !== wcsActive) ? wcsZero(names[0]) : null;
  if (names.some(n => n !== wcsActive) && (!names.every(wcsZero) || placeShiftKey() !== placeShifts)) {
    log('err', 'Frame: the work offsets of this program are not read yet. Try again when the machine is idle');
    return;
  }
  const f = v => v.toFixed(4);

  log('info', `Framing program${zero ? ' from the zero of ' + names[0] : ''} — ${[hasX && `X[${xMin.toFixed(3)} → ${xMax.toFixed(3)}]`, hasY && `Y[${yMin.toFixed(3)} → ${yMax.toFixed(3)}]`].filter(Boolean).join(' ')} F${feed}`);

  // An axis that the program never moves stays where it is
  let corners = hasX && hasY ? [[xMin, yMin], [xMax, yMin], [xMax, yMax], [xMin, yMax], [xMin, yMin]]
    : [[xMin, yMin], [xMax, yMax], [xMin, yMin]];
  let sendX = hasX, sendY = hasY;
  if (zero) {
    const here = gcRotate(mposX - zero.x, mposY - zero.y, -zero.turn);
    corners = corners.map(([x, y]) => {
      const p = gcRotate(hasX ? x : here.x, hasY ? y : here.y, zero.turn);
      return [p.x + zero.x, p.y + zero.y];
    });
    if (zero.turn) sendX = sendY = true;
  }
  // The limits are absolute and in mm
  const g1 = zero ? 'G53 G1' : 'G1';
  corners.forEach(([x, y], i) => sendCmd((i ? '' : 'G21 G90 G94 ') + g1 + (sendX ? ' X' + f(x) : '') + (sendY ? ' Y' + f(y) : '') + (i ? '' : ' F' + feed)));
}

const FRAME_FEED_KEY = 'fs-frame-feed';
function frameSaveFeed() { try { localStorage.setItem(FRAME_FEED_KEY, document.getElementById('limitsFrameFeed').value); } catch(_) {} }
try { document.getElementById('limitsFrameFeed').value = parseFloat(localStorage.getItem(FRAME_FEED_KEY)) || 500; } catch(_) {}
