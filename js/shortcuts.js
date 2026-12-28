// ═══════════════════════════════════════════════
// KEYBOARD SHORTCUTS — the same keys as ioSender. The jog keys are in jog.js
// ═══════════════════════════════════════════════
// They press the buttons, so a button that is off stays off
const SHORTCUT_BUTTONS = { 'alt+KeyR': 'btnStart', 'alt+KeyS': 'btnStop', 'ctrl+KeyH': 'btnHome' };

function shortcutFeed(step) {
  const now = ovrTarget.feed ? ovrTarget.feed.value : ovrCurrent.feed;
  const value = Math.min(OVR_MAX, Math.max(OVR_MIN, now + step));
  document.getElementById('ovrFeedSlider').value = value;
  applyOverride('feed', value);
}

// Number keys: 4 and 6 for the jog steps, 2 and 8 for the jog feed, as they are on ioSender's jog panel
function shortcutJogStep(by) {
  ['xy', 'z'].forEach(axes => {
    const steps = [...new Set([...document.querySelectorAll(`.${axes}-step-btn`)].map(b => parseFloat(b.textContent)))].sort((a, b) => a - b);
    const at = steps.indexOf(axes === 'z' ? jogStepZ : jogStepXY);
    (axes === 'z' ? setStepZ : setStepXY)(steps[Math.min(steps.length - 1, Math.max(0, at + by))]);
  });
}

function shortcutJogFeed(by) {
  const slider = document.getElementById('jogFeed');
  slider.value = Math.max(slider.max / 10, Number(slider.value) + by * slider.max / 10);
  jogShowFeed();
}

const SHORTCUT_NUMPAD = {
  Numpad4: () => shortcutJogStep(-1), Numpad6: () => shortcutJogStep(1),
  Numpad2: () => shortcutJogFeed(-1), Numpad8: () => shortcutJogFeed(1),
};

// Returns what the key does, or null. Space is typed into fields, and turns switches on and off
function shortcutFor(e) {
  const ctrl = e.ctrlKey, typing = isInputFocused(), keys = (ctrl ? 'ctrl+' : '') + (e.altKey ? 'alt+' : '') + (e.shiftKey ? 'shift+' : '');
  if (keys + e.code === 'Space') return typing ? null : () => { if (!document.getElementById('btnPause').disabled) pauseJob(); };
  const button = SHORTCUT_BUTTONS[keys + e.code];
  if (button) return () => document.getElementById(button).click();
  if (keys + e.code === 'ctrl+shift+KeyR') return sendReset;
  if (keys + e.code === 'ctrl+KeyU') return unlockAlarm;
  if (!typing && keys === 'ctrl+shift+') {   // Ctrl+Shift+Z is redo in a field
    if (/^Key[XYZ]$/.test(e.code)) return () => zeroAxis(e.code[3]);
    if (e.code === 'Digit0') return zeroAll;
  }
  if (!keys) {
    // F5 stays with the browser: someone who wants to reload the page must not start the machine
    if (/^F[1-8]$/.test(e.key) && e.key !== 'F5') return macCardText(e.key[1] - 1) ? () => macStart(e.key[1] - 1) : null;
    if (!typing && /^\d$/.test(e.key) && SHORTCUT_NUMPAD[e.code]) return SHORTCUT_NUMPAD[e.code];   // not with Num Lock off
  }
  if (!ctrl || e.altKey || e.metaKey) return null;
  const step = e.shiftKey ? 1 : 10;
  if (['Equal', 'NumpadAdd'].includes(e.code) || e.key === '+') return () => shortcutFeed(step);
  if (['Minus', 'NumpadSubtract'].includes(e.code) || e.key === '-') return () => shortcutFeed(-step);
  return null;
}

window.addEventListener('keydown', e => {
  const action = connected && shortcutFor(e);
  if (!action) return;
  e.preventDefault();      // or Ctrl+H opens the browser's history, and Space presses the button with the focus
  e.stopPropagation();
  if (!e.repeat || ['+', '-', '=', '_'].includes(e.key)) action();   // only the feed keys repeat
}, true);
window.addEventListener('keyup', e => { if (e.code === 'Space' && connected && !isInputFocused()) e.preventDefault(); }, true);
