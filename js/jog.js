// ═══════════════════════════════════════════════
// JOGGING — step sizes, jog buttons and arrow keys
// ═══════════════════════════════════════════════
// Jogs are in mm. A program can leave the controller in inches (G20), so each one says G21,
// which only counts for that jog.
function setStepXY(v) {
  jogStepXY = v;
  document.querySelectorAll('.xy-step-btn').forEach(b => b.classList.toggle('active', parseFloat(b.textContent) === v));
}

function setStepZ(v) {
  jogStepZ = v;
  document.querySelectorAll('.z-step-btn').forEach(b => b.classList.toggle('active', parseFloat(b.textContent) === v));
}

// Maximum rate of each axis in mm/min, from $110 to $112. Missing when the controller didn't tell
const JOG_RATE_SETTINGS = [110, 111, 112];
let jogMaxRate = {};

// The slider goes up to the fastest axis. grblHAL slows a jog down to what its axes can do
function jogSetRates() {
  jogMaxRate = {};
  JOG_RATE_SETTINGS.forEach((id, n) => {
    const rate = Math.floor(parseFloat(settingsValues[id]));
    if (rate > 0) jogMaxRate['XYZ'[n]] = rate;
  });
  const slider = document.getElementById('jogFeed'), max = Math.max(0, ...Object.values(jogMaxRate));
  if (!max) return;
  slider.step = max >= 1000 && max % 10 === 0 ? 10 : 1;   // the maximum has to be a whole number of steps
  slider.max = max;                                       // lowers the value when it is above
  jogShowFeed();
}

function jogShowFeed() {
  document.getElementById('jogFeedVal').textContent = document.getElementById('jogFeed').value;
}

// Feed for a jog of these axes, for example 'XY'. Fast is as fast as G0: the slowest axis then
// decides, like in a rapid. null when the slider is at zero, which grblHAL would refuse
function jogFeed(axes, fast) {
  const slider = document.getElementById('jogFeed');
  if (fast) return Math.ceil(Math.hypot(...[...axes].map(a => jogMaxRate[a] || Number(slider.max))));
  if (Number(slider.value) > 0) return slider.value;
  log('info', 'The jog feed is at zero');
  return null;
}

// '+' or '-' for each axis in dir: 'X+Y-' gives { X: 1, Y: -1 }
function jogParts(dir) {
  return Object.fromEntries([...dir.matchAll(/([XYZ])([+-])/g)].map(([, axis, sign]) => [axis, sign === '+' ? 1 : -1]));
}

// How far an axis can jog, and whether the end of its travel decides that
function jogRoom(axis, sign) {
  const limit = jogLimit(axis, sign > 0), at = { X: mposX, Y: mposY, Z: mposZ }[axis];
  if (limit !== null) return { dist: Math.max(0, (limit - at) * sign), limited: true };
  // Its whole travel, as ioSender does. Never much more: on a move of 100 m, grblHAL's numbers
  // are too coarse for an even speed
  return { dist: parseFloat(settingsValues[130 + 'XYZ'.indexOf(axis)]) || JOG_DIST_UNKNOWN, limited: false };
}
const JOG_DIST_UNKNOWN = 500;

// One jog as far as the axes can go, until a jog cancel stops it. false when nothing was sent
function jogFar(dir, fast) {
  let parts = Object.entries(jogParts(dir)).map(([axis, sign]) => ({ axis, sign, ...jogRoom(axis, sign) }));
  parts = parts.filter(p => {
    if (p.dist > 0.02) return true;
    log('info', p.axis + ' is at the end of its travel');
    return false;
  });
  const f = parts.length ? jogFeed(parts.map(p => p.axis).join(''), fast) : null;
  if (f === null) return false;
  const dist = Math.min(...parts.map(p => p.dist)), at = { X: mposX, Y: mposY, Z: mposZ };
  // To a position when the travel ends there: the reported position can be a little old
  const words = parts.map(p => p.axis + (parts.some(q => q.limited) ? at[p.axis] + p.sign * dist : p.sign * dist).toFixed(3));
  if (!sendCmd('$J=' + (parts.some(p => p.limited) ? 'G53 G90' : 'G91') + ' G21 ' + words.join(' ') + ' F' + f)) return false;
  _isJogging = true;
  return true;
}

// One jog of the selected step. Near the end of the travel it is shortened, once the position is known
function startJog(dir, fast) {
  if (!connected || jobRefuses('Jog')) return;
  const signs = Object.entries(jogParts(dir)), f = jogFeed(signs.map(([axis]) => axis).join(''), fast);
  if (f === null) return;
  const resting = macState() !== 'JOG' && !sentQueue.length, words = [];
  for (const [axis, sign] of signs) {
    const room = jogRoom(axis, sign), step = axis === 'Z' ? jogStepZ : jogStepXY;
    if (!resting || !room.limited || room.dist >= step) words.push(axis + sign * step);
    else if (room.dist > 0.02) words.push(axis + (sign * room.dist).toFixed(3));
    else log('info', axis + ' is at the end of its travel');
  }
  if (!words.length) return;
  _isJogging = true;
  sendCmd('$J=G91 G21 ' + words.join(' ') + ' F' + f);
}

function stopJog() {
  if (!_isJogging) return;
  rtSend('\x85');           // jog cancel real-time byte
  sentQueue.forEach(s => { if (s.line.startsWith('$J=')) s.cancelled = true; });
  jogIdleReports = 0;
  _isJogging = false;
}

// A jog cancel also drops jogs that grblHAL has not read yet, and those never get an answer.
// Forget them once the machine rests, or every later answer would go to the wrong line.
let jogIdleReports = 0;
function jogOnStatus(state) {
  if (state !== 'Idle') { jogIdleReports = 0; return; }
  if (++jogIdleReports < 2) {
    if (sentQueue.length && sentQueue[0].cancelled) pollSoon();
    return;
  }
  while (sentQueue.length && sentQueue[0].cancelled) rxInFlight = Math.max(0, rxInFlight - sentQueue.shift().bytes);
  if (!sentQueue.length && !kbHeld.length && !_jogHoldActive) _isJogging = false;   // a jog of one step ended by itself
}

// ── Jog Hold / Click mode ─────────────────────────────────────────────────
// CLICK mode (default): each press sends one jog of the selected step.
// HOLD mode: the same as Continuous in ioSender. A press jogs as far as the axis can go,
//            and the release cancels it. The step size is not used.

let jogHoldMode = false;
let _jogHoldActive = false;   // true while a hold-mode button is pressed

function setJogHoldMode(on) {
  jogHoldMode = on;
  document.getElementById('jogModeClickLabel').style.color = on ? 'var(--text3)' : 'var(--accent)';
  document.getElementById('jogModeHoldLabel').style.color  = on ? 'var(--accent)' : 'var(--text3)';
  // If switching away from hold while a move is running, cancel it
  if (!on) jogBtnUp();
}

function jogBtnDown(e, dir) {
  if (e.button !== 0) return;
  if (!jogHoldMode) { startJog(dir, e.shiftKey); return; }
  if (_jogHoldActive || kbHeld.length || !connected || jobRefuses('Jog')) return;
  _jogHoldActive = jogFar(dir, e.shiftKey);
}

function jogBtnUp() {
  if (!_jogHoldActive) return;
  _jogHoldActive = false;
  stopJog();
}

document.addEventListener('DOMContentLoaded', function() {
  // The arrow keys jog again after the slider was dragged, instead of moving the slider
  const slider = document.getElementById('jogFeed');
  slider.addEventListener('pointerup', () => slider.blur());

  document.querySelectorAll('.jog-btn[data-dir]').forEach(btn => {
    const dir = btn.dataset.dir;
    btn.addEventListener('pointerdown', e => jogBtnDown(e, dir));
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(name => btn.addEventListener(name, jogBtnUp));
    btn.addEventListener('contextmenu', e => e.preventDefault());   // a long press on a touch screen
    // The press has done the work. Only a press with Enter or Space has no pointer
    btn.addEventListener('click', e => { if (e.detail === 0 && !jogHoldMode) startJog(dir, e.shiftKey); });
  });
});

// ── Keyboard jogging, as in ioSender ───────────────────────────────────────
// A key jogs as far as the axis can go, and its release cancels that. Two keys jog diagonally:
// each key that goes down or up cancels the jog and starts one for the keys still held.
// With Ctrl, a key jogs one step (browsers keep Ctrl+Page Up and Down for themselves). Key repeat does nothing.
// Only active when console/settings inputs are NOT focused.
let kbHeld = [];         // keys held, at most one for each axis
let kbFast = false;      // the last key was pressed with Shift

const KB_JOG_MAP = {
  'ArrowLeft':  'X-', 'ArrowRight': 'X+',
  'ArrowDown':  'Y-', 'ArrowUp':    'Y+',
  'PageDown':   'Z-', 'PageUp':     'Z+',
};

// With soft limits on, grblHAL refuses a jog that would leave the travel (error:15), unless $40
// lets it shorten the jog instead. Without $40 the jog has to end at the limit by itself.
const JOG_LIMIT_SETTINGS = [20, 21, 27, 40, 132];   // read with the travel, see vpReadTravel()

// Where a jog in this direction has to end, in machine coordinates. null when nothing limits it.
// The same calculation as limits_set_work_envelope() in grblHAL
function jogLimit(axis, positive) {
  const n = 'XYZ'.indexOf(axis), set = id => parseFloat(settingsValues[id]) || 0;
  const travel = set(130 + n);
  if (!set(20) || set(40) || !(travel > 0) || wcoR) return null;
  if (!tcHomed || !(tcHomed.all || tcHomed.mask & 1 << n)) return null;
  const pulloff = set(21) & 1 ? set(27) : 0;
  let min = pulloff - travel, max = -pulloff;
  if (set(22) & 8) {   // the origin is at the homing switch
    max = set(23) & 1 << n ? travel - pulloff : 0;
    min = set(23) & 1 << n ? 0 : pulloff - travel;
  }
  return positive ? max - 0.01 : min + 0.01;
}

function isInputFocused() {
  const tag = document.activeElement?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

document.addEventListener('keydown', e => {
  if (!connected || (running && !tcManual())) return;
  if (isInputFocused() || e.altKey || e.metaKey) return;
  const dir = KB_JOG_MAP[e.key];
  if (!dir || controllerBusy() && !tcManual()) return;
  e.preventDefault();
  if (e.repeat || _jogHoldActive || kbHeld.includes(e.key)) return;
  if (e.ctrlKey) {
    cancelKbJog();
    startJog(dir, e.shiftKey);
    return;
  }
  kbFast = e.shiftKey;
  kbJog([...kbHeld.filter(key => KB_JOG_MAP[key][0] !== dir[0]), e.key]);
});

document.addEventListener('keyup', e => {
  if (!kbHeld.includes(e.key)) return;
  e.preventDefault();
  kbJog(kbHeld.filter(key => key !== e.key));
});

// Jogs for these keys, in place of the jog that runs
function kbJog(keys) {
  const jogging = kbHeld.length > 0;
  kbHeld.forEach(key => highlightJogBtn(KB_JOG_MAP[key], false));
  kbHeld = [];
  if (jogging) stopJog();
  if (!keys.length || !jogFar(keys.map(key => KB_JOG_MAP[key]).join(''), kbFast)) return;
  kbHeld = keys;
  kbHeld.forEach(key => highlightJogBtn(KB_JOG_MAP[key], true));
}

function cancelKbJog() { kbJog([]); }

// The browser doesn't report a release that happens in another window, so stop a held jog now
function jogRelease() {
  cancelKbJog();
  jogBtnUp();
}
window.addEventListener('blur', jogRelease);
document.addEventListener('visibilitychange', () => { if (document.hidden) jogRelease(); });

function highlightJogBtn(dir, on) {
  // Map dir to the button text content for visual feedback
  const textMap = { 'X-':'←','X+':'→','Y-':'↓','Y+':'↑','Z-':'Z↓','Z+':'Z↑' };
  const txt = textMap[dir];
  if (!txt) return;
  document.querySelectorAll('.jog-btn').forEach(btn => {
    if (btn.textContent.trim() === txt) {
      btn.style.background = on ? 'var(--accent2)' : '';
      btn.style.color      = on ? '#000' : '';
    }
  });
}
