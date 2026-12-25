// ═══════════════════════════════════════════════
// CONSOLE
// ═══════════════════════════════════════════════
let conLines=0;
const CON_CLASS={tx:'con-tx',rx:'con-rx',ok:'con-ok',err:'con-err',info:'con-info',alarm:'con-alarm'};
const CON_MARK={tx:'→',rx:'←',ok:'✓',err:'✗',info:'ℹ',alarm:'⚠'};
function log(type,msg) {
  const out=document.getElementById('consoleOut');
  const cls=CON_CLASS[type]||'con-rx';
  const pre=CON_MARK[type]||'·';
  const div=document.createElement('div'); div.className='con-line';
  div.innerHTML='<span class="'+cls+'">'+pre+' '+esc(msg)+'</span>';
  out.appendChild(div);
  if(++conLines>consoleMaxLines){out.removeChild(out.firstChild);conLines--;}
  // Use rAF to scroll — avoids forcing a synchronous layout on every log line
  requestAnimationFrame(() => { out.scrollTop = out.scrollHeight; });
  manualOnLog(type,msg);
}
function esc(s){return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
function clearConsole(){document.getElementById('consoleOut').innerHTML='';conLines=0;}

function sendManual() {
  const inp = document.getElementById('conInput');
  const cmd = inp.value.trim();
  if (!cmd) return;
  const m = manualCmd = { cmd, lines: 0, type: '', text: '', open: true };
  m.done = raw => {
    // grblHAL refuses G-code after an error until it gets an empty line. A manual
    // tool change sends that itself, see tcOnManualAnswer().
    if (raw !== 'ok' && !tcManual()) cmdSend('', null, { quiet: true });
    if (m !== manualCmd) return;
    if (!m.lines) log('ok', 'ok');
    m.open = false;
  };
  if (sendCmd(cmd, m.done)) {   // a refused command stays in the line
    cmdHistory = [cmd, ...cmdHistory.filter(c => c !== cmd)];
    histIdx = -1; inp.value = '';
  }
  updateKbdDisplay();
}

// Keep what the controller answers to the last console command, for the touch keyboard
function manualOnLog(type, msg) {
  const m = manualCmd;
  if (!m || !m.open || type === 'tx') return;
  m.lines++; m.type = type; m.text = msg;
  if (!connected || !sentQueue.some(s => s.done === m.done)) m.open = false;   // answered, refused or reset
  updateKbdDisplay();
}

// Put an earlier command in the console line, to change it or send it again
function conRecall(cmd) {
  document.getElementById('conInput').value = cmd;
  histIdx = -1;
  updateKbdDisplay();
}

function conLogTap(e) {
  const line = e.target.closest('.con-tx');
  if (!line || String(getSelection())) return;   // selecting text to copy
  conRecall(line.textContent.slice(2));
  if (e.pointerType === 'mouse') document.getElementById('conInput').focus();   // by touch, this would open the tablet's keyboard
}

function handleConInput(e) {
  const inp = document.getElementById('conInput');
  if (e.key === 'Enter') { sendManual(); return; }
  if (e.key === 'ArrowUp')   { histIdx = Math.min(histIdx + 1, cmdHistory.length - 1); inp.value = cmdHistory[histIdx] || ''; }
  if (e.key === 'ArrowDown') { histIdx = Math.max(histIdx - 1, -1); inp.value = histIdx >= 0 ? cmdHistory[histIdx] : ''; }
}
