// ═══════════════════════════════════════════════
// CONNECTION LAYER — WebSocket & USB/Serial
// ═══════════════════════════════════════════════
let ws            = null;          // WebSocket instance
let wsTrying      = '';            // address of the last connection attempt
let serialOpening = false;         // the port picker is open, or the port is being opened
let serialPort    = null;          // Web Serial port
let serialWriter  = null;          // WritableStreamDefaultWriter
let serialReader  = null;          // ReadableStreamDefaultReader
let serialAbort   = null;          // AbortController for read loop
let connMode      = 'websocket';   // 'websocket' | 'serial'
let connected     = false;

let jogStepXY = 10, jogStepZ = 1, statusInterval = null;
let _isJogging = false;

// ── Status requests ───────────────────────────────────────────────────────────
// As often as ioSender asks, also while jogging, and with the same command: with automatic
// reports on ($481), grblHAL ignores 0x80 but answers a ? on top of them
const POLL_MS = 200;

function startPolling() {
  clearInterval(statusInterval);
  statusInterval = setInterval(() => { if (connected) { connCheckSilent(); rtSend(sigPollByte()); } }, POLL_MS);
}

// For a check that waits for a second report, so that it doesn't take a whole interval
function pollSoon() {
  setTimeout(() => { if (connected && !link) rtSend('?'); }, 100);
}

let cmdHistory = [], histIdx = -1;
let manualCmd = null;          // last console command, and whether the log shows an answer, see sendManual()
// machineX/Y/Z hold the WORK position (active WCS), which is what the DRO,
// and G0 moves expect. mposX/Y/Z hold machine coords, for the 3D view.
let machineX = 0, machineY = 0, machineZ = 0;
let mposX = 0, mposY = 0, mposZ = 0;
// Last work coordinate offset. Grbl only sends WCO: every few reports (or when
// it changes), so it has to be remembered between status reports.
let wcoX = 0, wcoY = 0, wcoZ = 0;
// Rotation of the active WCS in degrees, about its own zero. WCR: follows WCO: while the WCS
// is rotated, so a WCO: without it means 0. Machine = WCO + work turned by WCR.
let wcoR = 0;

// ── IOSender-style character-counting aggressive buffer ──────────────────────
let RX_BUFFER_SIZE = 128;
let rxInFlight = 0;
const sentQueue = [];
let gcodeLines = [];
let gcodeLineNos = [];         // line number in the file, which also has empty lines
let lineHead = 0;
let running = false, paused = false;
let reportUnit = 1;            // mm per unit in the reports: 25.4 while $13 = 1 (report in inches)
let gcodeLocked = false;       // the last answer was an error, see sendCmd()
let lastAnswer = '';           // 'ok' or 'error:N'
let segmentIndex = 0;

const _enc = new TextEncoder();
function byteLen(s) { return _enc.encode(s).length; }

let connClickedAt = 0;
function toggleConnect() {
  if (Date.now() - connClickedAt < 500) return;   // the second click of a double click
  connClickedAt = Date.now();
  connected ? disconnect() : connect();
}

// ── Top-level connect ─────────────────────────────────────────────────────────
function connect() {
  if (connMode === 'serial') connectSerial();
  else connectWs();
}

function disconnect() {
  if (connMode === 'serial') disconnectSerial();
  else disconnectWs();
}

// ── WebSocket ─────────────────────────────────────────────────────────────────
// The protocol "arduino" makes grblHAL send binary frames. Its text frames can end inside a character of two or more
// bytes, such as a dash in a comment of a macro, and the browser closes the connection on that.
// A server that doesn't know the protocol refuses at once, and is tried again without it
let wsPlainUrl = '';           // address of a server like that
let rxDecoder = new TextDecoder();

function connectWs(plain = false) {
  const url = document.getElementById('wsUrl').value.trim();
  if (!url) return;
  if (ws && ws.readyState === WebSocket.CONNECTING) {
    if (url === wsTrying) return;
    ws.onclose = ws.onerror = null;   // the address was corrected, so give up on the old one
    ws.close();
  }
  wsTrying = url;
  optSaveConnSettings();
  setStatus('connecting');
  if (!plain) log('info', 'Connecting to ' + url + '…');
  plain = plain || url === wsPlainUrl;
  const started = Date.now();
  try {
    ws = plain ? new WebSocket(url) : new WebSocket(url, 'arduino');
    ws.binaryType = 'arraybuffer';
    ws.onopen    = () => { if (plain) wsPlainUrl = url; onOpen(); };
    ws.onmessage = onMessage;
    ws.onclose   = onClose;
    ws.onerror   = () => {
      if (!plain && !connected && Date.now() - started < 3000) { ws.onclose = ws.onerror = null; connectWs(true); return; }
      log('err', 'WebSocket error — check URL and that the controller is reachable');
    };
  } catch(e) { log('err', 'Connection failed: ' + e.message); setStatus('disconnected'); }
}

// Doesn't wait for the other side, which takes a minute when it is gone
function disconnectWs() {
  if (!ws) return;
  ws.onclose = ws.onmessage = ws.onerror = null;
  ws.close();
  onClose();
}

function onMessage(evt) {
  rxFeed(typeof evt.data === 'string' ? evt.data : rxDecoder.decode(evt.data, { stream: true }));
}

// Input from either connection. A file transfer takes all of it while it runs
function rxFeed(text) {
  if (link) { conLinkReceived(text); linkInput(text); return; }
  _rxBuf += text;
  let nl;
  while ((nl = _rxBuf.indexOf('\n')) !== -1) {
    const line = _rxBuf.slice(0, nl).replace(/\r$/, '').trim();
    _rxBuf = _rxBuf.slice(nl + 1);
    if (!line) continue;
    conReceived(line);
    conRaw = line;
    try { parseResponse(line); } finally { conRaw = null; }
  }
}

// ── USB / Serial ──────────────────────────────────────────────────────────────
async function connectSerial() {
  if (!navigator.serial) {
    log('err', 'Web Serial API not supported — use Chrome or Edge');
    return;
  }
  if (serialOpening) return;
  serialOpening = true;
  try {
    setStatus('connecting');
    log('info', 'Opening port picker…');
    serialPort = await navigator.serial.requestPort();
    const baud     = parseInt(document.getElementById('optBaudRate').value)  || 115200;
    const dataBits = parseInt(document.getElementById('optDataBits').value)  || 8;
    const stopBits = parseInt(document.getElementById('optStopBits').value)  || 1;
    const parity   = document.getElementById('optParity').value || 'none';
    await serialPort.open({ baudRate: baud, dataBits, stopBits, parity });

    // Update port label with port info
    const info = serialPort.getInfo();
    const label = info.usbVendorId
      ? `USB ${info.usbVendorId.toString(16).toUpperCase()}:${(info.usbProductId||0).toString(16).toUpperCase()} @ ${baud}`
      : `Serial @ ${baud}`;
    document.getElementById('serialPortLabel').textContent = label;

    serialAbort  = new AbortController();
    serialWriter = serialPort.writable.getWriter();
    serialReader = serialPort.readable.getReader();

    // Kick off async read loop
    serialReadLoop();

    onOpen();
    log('info', `Serial connected — ${baud} baud`);
  } catch(e) {
    if (e.name !== 'NotFoundError') log('err', 'Serial error: ' + e.message);
    setStatus('disconnected');
    serialPort = null; serialWriter = null; serialReader = null;
  }
  serialOpening = false;
}

async function serialReadLoop() {
  try {
    while (true) {
      const { value, done } = await serialReader.read();
      if (done) break;
      // value is Uint8Array — decode and feed into the same rx buffer
      rxFeed(rxDecoder.decode(value, { stream: true }));
    }
  } catch(e) {
    if (e.name !== 'AbortError') log('err', 'Serial read error: ' + e.message);
  } finally {
    // Port closed or error — trigger disconnect cleanup
    if (connected) onClose();
  }
}

async function disconnectSerial() {
  try {
    if (serialReader) { await serialReader.cancel(); serialReader.releaseLock(); serialReader = null; }
    if (serialWriter) { serialWriter.releaseLock(); serialWriter = null; }
    if (serialPort)   { await serialPort.close(); serialPort = null; }
  } catch(e) { /* ignore close errors */ }
  document.getElementById('serialPortLabel').textContent = 'No port selected';
  onClose();
}

// ── Shared open / close handlers ─────────────────────────────────────────────
function onOpen() {
  connected = true;
  rxInFlight = 0;
  sentQueue.length = 0;
  wcsTable = {}; wcsStale = true; wmReset();
  settingsOnOpen();
  _rxBuf = '';
  setStatus('connected');
  log('info', connMode === 'serial' ? 'Serial connected' : 'WebSocket connected');
  document.getElementById('connectBtn').textContent = 'DISCONNECT';
  startPolling();
  connAsk();
  const fb = document.getElementById('limitsFrameBtn');
  if (fb && progLimits) fb.disabled = false;
}

// ── After connecting ──────────────────────────────────────────────────────────
// Connecting never resets the controller, which may be in the middle of a program. It asks for a
// full report, and reads the setup once the controller rests: it reads no commands while a program
// runs from its card, and answers late while it moves.
let connStep = '';             // 'wait' for the controller to rest, 'read' while the setup is read, '' when done
let connResting = 0;           // reports in a row that say so
let connAsked = 0;             // time of the first status request since the last report

function connAsk() {
  connStep = 'wait'; connResting = 0;
  rtSend('\x87');
}

// Called with each status request. Counting from the request also works in a hidden page, where timers run late
function connCheckSilent() {
  if (link || mpgActive) { connAsked = 0; return; }   // no reports during a file transfer, or perhaps only to the pendant
  // By default grblHAL doesn't answer while it homes ($10, Enable when homing)
  if (macState() === 'HOME' || (sentQueue.length && /^\$H/i.test(sentQueue[0].line))) { connAsked = 0; return; }
  if (!connAsked) connAsked = Date.now();
  else if (Date.now() - connAsked > CONN_SILENT_MS) connShowSilent(true);
}

const CONN_SILENT_MS = 5000;
function connShowSilent(on) {
  const list = document.getElementById('connSilent').classList;
  if (list.contains('show') === on) return;
  list.toggle('show', on);
  if (on) log('err', 'The controller has stopped answering');
  else if (connected) log('info', 'The controller answers again');
}

function connOnStatus(parts) {
  if (connStep !== 'wait' || parts.some(p => p.startsWith('FW:'))) return;   // a full report leaves out the SD file
  const rests = /^(Idle|Alarm|Check)/.test(parts[0]) && !macSdActive;
  connResting = rests ? connResting + 1 : 0;
  if (connResting === 1 && !sentQueue.length) rtSend('\x85');   // drops half a line that a lost connection left behind
  if (connResting < 2 || sentQueue.length || link) return;
  connStep = 'read';
  cmdSend('', () => {}, { quiet: true });   // after an error, grblHAL refuses G-code until an empty line
  cmdSend('$I+', async () => {
    vpReadTravel();
    await tcReadSetup();
    connStep = '';
    settingsOnReady();
  });
}

// While a pendant is in control (MPG mode), grblHAL reads no commands from this connection. Over the network
// and native USB it still acts on real-time characters. A serial port (UART) is switched off completely
let mpgActive = false;

function mpgSet(on) {
  if (on === mpgActive) return;
  mpgActive = on;
  sentQueue.length = 0; rxInFlight = 0;   // grblHAL emptied its buffer
  document.getElementById('mpgNotice').classList.toggle('show', on);
  if (connected) log('info', on ? 'A pendant has taken control' : 'The pendant has given control back');
  updateRunButtons();
}

function onClose() {
  if (running) log('alarm', 'The connection was lost during the job. The controller finishes the lines it already has, and leaves the spindle and coolant on.');
  connected = false;
  rxDecoder = new TextDecoder();
  conJobClear(); conPlanner = 0;
  connStep = ''; connAsked = 0; connShowSilent(false);
  setStatus('disconnected');
  setMachineState('Offline');
  codeOnState('Offline');
  log('info', 'Disconnected');
  document.getElementById('connectBtn').textContent = 'CONNECT';
  clearInterval(statusInterval);
  running = false; paused = false; stopping = false; gcodeLocked = false; lastAnswer = '';
  rxInFlight = 0; sentQueue.length = 0;
  stfCancel('The connection was lost');
  showCoolant(false, false); showSpindle(null);
  progMsgClose();
  mpgSet(false); cycleStartPin = null;
  ovrTarget = {}; jobErrorClose(); jobErrorStep = '';
  tcClear();
  tcSetup = { mode: null, options: 0, atc: false }; tcHomed = null; tcHasReference = false; tcReading = false; tcSdStopped = 0; ttNoList = false;
  showHomed(); showTool(false); ttEmptyReset(); tpClear();
  updateRunButtons();
  const fb = document.getElementById('limitsFrameBtn');
  if (fb) fb.disabled = true;
  probeOnClose();
  sigOnClose();
  keepOnClose();
  mstOnClose();
  vpTravel = null; vpRenderNote();
  slMode = null; slRender();
  wakeSync();
}

// Receive buffer shared by both WS and Serial paths
let _rxBuf = '';
let link = null;               // open file transfer session, see linkSession()
let macRun = null;             // { slot, title, ended, idle, reason } while a macro runs, see macStart()
let macSdActive = false;       // the controller is reading a file from the card, so it drops every command

// ── Characters that grblHAL takes as commands ─────────────────────────────────
// Bytes 0x80 to 0xBF and control characters are real-time commands wherever they are, also in a comment
// or a setting. In UTF-8, every character beyond plain ASCII has such bytes: ß has a soft e-stop, € a feed hold.
// Lines of text go through here. The real-time commands of rtSend() and the YMODEM packets don't
const TEXT_PLAIN = { 'ß': 'ss', 'æ': 'ae', 'Æ': 'AE', 'ø': 'o', 'Ø': 'O', 'œ': 'oe', 'Œ': 'OE', 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', 'ı': 'i',
  '×': 'x', '€': 'EUR', '°': 'deg', 'µ': 'u', 'μ': 'u', '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '−': '-', '…': '...', '\u00A0': ' ',
  '→': '->', '←': '<-', '─': '-', '│': '|', '≥': '>=', '≤': '<=', '±': '+/-' };

// Not for $ commands, where another character would be another password or file name. See textProblem()
// In a comment, ! ? and ~ go too. Outside one they are what the user typed: a hold, a report or a cycle start
function textPlain(line) {
  if (/^\s*[$[]/.test(line)) return line;
  return line.normalize('NFD').replace(/[^\x20-\x7E]/g, c => TEXT_PLAIN[c] || '')
    .replace(/\(.*?\)|;.*/g, note => note.replace(/[!?~]/g, ''));
}

// Why a line can't be sent, or ''. With legacy real-time commands on ($39, RT+), grblHAL also acts on ! ? and ~ in a $ command
function textProblem(line) {
  if (!/^\s*[$[]/.test(line)) return '';
  if (/[^\x20-\x7E]/.test(line)) return 'Only plain letters, digits and symbols can be sent, no accents or special characters';
  if (/[!?~]/.test(line) && !(prbNewOpt && prbNewOpt.includes('RT-'))) return 'The controller takes ! ? and ~ as commands here. Turn off $39 (legacy RT commands) first';
  return '';
}

// ── Send helpers ──────────────────────────────────────────────────────────────

// rtSend: real-time byte(s) — no newline, not tracked in byte counter
function rtSend(char) {
  if (link) { linkRealtime(char); return; }
  // Commands from 0x80 up are one byte. As text they would get a second one (UTF-8), and while a $ command
  // runs, grblHAL keeps that byte and puts it in front of the next line
  const code = char.charCodeAt(0);
  linkSend(code < 0x80 ? char : Uint8Array.of(code));
}

// linkSend: text or bytes, straight to the open connection
function linkSend(data) {
  if (connMode === 'serial') {
    if (!serialWriter) return;
    serialWriter.write(typeof data === 'string' ? _enc.encode(data) : data).catch(() => {});
  } else {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(data);
  }
  conSent(data);
}

// cmdSend: tracked G-code / $ command, terminated with \n
// done: optional, called with the 'ok' or 'error:N' that answers this line
// tag: optional, { job } for a program line, { quiet } to keep errors out of the
// console, { note } for the comment on a tool change line, { at } for its index in gcodeLines
function cmdSend(line, done, tag) {
  if (link) { log('err', controllerBusy() + '. Not sent: ' + line); return; }
  const problem = textProblem(line);
  if (problem) {
    log('err', problem + '. Not sent: ' + line);
    if (done) setTimeout(() => done('error: ' + problem));   // the sender waits for an answer
    return;
  }
  line = textPlain(line);
  const frame = line + '\n';
  const bytes = byteLen(frame);
  if (connMode === 'serial') {
    if (!serialWriter) return;
    serialWriter.write(new TextEncoder().encode(frame)).catch(() => {});
  } else {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(frame);
  }
  conSent(frame);
  rxInFlight += bytes;
  if (/G10/i.test(line)) wcsStale = true;
  const sent = { line, bytes, done, ...tag };
  sentQueue.push(sent);
  tcOnSent(sent);
}

// ── Response parser ───────────────────────────────────────────────────────────
function parseResponse(raw) {
  if (raw.includes(' in SD file at line ')) tcSdJob = false;   // the program ends on an error
  if (raw.startsWith('$13=')) reportSetUnit(raw.slice(4));
  if (macRun && macOnLine(raw)) return;

  // grblHAL shows a startup line ($N0) that it has run as >G65P200:ok. When the line starts a macro there is
  // no ok, and the next status report or message ends up behind the colon
  const startup = raw.match(/^(>.*?):(<.*>|\[[A-Z]+:.*\])$/);
  if (startup) { log('info', startup[1]); parseResponse(startup[2]); return; }

  // Status report — real-time push, not tied to any sent command
  if (raw.startsWith('<') && raw.endsWith('>')) { parseStatus(raw.slice(1, -1)); return; }

  if (offsetsOnLine(raw) || stfOnLine(raw) || placeOnLine(raw)) return;

  // ok / error answers the oldest entry in sentQueue and frees its bytes
  const answer = raw === 'ok' || raw.startsWith('error:');
  const sent = answer ? sentQueue.shift() : undefined;
  const repeated = raw === lastAnswer;   // after an error, grblHAL gives the lines it already has the same one
  if (answer) { gcodeLocked = raw !== 'ok'; lastAnswer = raw; }
  if (sent) rxInFlight = Math.max(0, rxInFlight - sent.bytes);
  const hasOwner = !!(sent && sent.done);   // the sender of the line wants this answer

  // Settings engine gets first look at every line during load phases
  if (!hasOwner && esPhase !== 'idle' && settingsIntercept(raw)) return;

  // Tool table accumulator — must run BEFORE the generic ok handler so it
  // can catch the terminating 'ok' that closes the $TTLIST response stream.
  if (!hasOwner && ttPhase === 'loading' && toolTableIntercept(raw)) return;

  if (answer) {
    if (raw !== 'ok') {
      if (!(sent && sent.quiet)) log('err', (repeated ? raw : codeExplain(raw)) + (sent ? '  ← "' + sent.line + '"' : ''));
      // During a manual tool change no job lines are in flight, so an error
      // comes from a jog, a touch-off or a typed command. The job survives it.
      if (running && !tcManual() && !(sent && sent.quiet)) {
        running = false; updateRunButtons();
        log('alarm', 'Stream halted on error. Fix G-code and restart.');
        jobErrorStep = 'wait';
        if (!(tcGate && sent === tcGate.sent)) jobErrorShow(raw, sent);   // a failed M6 has its own panel
      }
    } else if (sent) settingOnStored(sent.line);
    if (sent && sent.job) conJobOnAnswer(raw);
    if (sent && sent.at !== undefined) jobLast = sent.at;
    if (sent && sent.done) sent.done(raw);
    tcOnAnswer(sent, raw);
    jobErrorOnAnswer();
    pumpQueue();
    return;
  }

  // $N=value lines arriving outside of load phase (e.g. user typed $$)
  if (tryInterceptValue(raw)) { log('rx', raw); return; }

  // [AXS:3:XYZ] from $I+ — update axis list for axis mask widgets
  if (raw.startsWith('[AXS:')) {
    const m = raw.match(/\[AXS:\d+:([A-Z]+)\]/);
    if (m) { controllerAxes = m[1].split(''); log('info', 'Axes: ' + controllerAxes.join(',')); }
    log('info', raw); return;
  }

  if (raw.startsWith('ALARM:')) {
    codeOnAlarm(raw);
    setMachineState('ALARM');
    running = false; paused = false; jobErrorStep = '';
    conJobClear();
    tcOnAlarm(raw);
    updateRunButtons();
    probeAbort(raw);
    return;
  }

  if (raw.startsWith('[')) probeOnMessage(raw);
  if (raw.startsWith('[MSG:')) { progMsgOnMessage(raw.slice(5).replace(/\]$/, '')); tcOnMessage(raw.slice(5).replace(/\]$/, '')); }

  // [OPT:V,15,128] — parse actual RX buffer size from build info
  if (raw.startsWith('[OPT:')) {
    const m = raw.match(/\[OPT:[^,]*,(\d+),(\d+)/);
    if (m) {
      const reportedRx = parseInt(m[2]);
      if (reportedRx > 0) {
        RX_BUFFER_SIZE = reportedRx;
        log('info', 'RX buffer: ' + RX_BUFFER_SIZE + ' bytes  planner blocks: ' + m[1]);
      }
    }
    log('info', raw); return;
  }

  // Welcome message: the controller has reset, which puts it back in G54 without
  // reporting it. 0x87 asks for a full status report, including WCS: and WCO:.
  if (raw.startsWith('Grbl')) { wcsStale = true; conJobClear(); jobEnding = false; jobErrorStep = ''; rtSend('\x87'); tcOnReset('The controller was reset.'); }

  if (raw.startsWith('[') || raw.startsWith('Grbl') || raw.startsWith('GrblHAL') || raw.startsWith('>')) {
    log('info', raw); return;
  }
  log('rx', raw);
}

// When a stored offset can't be read, for example after a firmware update, grblHAL sets it to zero and ends the
// list of $# early with error:7. That is not the answer, an ok still follows. The next $# gets past that
// offset, so it is sent again, for each offset at most once. Returns true if nothing else should see the line
const OFFSETS_STORED = [...WCS_NAMES, 'G28', 'G30', 'G92'];

function offsetsOnLine(raw) {
  const sent = sentQueue[0];
  if (!sent || sent.line.trim() !== '$#') return false;
  const listed = raw.match(/^\[(G[\d.]+):/);
  if (listed) sent.listed = listed[1];
  if (raw === 'error:7') {
    sent.failed = OFFSETS_STORED[OFFSETS_STORED.indexOf(sent.listed) + 1];
    log('err', `The controller could not read the stored offset of ${sent.failed}, and has set it to zero`);
    return true;
  }
  if (raw !== 'ok' || !sent.failed) return false;
  sentQueue.shift();
  rxInFlight = Math.max(0, rxInFlight - sent.bytes);
  gcodeLocked = false; lastAnswer = raw;
  const { line, bytes, done, listed: last, failed, ...tag } = sent;
  tag.again = (tag.again || 0) + 1;
  if (tag.again <= OFFSETS_STORED.length) cmdSend(line, done, tag);
  else if (done) done('error:7');
  return true;
}

function parseStatus(s) {
  const parts = s.split('|');
  connAsked = 0; connShowSilent(false);
  setMachineState(parts[0]);
  codeOnState(parts[0]);
  if (/^(Idle|Alarm)/.test(parts[0])) stopEnded();
  conJobOnStatus(parts);
  jogOnStatus(parts[0]);
  jobOnState(parts[0]);
  const mpg = parts.find(p => p.startsWith('MPG:'));
  if (mpg) mpgSet(mpg === 'MPG:1');
  let posKey = null, posVals = null;
  for (let i = 1; i < parts.length; i++) {
    const colon = parts[i].indexOf(':');
    if (colon === -1) continue;
    const key = parts[i].slice(0, colon);
    const vals = parts[i].slice(colon + 1).split(',');
    if (key === 'MPos' || key === 'WPos') {
      // Applied after the loop, because WCO: can come later in the same report
      posKey = key; posVals = vals;
    }
    if (key === 'WCO') {
      const [x, y, z] = vals.map(v => (parseFloat(v) || 0) * reportUnit);
      const wcr = parts.find(p => p.startsWith('WCR:')), r = wcr ? parseFloat(wcr.slice(4)) || 0 : 0;
      if (x !== wcoX || y !== wcoY || z !== wcoZ || r !== wcoR) wcsStale = true;
      wcoX = x; wcoY = y; wcoZ = z || 0; wcoR = r;
    }
    if (key === 'FS' || key === 'F') {
      document.getElementById('feedVal').textContent = +((vals[0] || 0) * reportUnit).toFixed(1) + ' mm/m';
      document.getElementById('spindleVal').textContent = (vals[1] || 0) + ' RPM';
    }
    if (key === 'T') {
      const tn = parseInt(vals[0]);
      if (!isNaN(tn) && tn !== currentToolNumber) {
        currentToolNumber = tn;
        if (ttEntries.length) renderToolTable();
      }
      showTool(true);
    }
    // A macro's line numbers mean nothing to the toolpath, and sdOnStatus() reads those of an SD card file.
    // At rest, grblHAL still reports the last one, also that of a startup macro
    if (key === 'Ln' && !macRun && !sdRun && (running || jobEnding || parts[0] !== 'Idle')) {
      const ln = parseInt(vals[0]);
      if (tcSkipLine(ln)) continue;
      segmentIndex = ln;
      updateExecutedPath(segmentIndex);
    }
    // Bf: is ignored on purpose. It is already out of date when it arrives, so it must never adjust rxInFlight
    if (key === 'Ov') {
      // Ov:feed,rapid,spindle  — actual values from controller, update sliders
      const feed = parseInt(vals[0]), rapid = parseInt(vals[1]), spin = parseInt(vals[2]);
      if (!isNaN(feed))  updateOvrDisplay('feed',    feed);
      if (!isNaN(rapid)) updateOvrDisplay('rapid',   rapid);
      if (!isNaN(spin))  updateOvrDisplay('spindle', spin);
    }
    if (key === 'Ct') {
      const ct = parseInt(vals[0]);
      if (!isNaN(ct) && ct !== currentToolNumber) {
        currentToolNumber = ct;
        if (document.getElementById('tabpanel-tooltable').classList.contains('active')) {
          renderToolTableRows();
        }
        renderModTT();
      }
      showTool(true);
    }
    if (key === 'WCS') {
      const wcs = vals[0] && vals[0].toUpperCase();
      if (WCS_NAMES.includes(wcs)) { wcsActive = wcs; wcsShow(wcs); }
    }
  }
  if (posKey) updatePosition(posKey, posVals);
  accessoriesOnStatus(parts);
  jobErrorRender();
  placeOnStatus();
  macOnStatus(parts);
  mstOnStatus();
  probeOnStatus(parts);
  sigOnStatus(parts);
  keepOnStatus(parts);
  tcOnStatus(parts);
  sdOnStatus(parts);
  tpRender();
  slOnStatus();
  connOnStatus(parts);
  jobOnCycleStart(parts);
  document.getElementById('vpStats').innerHTML =
    `X: ${machineX.toFixed(3)}&nbsp;&nbsp;Y: ${machineY.toFixed(3)}&nbsp;&nbsp;Z: ${machineZ.toFixed(3)}<br>` +
    `RX: ${rxInFlight}/${RX_BUFFER_SIZE}B&nbsp;&nbsp;QUEUE: ${sentQueue.length}`;
  wakeSync();
}

// $13 = 1 makes grblHAL report positions, offsets and feed rates in inches. Everything here is in mm
function reportSetUnit(value) {
  const unit = parseInt(value) ? 25.4 : 1;
  if (unit === reportUnit) return;
  reportUnit = unit;
  wcsStale = true;
  rtSend('\x87');   // the offsets were read in the other unit
}

// Rounded first, so that a tiny negative value doesn't show as -0.000
function fmtPos(v) { return (Math.round(v * 1000) / 1000 || 0).toFixed(3); }

// Grbl reports either MPos or WPos depending on $10. Work = Machine - WCO, turned back by WCR.
function updatePosition(key, vals) {
  const [x, y, z] = vals.map(v => (parseFloat(v) || 0) * reportUnit);
  if (key === 'MPos') {
    mposX = x; mposY = y; mposZ = z;
    ({ x: machineX, y: machineY } = gcRotate(x - wcoX, y - wcoY, -wcoR)); machineZ = z - wcoZ;
  } else {
    machineX = x; machineY = y; machineZ = z;
    const at = gcRotate(x, y, wcoR);
    mposX = at.x + wcoX; mposY = at.y + wcoY; mposZ = z + wcoZ;
  }
  document.getElementById('droX').textContent = fmtPos(machineX);
  document.getElementById('droY').textContent = fmtPos(machineY);
  document.getElementById('droZ').textContent = fmtPos(machineZ);
  const mxEl=document.getElementById('droMX'); if(mxEl) mxEl.textContent='M: '+fmtPos(mposX);
  const myEl=document.getElementById('droMY'); if(myEl) myEl.textContent='M: '+fmtPos(mposY);
  const mzEl=document.getElementById('droMZ'); if(mzEl) mzEl.textContent='M: '+fmtPos(mposZ);
}

function setMachineState(s) {
  const badge = document.getElementById('stateBadge');
  badge.className = 'state-badge';
  const sl = s.toLowerCase().split(':')[0];
  if (['idle','run','hold','alarm','jog','home','door','check','sleep','tool'].includes(sl)) badge.classList.add(sl);
  document.getElementById('stateText').textContent = s.toUpperCase();
}

function setStatus(s) {
  document.getElementById('statusDot').className = 'status-dot ' + s;
  document.getElementById('statusText').textContent = s.toUpperCase();
}
