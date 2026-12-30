// ═══════════════════════════════════════════════
// MODULE SYSTEM
// ═══════════════════════════════════════════════
const MODULE_DEFS = [
  { id: 'position',  icon: '📍', name: 'Machine Position' },
  { id: 'jogging',   icon: '🕹', name: 'Jogging'          },
  { id: 'overrides', icon: '⚡', name: 'Overrides'         },
  { id: 'spindle',   icon: '🔄', name: 'Spindle/Coolant'  },
  { id: 'macros',    icon: '🔧', name: 'Macros'           },
  { id: 'console',   icon: '💻', name: 'Console'          },
  { id: 'tooltable', icon: '🔩', name: 'Tool Table'       },
  { id: 'limits',    icon: '📐', name: 'Program Limits'   },
];

// Size presets: width in px (height is always auto / content-driven)
const MOD_SIZES = {
  normal: 282,
  large:  360,
  xl:     460,
  xxl:    580,
};

const MOD_DEFAULTS = {
  position:  { x: 10,  y: 10,  enabled: false, size: 'normal' },
  jogging:   { x: 10,  y: 380, enabled: false, size: 'normal' },
  overrides: { x: 302, y: 10,  enabled: false, size: 'normal' },
  spindle:   { x: 302, y: 185, enabled: false, size: 'normal' },
  macros:    { x: 302, y: 390, enabled: false, size: 'normal' },
  console:   { x: 594, y: 10,  enabled: false, size: 'normal' },
  tooltable: { x: 10,  y: 10,  enabled: false, size: 'xl'     },
  limits:    { x: 302, y: 10,  enabled: false, size: 'normal' },
};

let consoleMaxLines = 50; // default — changed by setConsoleLines()

function modLoadState() {
  try { return JSON.parse(localStorage.getItem('fs-modules') || '{}'); }
  catch(_) { return {}; }
}

// Where each tile belongs: { x, y, snapX, snapY, w, h, setW, setH }.
// A snapped side follows an edge of the 3D viewer ('left', 'right', 'top', 'bottom')
// or another tile: 'before:id' / 'after:id' sit against it, 'start:id' / 'end:id'
// line up with its left/top or right/bottom side. x/y are the user's own position
// and are never overwritten by a resize, so a tile that had to move to stay on
// screen goes back when there is room again. w/h are the last size on screen, so
// tiles attached to a tile that is switched off stay where they are. setW/setH are
// the size the user dragged the tile to; without them the size preset applies.
const modPos = {};
// Tile ids, most recently moved or opened first. Earlier tiles keep their place
// and later ones move aside.
let modOrder = MODULE_DEFS.map(m => m.id);
const MOD_SNAP_DIST = 20; // px at which a dragged tile snaps to an edge or another tile

function modArea() { return document.querySelector('#tabpanel-run .viewport-wrap'); }
function modCard(id) { return document.getElementById('mod-' + id); }
function modClamp(v, max) { return Math.min(max, Math.max(0, v)); }
function modShown(id) { return !modCard(id).classList.contains('mod-hidden'); }

function modRect(id) {
  const card = modCard(id);
  return { x: parseFloat(card.style.left) || 0, y: parseFloat(card.style.top) || 0, w: card.offsetWidth, h: card.offsetHeight };
}

function modOverlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

// The tiles this one is attached to
function modAnchors(id, positions = modPos) {
  return [positions[id].snapX, positions[id].snapY].map(s => s.split(':')[1]).filter(a => positions[a]);
}

function modDependsOn(id, other, seen = new Set()) {
  if (id === other) return true;
  if (seen.has(id)) return false;
  seen.add(id);
  return modAnchors(id).some(a => modDependsOn(a, other, seen));
}

// The spot nearest to x, y where a w × h tile overlaps none of the others, or null
function modNearestFree(x, y, w, h, others, area) {
  const maxX = Math.max(0, area.w - w), maxY = Math.max(0, area.h - h);
  const xs = [x, 0, maxX, ...others.flatMap(o => [o.x - w, o.x + o.w])].filter(v => v >= 0 && v <= maxX);
  const ys = [y, 0, maxY, ...others.flatMap(o => [o.y - h, o.y + o.h])].filter(v => v >= 0 && v <= maxY);
  let best = null, bestDist = Infinity;
  for (const cx of xs) for (const cy of ys) {
    const dist = (cx - x) ** 2 + (cy - y) ** 2;
    if (dist < bestDist && !others.some(o => modOverlaps({ x: cx, y: cy, w, h }, o))) {
      best = { x: cx, y: cy, w, h };
      bestDist = dist;
    }
  }
  return best;
}

// What a tile at rect touches within dist, per axis: the snap and its position.
// The viewer's edges win over other tiles.
function modFindSnap(rect, axis, ids, area, dist) {
  const [size, cross, crossSize] = axis === 'x' ? ['w', 'y', 'h'] : ['h', 'x', 'w'];
  const [low, high] = axis === 'x' ? ['left', 'right'] : ['top', 'bottom'];
  const max = Math.max(0, area[size] - rect[size]);
  if (rect[axis] <= dist)       return { snap: low,  at: 0 };
  if (rect[axis] >= max - dist) return { snap: high, at: max };
  let best = { snap: '', at: rect[axis] }, bestDist = Infinity;
  ids.forEach(id => {
    const o = modRect(id);
    // Overlap on the other axis: negative when there is a gap between the two
    const shared = Math.min(rect[cross] + rect[crossSize], o[cross] + o[crossSize]) - Math.max(rect[cross], o[cross]);
    if (shared < -dist) return;
    const spots = [];
    if (shared > dist) spots.push(['before', o[axis] - rect[size]], ['after', o[axis] + o[size]]);
    else               spots.push(['start', o[axis]], ['end', o[axis] + o[size] - rect[size]]);
    spots.forEach(([kind, at]) => {
      const d = Math.abs(at - rect[axis]);
      if (d <= dist && d < bestDist && at >= 0 && at <= max) { best = { snap: kind + ':' + id, at }; bestDist = d; }
    });
  });
  return best;
}

// Make a tile's current place its own, attached to whatever it touches there
function modAdopt(id, ids) {
  const area = modAreaSize();
  const rect = modRect(id);
  const near = ids.filter(o => o !== id && modShown(o) && !modCard(o).classList.contains('mod-folded') && !modDependsOn(o, id));
  Object.assign(modPos[id], {
    x: rect.x, y: rect.y,
    snapX: modFindSnap(rect, 'x', near, area, 1).snap,
    snapY: modFindSnap(rect, 'y', near, area, 1).snap,
  });
}

function modAreaSize() { return { w: modArea().clientWidth, h: modArea().clientHeight }; }

// Place every tile so that none cover each other. A tile that fits nowhere is
// folded down to its title bar; clicking that opens it and folds another instead.
// When there is no room even for that, open tiles are folded too, last in order first.
function modLayout() {
  if (_modResize) return;
  const area = modAreaSize();
  // Nothing has a size while the RUN tab is hidden; the observer calls back once
  // it is shown. A drag ends with a layout of its own.
  if (!area.w || !area.h || (_modDrag && _modDrag.moved)) return;
  const shown = modOrder.filter(modShown);
  shown.forEach(id => modCard(id).classList.remove('mod-folded')); // to measure full sizes
  shown.forEach(id => { const r = modRect(id); modPos[id].w = r.w; modPos[id].h = r.h; });

  // The tile being typed in keeps its place, also when the touch keyboard takes up room
  const typing = shown.find(id => modCard(id).contains(document.activeElement));
  const order  = typing ? [typing, ...shown.filter(id => id !== typing)] : shown;
  const folded = new Set();
  let result = modArrange(order, folded, area, modPos);
  while (!result.fits) {
    const last = order.filter(id => !result.folded.has(id)).pop();
    if (!last) break;
    folded.add(last);
    result = modArrange(order, folded, area, modPos);
  }

  shown.forEach(id => {
    const card = modCard(id);
    card.style.left = result.placed[id].x + 'px';
    card.style.top  = result.placed[id].y + 'px';
    card.classList.toggle('mod-folded', result.folded.has(id));
  });
  modShowButtons();
}

// The buttons beside the padlock are lit while their tile is open
const MOD_SHOW_IDS = ['macros', 'tooltable'];
function modOpen(id) { return modShown(id) && !modCard(id).classList.contains('mod-folded'); }

function modShowButtons() {
  MOD_SHOW_IDS.forEach(id => document.getElementById('modShow-' + id).setAttribute('aria-pressed', modOpen(id)));
}

// Close an open tile, or bring it up. When there is no room, another tile folds
// instead. One that can't open even then is closed by the next press.
function modShowPress(id) {
  if (modOpen(id)) { toggleModule(id, false); return; }
  const wasShown = modShown(id);
  if (!wasShown) toggleModule(id, true);
  if (modOpen(id)) return;
  modToFront(id);
  modLayout();
  if (wasShown && !modOpen(id)) toggleModule(id, false);
  else modSaveState();
}

// Work out a place for each tile in order, with those in mustFold as title bars.
// moved holds the tiles that had to give up their own place.
function modArrange(order, mustFold, area, positions) {
  const placed = {}, solid = [], folded = new Set(mustFold), moved = new Set();
  let fits = true;
  const target = (snap, own, max, size, axis) => {
    if (snap === 'left'  || snap === 'top')    return 0;
    if (snap === 'right' || snap === 'bottom') return max;
    const [kind, id] = snap.split(':');
    const a = placed[id];
    const at = !a ? own
      : kind === 'before' ? a[axis] - size
      : kind === 'after'  ? a[axis] + a[axis === 'x' ? 'w' : 'h']
      : kind === 'start'  ? a[axis]
      : a[axis] + a[axis === 'x' ? 'w' : 'h'] - size;
    return modClamp(at, max);
  };
  const place = id => {
    if (placed[id]) return;
    modAnchors(id, positions).forEach(place);
    const pos = positions[id], w = pos.w || 0, h = pos.h || 0;
    const at = height => ({
      x: target(pos.snapX, pos.x, Math.max(0, area.w - w), w, 'x'),
      y: target(pos.snapY, pos.y, Math.max(0, area.h - height), height, 'y'),
      w, h: height,
    });
    let rect = at(h);
    if (order.includes(id)) {
      let free = folded.has(id) ? null : modNearestFree(rect.x, rect.y, w, h, solid, area);
      if (!free) {
        folded.add(id);
        rect = at(modCard(id).querySelector('.module-drag-handle').offsetHeight + 1);
        free = modNearestFree(rect.x, rect.y, w, rect.h, solid, area);
      }
      if (!free) fits = false;
      if (!free || free.x !== rect.x || free.y !== rect.y) moved.add(id);
      rect = free || rect;
      solid.push(rect);
    }
    placed[id] = rect;
  };
  order.forEach(place);
  return { placed, folded, fits, moved };
}

function modToFront(id) { modOrder = [id, ...modOrder.filter(o => o !== id)]; }

// Runs when the window, a tile's size preset or a tile's content changes size.
const modResizeObserver = new ResizeObserver(modLayout);

function modSaveState() {
  const state = { _consoleLines: consoleMaxLines, _order: modOrder };
  MODULE_DEFS.forEach(m => {
    const card = document.getElementById('mod-' + m.id);
    if (!card) return;
    state[m.id] = {
      enabled: !card.classList.contains('mod-hidden'),
      ...modPos[m.id],
      size: card.dataset.modSize || 'normal',
    };
  });
  try { localStorage.setItem('fs-modules', JSON.stringify(state)); } catch(_){}
}

function toggleModule(id, forceState) {
  const card    = document.getElementById('mod-' + id);
  const cfgCard = document.getElementById('modcfg-' + id);
  if (!card) return;
  const isHidden = card.classList.contains('mod-hidden');
  const enable   = forceState !== undefined ? forceState : isHidden;
  if (enable && isHidden) modOrder = [...modOrder.filter(o => o !== id), id]; // fits in around the others
  card.classList.toggle('mod-hidden', !enable);
  if (cfgCard) cfgCard.classList.toggle('enabled', enable);
  if (id === 'tooltable') renderModTT();   // a hidden tile isn't kept up to date
  modLayout();
  modShowButtons(); // modLayout does nothing while the RUN tab is hidden
  modSaveState();
}

function setModSize(id, size, evt) {
  if (evt) { evt.stopPropagation(); }
  const card    = document.getElementById('mod-' + id);
  const cfgCard = document.getElementById('modcfg-' + id);
  if (!card) return;
  card.dataset.modSize = size;
  modPos[id].setW = modPos[id].setH = undefined; // a preset replaces a dragged size
  modApplySize(id);
  // Update button states in config card
  if (cfgCard) {
    cfgCard.querySelectorAll('.mod-size-btn').forEach(btn => {
      btn.classList.toggle('active', btn.textContent.toLowerCase() === size);
    });
  }
  modSaveState();
}

function setConsoleLines(n, evt) {
  if (evt) { evt.stopPropagation(); }
  consoleMaxLines = n;
  // Trim existing console output if over the new limit
  const out = document.getElementById('consoleOut');
  if (out) {
    while (out.children.length > consoleMaxLines) out.removeChild(out.firstChild);
    conLines = out.children.length;
  }
  // Update button states
  document.querySelectorAll('.mod-lines-btn').forEach(btn => {
    btn.classList.toggle('active', parseInt(btn.textContent) === n);
  });
  modSaveState();
}

function modInitPositions() {
  const saved = modLoadState();
  modOrder = [...new Set([...(saved._order || []), ...modOrder])].filter(id => MODULE_DEFS.some(m => m.id === id));

  MODULE_DEFS.forEach(m => {
    const card    = document.getElementById('mod-' + m.id);
    const cfgCard = document.getElementById('modcfg-' + m.id);
    if (!card) return;
    const def     = MOD_DEFAULTS[m.id] || { x: 10, y: 10, enabled: false, size: 'normal' };
    const s       = saved[m.id] || {};
    const x       = s.x       !== undefined ? s.x       : def.x;
    const y       = s.y       !== undefined ? s.y       : def.y;
    const enabled = s.enabled !== undefined ? s.enabled : def.enabled;
    const size    = s.size    || def.size;
    modPos[m.id] = { x, y, snapX: s.snapX || '', snapY: s.snapY || '', w: s.w, h: s.h, setW: s.setW, setH: s.setH };
    card.style.left  = x + 'px';
    card.style.top   = y + 'px';
    card.dataset.modSize = size;
    modApplySize(m.id);
    card.classList.toggle('mod-hidden', !enabled);
    if (cfgCard) {
      cfgCard.classList.toggle('enabled', enabled);
      cfgCard.querySelectorAll('.mod-size-btn').forEach(btn => {
        btn.classList.toggle('active', btn.textContent.toLowerCase() === size);
      });
    }
    // A tile folded for lack of room opens when its title bar is clicked, also while locked
    card.querySelector('.module-drag-handle').addEventListener('click', e => {
      if (!card.classList.contains('mod-folded') || e.target.closest('button')) return;
      modToFront(m.id);
      modLayout();
      modSaveState();
    });
    modAddResizeZones(card);
    modArea().appendChild(card); // tiles live inside the viewer, clear of the bars above and below it
    modResizeObserver.observe(card);
  });
  modResizeObserver.observe(modArea());
  modShowButtons();

  // Restore console lines last: it saves the layout, which must be loaded by then
  if (saved._consoleLines) setConsoleLines(saved._consoleLines);
}

// ── Mouse drag ────────────────────────────────────────────────────────────────
let _modDrag = null;
let modLocked = false;

function toggleModLock() {
  modLocked = !modLocked;
  document.body.classList.toggle('mod-locked', modLocked);
  document.getElementById('modLockIcon').textContent  = modLocked ? '🔒' : '🔓';
  document.getElementById('modLockLabel').textContent = modLocked ? 'LOCKED' : 'UNLOCKED';
  try { localStorage.setItem('fs-mod-locked', modLocked ? '1' : '0'); } catch(_) {}
}

function modDragMove(clientX, clientY) {
  const { card, startX, startY, origLeft, origTop } = _modDrag;
  if (!_modDrag.moved && clientX === startX && clientY === startY) return;
  const id   = card.id.slice('mod-'.length);
  const area = modAreaSize();
  const others = modOrder.filter(o => o !== id && modShown(o));
  if (!_modDrag.moved) {
    _modDrag.moved = true;
    // Tiles attached to this one stay behind
    const attached = modOrder.filter(o => modAnchors(o).includes(id));
    modPos[id].snapX = modPos[id].snapY = '';
    attached.forEach(o => {
      if (modShown(o)) modAdopt(o, others);
      else Object.assign(modPos[o], { snapX: '', snapY: '' });
    });
  }
  const w = card.offsetWidth, h = card.offsetHeight;
  const rects = others.map(modRect);
  const raw = {
    x: modClamp(origLeft + clientX - startX, Math.max(0, area.w - w)),
    y: modClamp(origTop  + clientY - startY, Math.max(0, area.h - h)),
    w, h,
  };
  // Snap one axis, then the other from there. If that is taken, bump up against
  // whatever is in the way.
  const snapped = { ...raw };
  snapped.x = modFindSnap(snapped, 'x', others, area, MOD_SNAP_DIST).at;
  snapped.y = modFindSnap(snapped, 'y', others, area, MOD_SNAP_DIST).at;
  const spot = rects.some(o => modOverlaps(snapped, o))
    ? modNearestFree(raw.x, raw.y, w, h, rects, area) || raw
    : snapped;
  card.style.left = spot.x + 'px';
  card.style.top  = spot.y + 'px';
}

function modDragEnd() {
  if (!_modDrag) return;
  const { card, moved } = _modDrag;
  card.style.zIndex = 110;
  _modDrag = null;
  if (moved) modCommit(card.id.slice('mod-'.length));
}

// Keep a tile where the user just put it
function modCommit(id) {
  // The tiles it now hangs on may themselves be out of their own place for lack of
  // room. They stay where the user sees them.
  const adopted = new Set();
  const adopt = t => {
    if (adopted.has(t)) return;
    adopted.add(t);
    modAdopt(t, modOrder);
    modAnchors(t).forEach(adopt);
  };
  adopt(id);
  modToFront(id);
  modLayout();
  modSaveState();
}

function modDragStart(e, modId) {
  if (modLocked) return;
  if (e.button !== 0) return;
  const card = document.getElementById(modId);
  _modDrag = {
    card,
    startX:   e.clientX,
    startY:   e.clientY,
    origLeft: parseInt(card.style.left) || 0,
    origTop:  parseInt(card.style.top)  || 0,
  };
  card.style.zIndex = 200;
  e.preventDefault();
}

document.addEventListener('mousemove', e => {
  if (!_modDrag) return;
  if (!e.buttons) { modDragEnd(); return; } // the button was released where the page couldn't see it
  modDragMove(e.clientX, e.clientY);
});

document.addEventListener('mouseup', modDragEnd);

// ── Resize ────────────────────────────────────────────────────────────────────
// Tiles that use any height they are given. The others are never taller than
// their content, and scroll when they are made shorter.
const MOD_FILL_HEIGHT = ['console', 'tooltable'];
const MOD_MIN_WIDTH = 180;
const MOD_RESIZE_SNAP = 10; // px at which a dragged side snaps to an edge or another tile
let _modResize = null;

function modApplySize(id) {
  const card = modCard(id), { setW, setH } = modPos[id];
  const fill = MOD_FILL_HEIGHT.includes(id);
  card.style.width     = (setW || MOD_SIZES[card.dataset.modSize] || MOD_SIZES.normal) + 'px';
  card.style.height    = setH && fill  ? setH + 'px' : '';
  card.style.maxHeight = setH && !fill ? `min(100%, ${setH}px)` : '';
}

function modAddResizeZones(card) {
  ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se'].forEach(edge => {
    const zone = document.createElement('div');
    zone.className = 'mod-resize';
    zone.dataset.edge = edge;
    zone.addEventListener('pointerdown', e => modResizeStart(e, card.id.slice('mod-'.length), edge));
    zone.addEventListener('pointermove', modResizeMove);
    zone.addEventListener('pointerup', modResizeEnd);
    zone.addEventListener('pointercancel', modResizeEnd);
    card.appendChild(zone);
  });
}

function modResizeStart(e, id, edge) {
  if (modLocked || e.button !== 0 || _modResize) return;
  const card = modCard(id), area = modAreaSize(), rect = modRect(id);
  const order  = [id, ...modOrder.filter(o => o !== id && modShown(o))];
  const folded = new Set(order.filter(o => modCard(o).classList.contains('mod-folded')));
  const rects  = Object.fromEntries(order.map(o => [o, modRect(o)]));

  // Everything holds still during a resize, except the tiles attached to this one
  const positions = {};
  const hold = o => { positions[o] = { ...rects[o], h: modPos[o].h, snapX: '', snapY: '' }; };
  order.forEach(o => {
    hold(o);
    if (o !== id && modDependsOn(o, id)) Object.assign(positions[o], { snapX: modPos[o].snapX, snapY: modPos[o].snapY });
  });
  const start = modArrange(order, folded, area, positions);
  order.forEach(o => {
    if (Math.abs(start.placed[o].x - rects[o].x) > 1 || Math.abs(start.placed[o].y - rects[o].y) > 1) hold(o);
  });

  // A log that shows its last line keeps showing it
  const log = document.getElementById('consoleOut');
  const logAtEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 5;

  // The narrowest and shortest the content allows
  card.style.width = 'min-content';
  const minW = Math.min(rect.w, Math.max(MOD_MIN_WIDTH, card.offsetWidth + 10));
  modApplySize(id);
  const minH = Math.min(rect.h, id === 'console' ? 150 : 90);

  _modResize = { id, edge, order, folded, positions, area, rect, minW, minH, startX: e.clientX, startY: e.clientY,
                 setW: modPos[id].setW, setH: modPos[id].setH, logAtEnd, moved: false };
  e.target.setPointerCapture(e.pointerId);
  e.preventDefault();
}

// Give the tile a size and see if everything still has its place
function modTrySize(setW, setH) {
  const { id, edge, order, folded, positions, area, rect } = _modResize;
  Object.assign(modPos[id], { setW, setH });
  modApplySize(id);
  const w = modCard(id).offsetWidth, h = modCard(id).offsetHeight;
  // The side opposite the dragged one stays put. A new width can change the
  // height too; a tile that sits on something then grows upwards.
  const keepBottom = edge.includes('n') || (!edge.includes('s') && /^(bottom|before|end)/.test(modPos[id].snapY));
  Object.assign(positions[id], {
    x: edge.includes('w') ? rect.x + rect.w - w : rect.x,
    y: keepBottom         ? rect.y + rect.h - h : rect.y,
    w, h,
  });
  const p = positions[id];
  if (p.x < 0 || p.y < 0 || p.x + w > area.w || p.y + h > area.h) return false;
  const result = modArrange(order, folded, area, positions);
  if (!result.fits || result.moved.size || result.folded.size !== folded.size) return false;
  _modResize.placed = result.placed;
  return true;
}

// The dragged side at a viewer edge or another tile's side, when it is close to one
function modSnapSide(at, axis) {
  const { order, positions, area, rect, id } = _modResize;
  const [size, cross, crossSize] = axis === 'x' ? ['w', 'y', 'h'] : ['h', 'x', 'w'];
  const near = order.filter(o => o !== id && !modAnchors(o, positions).length).map(o => modRect(o))
    .filter(o => o[cross] <= rect[cross] + rect[crossSize] + MOD_SNAP_DIST && rect[cross] <= o[cross] + o[crossSize] + MOD_SNAP_DIST);
  return [0, area[size], ...near.flatMap(o => [o[axis], o[axis] + o[size]])]
    .filter(v => Math.abs(v - at) <= MOD_RESIZE_SNAP)
    .sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0] ?? at;
}

function modResizeMove(e) {
  const z = _modResize;
  if (!z || (!z.moved && e.clientX === z.startX && e.clientY === z.startY)) return;
  z.moved = true;
  const { edge, rect } = z, dx = e.clientX - z.startX, dy = e.clientY - z.startY;

  // Go to the wanted size, or as close to it as the other tiles leave room for
  const approach = (from, to, attempt) => {
    if (to === from || attempt(to)) return to;
    let good = from, bad = to;
    while (Math.abs(bad - good) > 1) {
      const mid = Math.round((good + bad) / 2);
      if (attempt(mid)) good = mid; else bad = mid;
    }
    return good;
  };
  if (/[we]/.test(edge)) {
    const side = modSnapSide(edge.includes('w') ? rect.x + dx : rect.x + rect.w + dx, 'x');
    const want = Math.max(z.minW, Math.round(edge.includes('w') ? rect.x + rect.w - side : side - rect.x));
    z.setW = approach(z.setW || rect.w, want, w => modTrySize(w, z.setH));
  }
  if (/[ns]/.test(edge)) {
    const side = modSnapSide(edge.includes('n') ? rect.y + dy : rect.y + rect.h + dy, 'y');
    const want = Math.max(z.minH, Math.round(edge.includes('n') ? rect.y + rect.h - side : side - rect.y));
    z.setH = approach(z.setH || rect.h, want, h => modTrySize(z.setW, h));
  }
  modTrySize(z.setW, z.setH);
  if (z.logAtEnd) document.getElementById('consoleOut').scrollTop = 1e9;
  if (!z.placed) return;
  z.order.forEach(o => {
    modCard(o).style.left = z.placed[o].x + 'px';
    modCard(o).style.top  = z.placed[o].y + 'px';
  });
}

function modResizeEnd() {
  if (!_modResize) return;
  const { id, moved } = _modResize;
  _modResize = null;
  if (!moved) return;
  // Dragged taller than its content: follow the content again
  if (!MOD_FILL_HEIGHT.includes(id) && modCard(id).offsetHeight < modPos[id].setH) {
    modPos[id].setH = undefined;
    modApplySize(id);
  }
  modCommit(id);
}

// ── Touch drag ────────────────────────────────────────────────────────────────
function modTouchStart(e, modId) {
  if (modLocked) return;
  if (e.touches.length !== 1) return;
  const t    = e.touches[0];
  const card = document.getElementById(modId);
  _modDrag = {
    card,
    startX:   t.clientX,
    startY:   t.clientY,
    origLeft: parseInt(card.style.left) || 0,
    origTop:  parseInt(card.style.top)  || 0,
  };
  card.style.zIndex = 200;
}

document.addEventListener('touchmove', e => {
  if (!_modDrag) return;
  modDragMove(e.touches[0].clientX, e.touches[0].clientY);
}, { passive: true });

document.addEventListener('touchend', modDragEnd);
document.addEventListener('touchcancel', modDragEnd);

// Bring a module to the front when clicked
document.addEventListener('mousedown', e => {
  const card = e.target.closest('.module-card');
  if (!card) return;
  document.querySelectorAll('.module-card').forEach(c => c.style.zIndex = 110);
  card.style.zIndex = 150;
}, true);

window.addEventListener('load', () => {
  modInitPositions();
  try { if (localStorage.getItem('fs-mod-locked') === '1') toggleModLock(); } catch(_) {}
  vpRender();
});
