// ═══════════════════════════════════════════════
// SETTINGS FILE — BACKUP and RESTORE of the controller's settings, as in ioSender
//
// BACKUP writes the same two files as ioSender: settings.txt, and offsets.nc with the
// tool and work offsets. RESTORE reads settings.txt. offsets.nc is a program, opened
// and run like any other.
// ═══════════════════════════════════════════════
const STF_TIMEOUT = 3000;    // ms without an answer
let stfBusy = '';            // what is going on, for controllerBusy()
let stfReply = null;         // takes the answer to the line that was sent, or why there will be none
let stfAnswer = null;        // takes the choice in the notice, or why there will be none
let stfErrors = null;        // error number → text, read at the first error

// ── Talking to the controller ─────────────────────────────────────────────────
// Sends one line and waits. Resolves to { answer: 'ok' | 'error:n' | '' after a timeout, lines }
// Throws when the connection was lost or STOP or RESET was pressed
function stfSend(line) {
  if (!connected) throw new Error('The connection was lost');
  return new Promise((resolve, reject) => {
    const lines = [];
    let timer;
    const end = f => { clearTimeout(timer); stfReply = null; f(); };
    const wait = () => { clearTimeout(timer); timer = setTimeout(() => end(() => resolve({ answer: '', lines })), STF_TIMEOUT); };
    stfReply = { cancel: reason => end(() => reject(new Error(reason))) };
    cmdSend(line, raw => end(() => resolve({ answer: raw, lines })), { quiet: true, onLine: raw => { lines.push(raw); wait(); } });
    wait();
  });
}

// Takes the lines that answer a stfSend(). Returns true if nothing else should see the line
function stfOnLine(raw) {
  const sent = sentQueue[0];
  if (!sent || !sent.onLine || raw === 'ok' || raw.startsWith('error:') || !/^(\$|\[(?!MSG:))/.test(raw)) return false;
  sent.onLine(raw);
  return true;
}

// STOP, RESET or a lost connection: no answer will come
function stfCancel(reason) {
  if (stfReply) stfReply.cancel(reason);
  if (stfBusy && stfAnswer) { const { reject } = stfAnswer; stfAnswer = null; stfHide(); reject(new Error(reason)); }
}

async function stfRead(command) {
  const { answer, lines } = await stfSend(command);
  if (answer !== 'ok') throw new Error(`The controller ${answer ? 'answered ' + answer : "didn't answer"} to ${command}`);
  return lines;
}

// Runs a backup or restore while everything else that sends commands is refused
async function stfRun(what, work) {
  if (!connected) { stfStatus('Not connected'); return; }
  const busy = controllerBusy() || (running ? 'A job is running' : '');
  if (busy) { stfStatus(busy + '. Try again when it is over'); return; }
  stfBusy = `The settings are being ${what}`;
  try {
    // The settings tab reads the settings when it opens, let that finish
    for (let i = 0; settingsLoading() || ttPhase !== 'idle' || sentQueue.length; i++) {
      if (i > 100) throw new Error('The controller is busy');
      await new Promise(r => setTimeout(r, 100));
      if (!connected) throw new Error('The connection was lost');
    }
    await work();
  } catch (e) {
    log('err', `The settings were not completely ${what}: ${e.message}`);
    stfStatus(`Not completely ${what}: ${e.message}`);
  }
  stfBusy = '';
}

function stfStatus(text) { document.getElementById('settingsStatus').textContent = text; }

// ── Notice ────────────────────────────────────────────────────────────────────
// Resolves to true for the first button. no: text of the second button, if there is one
function stfAsk(text, yes, no) {
  document.getElementById('stfText').textContent = text;
  document.getElementById('stfYes').textContent = yes;
  document.getElementById('stfNo').textContent = no || '';
  document.getElementById('stfNo').style.display = no ? '' : 'none';
  document.getElementById('stfNotice').classList.add('show');
  return new Promise((resolve, reject) => { stfAnswer = { resolve, reject }; });
}

function stfChoose(yes) {
  const answer = stfAnswer;
  stfAnswer = null; stfHide();
  if (answer) answer.resolve(yes);
}

function stfHide() { document.getElementById('stfNotice').classList.remove('show'); }

// ── Backup ────────────────────────────────────────────────────────────────────
function stfBackup() {
  return stfRun('backed up', async () => {
    stfStatus('Backing up…');
    const info = stfParseInfo(await stfRead('$I+'));
    const defs = await stfRead('$ES'), values = await stfRead('$+'), startup = await stfRead('$N');
    const params = [...new Set(await stfRead('$#'))];   // the list can come more than once, see offsetsOnLine()
    fileDownload('settings.txt', stfSettingsText(info, defs, values, startup));
    // A second download in the same moment is dropped by some browsers
    await new Promise(r => setTimeout(r, 500));
    fileDownload('offsets.nc', stfOffsetsText(info, params));
    log('info', 'All settings written to settings.txt, and the tool and work offsets to offsets.nc');
    stfStatus('All settings written to settings.txt, offsets to offsets.nc');
  });
}

// lines: the answer to $I+
function stfParseInfo(lines) {
  const info = { version: '', identity: '', options: '', newOptions: '', system: [], axes: controllerAxes, tools: 0 };
  for (const line of lines) {
    const [, key, value] = line.match(/^\[([^:]*):?(.*?)\]?$/) || [];
    if (key === 'VER') { const [version, ...name] = value.split(':'); info.version = version; info.identity = name.join(':'); }
    else if (key === 'OPT') { info.options = value; info.tools = parseInt(value.split(',')[4]) || 0; }
    else if (key === 'NEWOPT') info.newOptions = value;
    else if (key === 'AXS') info.axes = value.split(':')[1].split('');
    else if (key !== undefined && key !== 'SIGNALS') info.system.push(line);
  }
  return info;
}

function stfHeader(info) {
  const d = new Date(), two = n => String(n).padStart(2, '0');
  return ['%', ';', `; ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`, ';',
    '; grblHAL' + (info.identity ? ':' + info.identity : ''), '; ' + info.version];
}

// ioSender runs on Windows, and writes its line ends
function stfJoin(lines) { return lines.map(l => l + '\r\n').join(''); }

// ioSender shows decimal numbers in the format of the setting, such as #####0.000##: a 0 is always
// written, a # only when it isn't zero
function stfDecimal(value, format) {
  const [, always, maybe] = format.match(/\.(0*)(#*)/) || [, '', ''];
  if (!/[0#]/.test(format) || !value.trim() || !Number.isFinite(Number(value))) return value;
  const text = Number(value).toFixed(always.length + maybe.length);
  return maybe ? text.replace(new RegExp(`\\.?0{0,${maybe.length}}$`), '') : text;
}

function stfSettingsText(info, defs, values, startup) {
  const out = [...stfHeader(info), `; [OPT:${info.options}]`];
  if (info.newOptions) out.push(`; [NEWOPT:${info.newOptions}]`);
  out.push(...info.system.map(l => '; ' + l), ';');
  if (info.identity) out.push('$I=' + info.identity);
  out.push(...startup.filter(l => /^\$N\d+=/.test(l)));

  const list = new Map();   // in the order of $ES, then the settings that it doesn't have
  for (const line of defs) {
    if (!line.startsWith('[SETTING:')) continue;
    const [id, , name, , type, format] = line.slice(9, -1).split('|');
    list.set(id, { name, format: type === '6' ? format : '' });
  }
  for (const line of values) {
    const m = line.match(/^\$(\d+)=(.*)$/);
    if (!m) continue;
    if (!list.has(m[1])) list.set(m[1], { name: '', format: '' });
    const s = list.get(m[1]);
    s.value = stfDecimal(m[2], s.format);
  }
  for (const [id, s] of list) {
    if (s.value === undefined) continue;
    if (s.name) out.push(`; ${id} - ${s.name}`);
    out.push(`$${id}=${s.value}`);
  }
  return stfJoin([...out, '%']);
}

// params: the answer to $#. In mm, also when the controller reports inches
function stfOffsetsText(info, params) {
  const words = list => list.split(':')[0].split(',').slice(0, info.axes.length)
    .map((v, i) => info.axes[i] + (Math.round(parseFloat(v) * reportUnit * 1000) / 1000 || 0)).join('');
  const systems = [], fixed = [], tools = [];
  for (const line of params) {
    const [, key, value] = line.match(/^\[([^:]*):(.*)\]$/) || [];
    const wcs = WCS_NAMES.indexOf(key);
    if (wcs >= 0) systems.push(`G90G10L2P${wcs + 1}${words(value)}`);
    else if (key === 'G28' || key === 'G30') fixed.push(`G0G53${words(value)}`, key + '.1');
    else if (key === 'T') { const [tool, offsets] = value.split('|'); tools.push(`G90G10L1P${tool}${words(offsets)}`); }
  }
  const out = [...stfHeader(info), ';'];
  if (info.tools) out.push('; Tools:', ...tools);
  out.push('; Offsets:', ...systems);
  if (fixed.length) out.push(';', '(MSG,WARNING: axes will be moved to the G28 and G30 positions below, ensure the machine is homed or abort!)', 'M0', ...fixed);
  return stfJoin([...out, 'M30', '%']);
}

// ── Restore ───────────────────────────────────────────────────────────────────
async function stfOpen(input) {
  const file = input.files[0];
  if (!file) return;
  const text = await file.text();
  input.value = '';   // so that the same file can be chosen again
  await stfRun('restored', () => stfRestore(file.name, text));
}

// Returns { lines, settings, twice }. lines: % and the $ commands that aren't numbered settings, such as $I= and $N0=
function stfParse(text) {
  const lines = [], settings = new Map(), twice = [];
  for (let line of text.split(/\r\n|\r|\n/)) {
    line = line.trim();
    const eq = line.indexOf('=');
    if (!lines.length && line === '%') lines.push(line);
    else if (line.startsWith('$') && eq > 1) {
      const key = line.slice(1, eq);
      if (!/^\d+$/.test(key)) lines.push(line);
      else if (settings.has(parseInt(key))) twice.push('$' + key);
      else settings.set(parseInt(key), line.slice(eq + 1));
    }
  }
  return { lines, settings, twice };
}

async function stfRestore(name, text) {
  const { lines, settings, twice } = stfParse(text);
  if (!settings.size) { stfAsk('The file does not contain any settings.', 'OK'); stfStatus('Nothing restored'); return; }
  if (twice.length && !await stfAsk(`${name} has more than one value for ${twice.join(', ')}. Continue with the first one?`, 'CONTINUE', 'CANCEL')) { stfStatus('Nothing restored'); return; }

  const known = new Set((await stfRead('$+')).map(l => parseInt(l.slice(1))));
  // Settings that others depend on have to go first: homing ($22)
  const ids = [...settings.keys()].filter(id => known.has(id)).sort((a, b) => (b === 22) - (a === 22));
  const todo = [...lines, ...ids.map(id => `$${id}=${settings.get(id)}`)], ignored = settings.size - ids.length;
  let open = false, saved = 0, refused = 0, stopped = '';
  try {
    for (const [i, line] of todo.entries()) {
      stfStatus(`Restoring ${i + 1} of ${todo.length}…`);
      const bad = textProblem(line), { answer } = bad ? { answer: '' } : await stfSend(line);
      if (answer === 'ok') {
        if (line === '%') open = true; else saved++;
        continue;
      }
      refused++;
      const problem = bad ? `was not sent. ${bad}` : answer ? `returned ${answer}${await stfErrorText(answer)}` : 'got no answer';
      log('err', `${line} ${problem}`);
      if (!await stfAsk(`Setting ${line} ${problem}${bad ? '. Continue' : ', continue'}?`, 'CONTINUE', 'STOP RESTORING')) { stopped = ' before the end'; break; }
    }
    // Between the two % the controller holds back the checks that need all settings
    if (open) {
      if (gcodeLocked) await stfSend('');   // or it refuses the %
      await stfSend('%');
    }
  } catch (e) {
    stopped = ` before the end: ${e.message}`;
  }
  const result = [stopped ? `Restoring ${name} stopped${stopped}. ` : `${name} was restored. `, `${saved} of ${todo.length - open} lines were stored`,
    refused ? `, ${refused} failed` : '', '.', ignored ? ` ${ignored} ${ignored === 1 ? 'setting was' : 'settings were'} ignored, not supported by the controller.` : ''].join('');
  log(stopped || refused ? 'err' : 'info', result);
  stfAsk(result, 'OK');
  stfBusy = '';
  if (connected) loadSettings();
}

async function stfErrorText(answer) {
  if (!stfErrors) {
    stfErrors = {};
    for (const line of (await stfSend('$EE')).lines) {
      const m = line.match(/^\[ERRORCODE:(\d+)\|([^|]*)\|(.*)\]$/);
      if (m) stfErrors[m[1]] = m[3] || m[2];
    }
  }
  const text = stfErrors[answer.slice(6)];
  return text ? ` - "${text}"` : '';
}
