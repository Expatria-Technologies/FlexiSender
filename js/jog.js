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
function jogFeed(axes, fast, quiet) {
  const slider = document.getElementById('jogFeed');
  if (fast) return Math.ceil(Math.hypot(...[...axes].map(a => jogMaxRate[a] || Number(slider.max))));
  if (Number(slider.value) > 0) return slider.value;
  if (!quiet) log('info', 'The jog feed is at zero');
  return null;
}

function startJog(dir, fast) {
  if (!connected || jobRefuses('Jog')) return;
  const f = jogFeed(dir.replace(/[+-]/g, ''), fast);
  if (f === null) return;
  const step = jogStepXY;

  // Diagonal: dir looks like 'X+Y+', 'X-Y+', etc.
  const diagMatch = dir.match(/^(X[+-])(Y[+-])$/);
  if (diagMatch) {
    const xPart = diagMatch[1], yPart = diagMatch[2];
    const xSign = xPart[1] === '+' ? '' : '-';
    const ySign = yPart[1] === '+' ? '' : '-';
    setJogging(true);
    sendCmd('$J=G91 G21 X' + xSign + step + ' Y' + ySign + step + ' F' + f);
    return;
  }

  // Single axis
  const axis = dir[0], sign = dir[1] === '+' ? '' : '-';
  const axisStep = axis === 'Z' ? jogStepZ : jogStepXY;
  setJogging(true);
  sendCmd('$J=G91 G21 ' + axis + sign + axisStep + ' F' + f);
}

function stopJog() {
  if (!_isJogging) return;
  rtSend('\x85');           // jog cancel real-time byte
  sentQueue.forEach(s => { if (s.line.startsWith('$J=')) s.cancelled = true; });
  jogIdleReports = 0;
  setJogging(false);
}

// A jog cancel also drops jogs that grblHAL has not read yet, and those never get an answer.
// Forget them once the machine rests, or every later answer would go to the wrong line.
let jogIdleReports = 0;
function jogOnStatus(state) {
  if (state !== 'Idle') { jogIdleReports = 0; return; }
  if (++jogIdleReports < 2) return;
  while (sentQueue.length && sentQueue[0].cancelled) rxInFlight = Math.max(0, rxInFlight - sentQueue.shift().bytes);
  if (!sentQueue.length && !kbJogActive && !_jogHoldActive) setJogging(false);   // a jog of one step ended by itself
}

// ── Jog Hold / Click mode ─────────────────────────────────────────────────
// CLICK mode (default): each button press sends one step command and completes.
// HOLD mode: mousedown/touchstart starts the jog (full selected distance),
//            mouseup/touchend/mouseleave cancels immediately → travels at most
//            the selected distance, stops instantly on release.

let jogHoldMode = false;
let _jogHoldActive = false;   // true while a hold-mode button is pressed

function setJogHoldMode(on) {
  jogHoldMode = on;
  document.getElementById('jogModeClickLabel').style.color = on ? 'var(--text3)' : 'var(--accent)';
  document.getElementById('jogModeHoldLabel').style.color  = on ? 'var(--accent)' : 'var(--text3)';
  // If switching away from hold while a move is running, cancel it
  if (!on && _jogHoldActive) { _jogHoldActive = false; stopJog(); }
}

function _jogBtnDown(e, dir) {
  if (!jogHoldMode) return;
  e.preventDefault();
  _jogHoldActive = true;
  startJog(dir);
}

function _jogBtnUp(e) {
  if (!jogHoldMode || !_jogHoldActive) return;
  e.preventDefault();
  _jogHoldActive = false;
  stopJog();
}

// Attach click / hold listeners to all jog buttons after DOM is ready
document.addEventListener('DOMContentLoaded', function() {
  // The arrow keys jog again after the slider was dragged, instead of moving the slider
  const slider = document.getElementById('jogFeed');
  slider.addEventListener('pointerup', () => slider.blur());

  document.querySelectorAll('.jog-btn[data-dir]').forEach(function(btn) {
    const dir = btn.dataset.dir;

    // ── Click mode ──────────────────────────────────────────────────────
    btn.addEventListener('click', function(e) {
      if (jogHoldMode) return;   // hold mode ignores clicks
      startJog(dir, e.shiftKey);
    });

    // ── Hold mode — mouse ───────────────────────────────────────────────
    btn.addEventListener('mousedown', function(e) {
      if (!jogHoldMode) return;
      e.preventDefault();
      _jogHoldActive = true;
      startJog(dir, e.shiftKey);
    });
    btn.addEventListener('mouseup',    function(e) { _jogBtnUp(e); });
    btn.addEventListener('mouseleave', function(e) { _jogBtnUp(e); });

    // ── Hold mode — touch ───────────────────────────────────────────────
    btn.addEventListener('touchstart', function(e) {
      if (!jogHoldMode) return;
      e.preventDefault();
      _jogHoldActive = true;
      startJog(dir, e.shiftKey);
    }, { passive: false });
    btn.addEventListener('touchend',    function(e) { if (jogHoldMode) { e.preventDefault(); _jogBtnUp(e); } }, { passive: false });
    btn.addEventListener('touchcancel', function(e) { if (jogHoldMode) { e.preventDefault(); _jogBtnUp(e); } }, { passive: false });
  });
});

// ── Continuous keyboard jogging (IOSender style) ───────────────────────────
// keydown → long-distance jog command (effectively infinite until cancelled)
// keyup   → jog cancel (0x85 real-time byte)
// Only active when console/settings inputs are NOT focused.
const KEYBOARD_JOG_DIST = 100000;  // mm — large enough to never finish naturally
let kbJogActive = false;
let kbJogKey    = null;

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
  if (isInputFocused()) return;
  const dir = KB_JOG_MAP[e.key];
  if (!dir || controllerBusy() && !tcManual()) return;
  e.preventDefault();
  // Don't re-send if already jogging this key (key repeat)
  if (kbJogActive && kbJogKey === e.key) return;
  // If a different key was held, cancel first
  if (kbJogActive) cancelKbJog();

  const axis = dir[0], positive = dir[1] === '+', limit = jogLimit(axis, positive);
  const at = { X: mposX, Y: mposY, Z: mposZ }[axis];
  if (limit !== null && (positive ? at >= limit - 0.02 : at <= limit + 0.02)) {
    if (!e.repeat) log('info', axis + ' is at the end of its travel');
    return;
  }
  const f = jogFeed(axis, e.shiftKey, e.repeat);
  if (f === null) return;

  kbJogActive = true;
  kbJogKey = e.key;
  setJogging(true);

  // Highlight the corresponding jog button
  highlightJogBtn(dir, true);
  sendCmd('$J=' + (limit !== null ? 'G53 G90 G21 ' + axis + limit.toFixed(3)
    : 'G91 G21 ' + axis + (positive ? '' : '-') + KEYBOARD_JOG_DIST) + ' F' + f);
});

document.addEventListener('keyup', e => {
  if (!kbJogActive) return;
  const dir = KB_JOG_MAP[e.key];
  if (!dir || e.key !== kbJogKey) return;
  e.preventDefault();
  cancelKbJog();
});

function cancelKbJog() {
  if (!kbJogActive) return;
  highlightJogBtn(KB_JOG_MAP[kbJogKey], false);
  kbJogActive = false;
  kbJogKey    = null;
  stopJog();
}

// The browser doesn't report a release that happens in another window, so stop a held jog now
function jogRelease() {
  cancelKbJog();
  if (_jogHoldActive) { _jogHoldActive = false; stopJog(); }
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

// Safety net — if the pointer is released anywhere outside the button
// (common on touch screens), still cancel the jog and restore poll rate.
// Note: no global mouseup/touchend stopJog — buttons are now click-to-step,
// so cancelling on release would abort the move. Keyboard jog cancels via keyup.
