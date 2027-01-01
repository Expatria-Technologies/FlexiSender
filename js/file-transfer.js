// ── File transfer over the open connection ────────────────────────────────────
// Files go to the controller with YMODEM, on the same WebSocket or USB link as
// everything else. While a link session is open it gets all input, and nothing
// else is sent.
const YM_SOH = 0x01, YM_STX = 0x02, YM_EOT = 0x04, YM_CAN = 0x18;
const YM_ACK_CHAR = '\x06', YM_CAN_CHAR = '\x18';

const linkSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function linkSession(job) {
  clearInterval(statusInterval);
  await linkSleep(200);          // lets the last status report arrive
  if (!connected) throw new Error('Not connected');
  if (sentQueue.length) { startPolling(); throw new Error('The controller is busy. Try again in a moment'); }
  link = { buf: '', check: null, fail: '', ymodem: false, urgent: '' };
  try { return await job(); }
  finally {
    const urgent = link.urgent;
    link = null;
    _rxBuf = '';
    if (connected) {
      if (urgent) rtSend(urgent);
      startPolling();
    }
  }
}

function linkInput(text) {
  link.buf += text;
  if (link.check) link.check();
}

function linkFail(reason) {
  if (!link) return;
  link.fail = reason;
  if (link.check) link.check();
}

// Called for real-time commands while a session is open. Only stops matter then
function linkRealtime(char) {
  if (!'!\x19\x18'.includes(char)) return;
  // Inside a YMODEM transfer the controller would take the character as data,
  // so it is sent when the transfer has been cancelled
  if (link.ymodem) link.urgent = ['\x18', '\x19', '!'].find(c => c === char || c === link.urgent);
  else linkSend(char);
  linkFail('Stopped');
}

// Waits until the input matches. Rejects after ms without any input.
// Returns the match, with the text before it in .before
function linkWait(regex, ms) {
  return new Promise((resolve, reject) => {
    const l = link;
    let timer;
    const end = (fn, value) => { clearTimeout(timer); l.check = null; fn(value); };
    const check = () => {
      clearTimeout(timer);
      if (l.fail) { end(reject, new Error(l.fail)); return; }
      const m = regex.exec(l.buf);
      if (m) {
        m.before = l.buf.slice(0, m.index);
        l.buf = l.buf.slice(m.index + m[0].length);
        end(resolve, m);
        return;
      }
      timer = setTimeout(() => end(reject, new Error('The controller did not answer')), ms);
    };
    l.check = check;
    check();
  });
}

// Sends a $ command and returns the text it printed
async function linkCommand(line) {
  if (textProblem(line)) throw new Error(textProblem(line));
  link.buf = '';
  linkSend(line + '\n');
  const m = await linkWait(/(?:^|\n)(ok|error:\d+)\r?\n/, 5000);
  if (m[1] !== 'ok') {
    // grblHAL refuses G-code after an error until it gets an empty line
    link.buf = '';
    linkSend('\n');
    await linkWait(/ok\r?\n/, 2000).catch(() => {});
    throw new Error(m[1]);
  }
  return m.before.replace(/\r/g, '');
}

function ymodemPacket(num, body, size) {
  const p = new Uint8Array(size + 5);
  p[0] = size === 128 ? YM_SOH : YM_STX;
  p[1] = num & 0xFF;
  p[2] = p[1] ^ 0xFF;
  p.set(body, 3);
  let crc = 0;                   // CRC-16/XMODEM over the padded body
  for (let i = 3; i < size + 3; i++) {
    crc ^= p[i] << 8;
    for (let b = 0; b < 8; b++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xFFFF;
  }
  p[size + 3] = crc >> 8;
  p[size + 4] = crc & 0xFF;
  return p;
}

// Sends bytes and returns true when the controller accepted them, false when it wants them again
async function ymodemExchange(bytes, ms) {
  link.buf = '';
  linkSend(bytes);
  const c = (await linkWait(/[\x06\x15\x18]/, ms))[0];
  if (c === YM_CAN_CHAR) throw Object.assign(new Error('The controller could not write the file'), { ended: true });
  if (c === YM_ACK_CHAR) return true;
  // The NAK may be an old one, with the answer to these bytes right behind it
  try { await linkWait(/\x06/, 150); return true; }
  catch(e) { if (link.fail) throw e; return false; }
}

// progress: called with the bytes sent so far
async function ymodemSend(path, data, progress = () => {}) {
  const MAX_TRIES = 6;
  const start = _enc.encode(path + '\0' + data.length);
  if (start.length > 127) throw new Error('The file name is too long');
  // The controller asks for more with a C after the first packet and after the end
  const waitForC = () => linkWait(/C/, 500).catch(e => { if (link.fail) throw e; });
  const retry = async (bytes, ms) => {
    for (let i = 0; i < MAX_TRIES; i++) if (await ymodemExchange(bytes, ms)) return;
    throw new Error('The controller kept rejecting the transfer');
  };
  link.ymodem = true;
  try {
    await retry(ymodemPacket(0, start, 128), 8000);   // opening the file can take a while
    await waitForC();
    let size = 1024, rejected = 0;
    for (let pos = 0, num = 1; pos < data.length;) {
      if (await ymodemExchange(ymodemPacket(num, data.subarray(pos, pos + size), size), 5000)) {
        pos += size; num++; rejected = 0;
        progress(Math.min(pos, data.length));
      } else if (++rejected === MAX_TRIES) throw new Error('The controller kept rejecting the transfer');
      else if (rejected === 2) size = 128;   // older builds have too little buffer for 1024 bytes over a network
    }
    await retry(new Uint8Array([YM_EOT]), 5000);
    await waitForC();
  } catch(e) {
    if (connected && !e.ended) {
      // The controller sends a NAK each second when it waits for a packet, and only then
      // takes a cancel. Outside a transfer the same character would be a soft reset.
      link.fail = '';
      try { await linkWait(/\x15/, 2500); linkSend(new Uint8Array([YM_CAN, YM_CAN])); await linkSleep(100); } catch(_) {}
    }
    throw new Error(`${e.message}. The copy of ${path.slice(1)} on the controller may now be empty, so upload it again.`);
  }
  link.ymodem = false;
}

// Throws when the controller is not free for a routine or a transfer
function prbCheckReady() {
  if (!connected) throw new Error('Not connected');
  if (running || sentQueue.length || settingsLoading() || ttPhase !== 'idle') throw new Error('The controller is busy. Try again in a moment');
  if (prbEl('stateText').textContent !== 'IDLE') throw new Error('The machine must be idle');
}

let prbFileBusy = false;

function prbFileStatus(text, cls, id) {
  const el = prbEl(id);
  el.textContent = text;
  el.className = 'prb-status ' + (cls || '');
}

// Runs one file job at a time, and shows how it ended in the status line with this id.
// quiet: for a job the user did not ask for. It only shows a result that has a text
async function prbFileJob(text, job, statusId, quiet = false) {
  if (controllerBusy()) { prbFileStatus(controllerBusy(), 'err', statusId); return; }
  prbFileBusy = true;
  if (!quiet) prbFileStatus(text, 'run', statusId);
  prbRenderButtons();
  macRender();
  try {
    for (let i = 0; i < 20 && sentQueue.length; i++) await linkSleep(50);   // a command may still be waiting for its ok
    prbCheckReady();
    const result = await linkSession(job);
    if (result) prbFileStatus(result, 'ok', statusId);
  }
  catch(e) {
    const text = codeExplain(e.message);
    prbFileStatus(text, 'err', statusId);
    log(quiet ? 'info' : 'err', ({ macStatus: 'Macros: ', mstStatus: 'Machine settings: ', sdStatus: 'SD card: ', prbStatus: 'Probing: ' }[statusId]) + text);
  }
  prbFileBusy = false;
  prbRenderButtons();
  macRender();
}

// All files on the card, as grblHAL lists them
async function fileList() {
  try { return await linkCommand('$F+'); }
  catch(e) {
    if (!e.message.startsWith('error:')) throw e;
    try { await linkCommand('$FM'); return await linkCommand('$F+'); }   // the card may not be mounted yet
    catch(e2) { throw new Error(`The files on the controller could not be listed: ${e2.message}. Check the SD card.`); }
  }
}

// The files with this extension in the root folder. flash: also those in /littlefs
async function prbReadFolder(ext, flash) {
  const text = await fileList();
  return [...text.matchAll(new RegExp(`^\\[FILE:/?(${flash ? '(?:littlefs/)?' : ''}[^/|]+\\.${ext})\\|SIZE:(\\d+)`, 'gmi'))].map(m => ({ name: m[1], size: +m[2] }));
}

const prbReadText = name => linkCommand('$F<=/' + name);

function prbCheckUpload(instead = 'You can use SAVE A COPY and put the files on the SD card yourself.') {
  if (!prbNewOpt) throw new Error('The firmware options are not known yet. Try again in a moment');
  if (!prbNewOpt.includes('YM')) throw new Error('This firmware cannot receive files, because it was built without YMODEM (SDCARD_ENABLE 2). ' + instead);
}

function fileCheckName(name) {
  if (/[?~!]/.test(name) || name.length > 40) throw new Error(name + ' is not a name that grblHAL accepts');
}

// Uploads one file and checks it. Returns the text as it is on the controller. Dashes, arrows and accents,
// as in the comments of the ATC macros, become plain characters
async function fileUpload(name, text) {
  fileCheckName(name);
  text = text.normalize('NFD').replace(/[^\t\n\r\x20-\x7e]/g, c => TEXT_PLAIN[c] ?? (/\p{M}|\uFEFF/u.test(c) ? '' : c));
  const bad = text.split('\n').findIndex(l => /[^\t\r\x20-\x7e]/.test(l));
  if (bad >= 0) throw new Error(`${name} was not uploaded. Line ${bad + 1} has a character that can't be replaced with a plain one.`);
  if (text && !text.endsWith('\n')) text += '\n';
  await ymodemSend('/' + name, _enc.encode(text));
  if (await prbReadText(name) !== text.replace(/\r/g, '')) throw new Error(name + ' was uploaded, but reads back differently. Upload it again.');
  return text;
}

function fileDownload(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
