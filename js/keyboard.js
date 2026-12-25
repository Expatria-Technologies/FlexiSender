// ── Touch Keyboard ────────────────────────────────────────────────────────────
// Types into the focused text or number field on any tab. With no field focused,
// it fills the console line, also when the Console module is not on screen.
const KBD_LETTERS = ['QWERTYUIOP', 'ASDFGHJKL$', 'ZXCVBNM'];
const KBD_SYMBOLS = ['[]<>{}:_,+', '%&|!?@\'"~\\', '();^`*$'];
const KBD_FIELD_TYPES = ['text', 'number', 'search', 'url', 'tel', 'password'];
let kbdLower   = false;
let kbdSymbols = false;
const kbdInputModes = new Map();   // field → its own inputmode, while the system keyboard is held back

function kbdIsOpen() { return document.body.classList.contains('kbd-open'); }

function kbdIsField(el) {
  return !!el && !el.readOnly && !el.disabled &&
    (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && KBD_FIELD_TYPES.includes(el.type)));
}

function kbdTarget() { return kbdIsField(document.activeElement) ? document.activeElement : null; }

function kbdConsole() { return document.getElementById('conInput'); }

function kbdLineStart(el) { return el.value.slice(0, el.selectionStart).lastIndexOf('\n') + 1; }

function kbdFieldName(el) {
  if (el.id.startsWith('widget-')) return '$' + el.id.slice(7);
  return (el.labels[0]?.textContent || el.getAttribute('aria-label') || el.placeholder || 'Field').trim();
}

function kbdKey(label, attrs, cls = '', style = '') {
  return `<button class="kbd-key ${cls}" style="${style}" ${attrs}>${esc(label)}</button>`;
}

function kbdAttr(text) { return esc(text).replace(/"/g, '&quot;'); }

function kbdChars(str, cls) { return [...str].map(c => kbdKey(c, `data-char="${kbdAttr(c)}"`, cls)).join(''); }

function kbdRender() {
  const key = kbdKey, chars = kbdChars;
  const rows = (kbdSymbols ? KBD_SYMBOLS : KBD_LETTERS).map(r => kbdLower ? r.toLowerCase() : r);
  document.getElementById('kbdRows').innerHTML = [
    chars(rows[0]) + key('⌫ DEL', 'data-act="backspace"', 'action', 'flex:1.6'),
    chars(rows[1]) + key('↵ SEND', 'data-act="enter"', 'send-key', 'flex:1.6'),
    key(kbdLower ? 'abc' : 'ABC', 'data-act="case" title="Upper or lower case"', 'action', 'flex:1.3;text-transform:none') +
      key(kbdSymbols ? 'LETTERS' : '[ ] < _', 'data-act="symbols" title="Letters or symbols"', 'action', 'flex:1.3') +
      chars(rows[2]) + key('SPC', 'data-char=" "', '', 'flex:2') + chars('#=/'),
  ].map(r => `<div class="kbd-row">${r}</div>`).join('');
  // CLR sits between SEND and DEL, so that a near miss on DEL doesn't send
  document.getElementById('kbdNumpad').innerHTML =
    key('↵ SEND', 'data-act="enter"', 'send-key np-wide') + key('CLR', 'data-act="clear"', 'action') +
    key('⌫', 'data-act="backspace" aria-label="Delete"', 'action np-wide', 'font-size:20px') +
    [['GX', '789'], ['MY', '456'], ['FZ', '123']].map(([words, digits]) => chars(words, 'np-word') + chars(digits)).join('') +
    chars('S', 'np-word') + key('SPC', 'data-char=" "', 'np-word') + chars('0.-');
  updateKbdDisplay();
}

function updateKbdDisplay() {
  if (!kbdIsOpen()) return;
  const el = kbdTarget() || kbdConsole();
  const isConsole = el === kbdConsole();
  let text = el.validity.badInput ? '…' : el.value;   // a half-typed number, such as "-", has no value yet
  if (el.tagName === 'TEXTAREA') text = text.slice(kbdLineStart(el)).split('\n')[0];
  document.getElementById('kbdLine').textContent = kbdFieldName(el) + ' › ' + text;
  document.querySelectorAll('#touchKbdOverlay .send-key').forEach(b => b.textContent = '↵ ' + (isConsole ? 'SEND' : 'ENTER'));

  // The last command's reply, which may be all there is to see of the console
  const m = manualCmd, reply = document.getElementById('kbdReply');
  reply.className = m && m.lines ? CON_CLASS[m.type] : '';
  reply.textContent = !isConsole || !m ? '' : m.cmd + '  ' +
    (m.lines ? CON_MARK[m.type] + ' ' + m.text + (m.lines > 1 ? ' (' + m.lines + ' lines)' : '') : '…');

  // The number pad has the digits, so the console uses their row for earlier commands
  const top = document.getElementById('kbdTop');
  const html = !isConsole ? kbdChars('1234567890-.()')
    : cmdHistory.slice(0, 20).map(c => kbdKey(c, `data-recall="${kbdAttr(c)}"`)).join('') ||
      '<span class="kbd-hint">Commands you send appear here, so you can use them again.</span>';
  top.classList.toggle('recent', isConsole);
  if (top.dataset.html !== html) { top.dataset.html = html; top.innerHTML = html; }
}

function kbdType(char) {
  // execCommand types at the cursor and fires the same input events as a real key,
  // also in number fields, which don't expose their cursor to scripts.
  if (kbdTarget()) document.execCommand('insertText', false, char);
  else kbdConsole().value += char;
}

function kbdBackspace() {
  if (kbdTarget()) document.execCommand('delete');
  else kbdConsole().value = kbdConsole().value.slice(0, -1);
}

function kbdClear() {
  const el = kbdTarget();
  if (!el) { kbdConsole().value = ''; return; }
  if (el.tagName === 'TEXTAREA') {   // only the current line, not the whole script
    const start = kbdLineStart(el);
    const end   = el.value.indexOf('\n', start);
    el.setSelectionRange(start, end < 0 ? el.value.length : end);
    if (el.selectionStart === el.selectionEnd) return;
  } else el.select();
  document.execCommand('delete');
}

function kbdEnter() {
  const el = kbdTarget();
  if (el && el.tagName === 'TEXTAREA') { document.execCommand('insertText', false, '\n'); return; }
  if (el) {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  sendManual();
}

function kbdPress(evt) {
  evt.preventDefault();   // keep the focus in the field, and no second press from the emulated click
  const btn = evt.target.closest('.kbd-key');
  if (!btn || evt.button > 0) return;
  btn.classList.add('pressed');
  setTimeout(() => btn.classList.remove('pressed'), 100);
  const act = btn.dataset.act;
  if (btn.dataset.recall) { conRecall(btn.dataset.recall); return; }
  if      (act === 'close')     { toggleTouchKeyboard(); return; }
  else if (act === 'case')      { kbdLower = !kbdLower; kbdRender(); return; }
  else if (act === 'symbols')   { kbdSymbols = !kbdSymbols; kbdRender(); return; }
  else if (act === 'backspace') kbdBackspace();
  else if (act === 'clear')     kbdClear();
  else if (act === 'enter')     kbdEnter();
  else                          kbdType(btn.dataset.char);
  updateKbdDisplay();
}

// Keep the tablet's own keyboard from opening on top of this one.
function kbdHoldSystemKeyboard(el) {
  if (!kbdIsOpen() || !kbdIsField(el) || kbdInputModes.has(el)) return;
  kbdInputModes.set(el, el.getAttribute('inputmode'));
  el.setAttribute('inputmode', 'none');
}

function toggleTouchKeyboard() {
  const open = document.body.classList.toggle('kbd-open');
  document.getElementById('touchKbdOverlay').classList.toggle('visible', open);
  document.getElementById('btnKeyboard').classList.toggle('active', open);
  if (open) {
    kbdRender();
    kbdHoldSystemKeyboard(kbdTarget());
    kbdTarget()?.scrollIntoView({ block: 'nearest' });
  } else {
    kbdInputModes.forEach((mode, el) => mode === null ? el.removeAttribute('inputmode') : el.setAttribute('inputmode', mode));
    kbdInputModes.clear();
    document.querySelector('.main').scrollTop = 0;
  }
  // The console log changes height with the keyboard; keep its last line in view
  requestAnimationFrame(() => { const out = document.getElementById('consoleOut'); out.scrollTop = out.scrollHeight; });
}

document.getElementById('touchKbdOverlay').addEventListener('touchstart', kbdPress, { passive: false });
document.getElementById('touchKbdOverlay').addEventListener('mousedown', kbdPress);
document.addEventListener('pointerdown', e => kbdHoldSystemKeyboard(e.target), true);
document.addEventListener('focusin', e => { kbdHoldSystemKeyboard(e.target); updateKbdDisplay(); });
document.addEventListener('focusout', () => setTimeout(updateKbdDisplay));
document.addEventListener('input', updateKbdDisplay);
