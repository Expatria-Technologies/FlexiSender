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

function startJog(dir) {
  if (!connected || macBusy() || jobRefuses('Jog')) return;
  const f = document.getElementById('jogFeed').value;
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
  setJogging(false);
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
  document.querySelectorAll('.jog-btn[data-dir]').forEach(function(btn) {
    const dir = btn.dataset.dir;

    // ── Click mode ──────────────────────────────────────────────────────
    btn.addEventListener('click', function(e) {
      if (jogHoldMode) return;   // hold mode ignores clicks
      startJog(dir);
    });

    // ── Hold mode — mouse ───────────────────────────────────────────────
    btn.addEventListener('mousedown', function(e) {
      if (!jogHoldMode) return;
      e.preventDefault();
      _jogHoldActive = true;
      startJog(dir);
    });
    btn.addEventListener('mouseup',    function(e) { _jogBtnUp(e); });
    btn.addEventListener('mouseleave', function(e) { _jogBtnUp(e); });

    // ── Hold mode — touch ───────────────────────────────────────────────
    btn.addEventListener('touchstart', function(e) {
      if (!jogHoldMode) return;
      e.preventDefault();
      _jogHoldActive = true;
      startJog(dir);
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

function isInputFocused() {
  const tag = document.activeElement?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA';
}

document.addEventListener('keydown', e => {
  if (!connected || (running && !tcManual())) return;
  if (isInputFocused()) return;
  const dir = KB_JOG_MAP[e.key];
  if (!dir || macBusy()) return;
  e.preventDefault();
  // Don't re-send if already jogging this key (key repeat)
  if (kbJogActive && kbJogKey === e.key) return;
  // If a different key was held, cancel first
  if (kbJogActive) cancelKbJog();

  kbJogActive = true;
  kbJogKey = e.key;
  setJogging(true);

  const f    = document.getElementById('jogFeed').value;
  const axis = dir[0], sign = dir[1] === '+' ? '' : '-';
  // Highlight the corresponding jog button
  highlightJogBtn(dir, true);
  sendCmd('$J=G91 G21 ' + axis + sign + KEYBOARD_JOG_DIST + ' F' + f);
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
