// ═══════════════════════════════════════════════
// REAL-TIME OVERRIDES
// grblHAL override bytes (sent via rtSend — bypass RX buffer, no \n):
//   Feed:    0x90=reset100  0x91=+10%  0x92=-10%  0x93=+1%  0x94=-1%
//   Rapid:   0x95=reset100  0x96=50%   0x97=25%
//   Spindle: 0x99=reset100  0x9A=+10%  0x9B=-10%  0x9C=+1%  0x9D=-1%
//   Spindle stop on hold: 0x9E
//   Coolant: 0xA0=flood on/off  0xA1=mist on/off
// ═══════════════════════════════════════════════

// Current known controller values (updated from Ov: status field)
let ovrCurrent = { feed: 100, rapid: 100, spindle: 100 };

// Values the user asked for that the controller has not reported yet, by type:
// { value, expected, tries, timer }
let ovrTarget = {};
const OVR_MIN = 10, OVR_MAX = 200;   // grblHAL's limits for feed and spindle
const OVR_BYTES = 12;                // grblHAL queues 15 at most and drops the rest
const OVR_WAIT = 500;                // ms until a report must show the change

function showOverride(type, value) {
  const [slider, text] = { feed: ['ovrFeedSlider', 'ovrFeedVal'], rapid: ['ovrRapidSlider', 'ovrRapidVal'], spindle: ['ovrSpinSlider', 'ovrSpinVal'] }[type];
  document.getElementById(slider).value = value;
  document.getElementById(text).textContent = value + '%';
}

// A value from the controller. While it is on its way to the chosen one, that one stays on show
function updateOvrDisplay(type, value) {
  ovrCurrent[type] = value;
  const want = ovrTarget[type];
  if (!want) showOverride(type, value);
  else if (value === want.expected) { want.tries = 0; ovrStep(type); }
}

function resetOverride(type) {
  if (!connected) return;
  const resetByte = { feed: '\x90', rapid: '\x95', spindle: '\x99' }[type];
  if (!resetByte) return;
  if (ovrTarget[type]) { clearTimeout(ovrTarget[type].timer); delete ovrTarget[type]; }
  rtSend(resetByte);
  showOverride(type, 100);   // the next Ov: confirms it
}

// Sends the next steps towards the chosen value, starting from the reported one
function ovrStep(type) {
  const want = ovrTarget[type];
  clearTimeout(want.timer);
  const delta = want.value - ovrCurrent[type];
  // After three rounds without the expected answer, show what the controller has
  if (!delta || !connected || ++want.tries > 3) {
    delete ovrTarget[type];
    showOverride(type, ovrCurrent[type]);
    return;
  }
  const [tenUp, tenDown, oneUp, oneDown] = { feed: '\x91\x92\x93\x94', spindle: '\x9A\x9B\x9C\x9D' }[type];
  let tens = Math.trunc(delta / 10), ones = delta - tens * 10;
  const steps = (up, down, n) => (n > 0 ? up : down).repeat(Math.abs(n));
  tens = Math.sign(tens) * Math.min(Math.abs(tens), OVR_BYTES);
  ones = Math.sign(ones) * Math.min(Math.abs(ones), OVR_BYTES - Math.abs(tens));
  want.expected = ovrCurrent[type] + tens * 10 + ones;
  [...steps(tenUp, tenDown, tens) + steps(oneUp, oneDown, ones)].forEach(rtSend);
  want.timer = setTimeout(() => { if (ovrTarget[type] === want) ovrStep(type); }, OVR_WAIT);
}

// Called by slider oninput. grblHAL has no byte to set a value, only steps of 10% and 1%
function applyOverride(type, target) {
  // Update display immediately for responsive feel
  const valMap = { feed: 'ovrFeedVal', rapid: 'ovrRapidVal', spindle: 'ovrSpinVal' };
  const valEl  = document.getElementById(valMap[type]);
  if (valEl) valEl.textContent = target + '%';

  if (!connected) return;

  if (type === 'rapid') {
    // Rapid only has three discrete steps: 100, 50, 25
    // Pick the closest and send the matching byte
    const steps = [100, 50, 25];
    const closest = steps.reduce((a, b) => Math.abs(b - target) < Math.abs(a - target) ? b : a);
    const byteMap = { 100: '\x95', 50: '\x96', 25: '\x97' };
    rtSend(byteMap[closest]);
    // Snap slider to the discrete value
    const slider = document.getElementById('ovrRapidSlider');
    if (slider) slider.value = closest;
    if (valEl)  valEl.textContent = closest + '%';
    ovrCurrent.rapid = closest;
    return;
  }

  target = Math.min(OVR_MAX, Math.max(OVR_MIN, target));
  if (ovrTarget[type]) { ovrTarget[type].value = target; ovrTarget[type].tries = 0; return; }
  ovrTarget[type] = { value: target, tries: 0 };
  ovrStep(type);
}

function setSpindle(mode) {
  // On hold, grblHAL can only stop the spindle and start it again as it was. RUN starts it too
  if (connected && !mpgActive && !tcManual() && macState() === 'HOLD:0') {
    if ((mode === 'OFF') === !!spindleOn) { rtSend('\x9E'); log('info', mode === 'OFF' ? 'Spindle stop during the hold' : 'Spindle start during the hold'); }
    return;
  }
  if (jobRefuses('Spindle')) return;
  const rpm = parseInt(document.getElementById('spindleRPM').value) || 0;
  if (mode === 'CW')  sendCmd('M3 S' + rpm);
  if (mode === 'CCW') sendCmd('M4 S' + rpm);
  if (mode === 'OFF') sendCmd('M5');
}

// The spindle buttons light up from the A: field too, whoever turned it on or off
let spindleOn = '';          // 'CW', 'CCW' or ''

// dir: 'CW', 'CCW', '' for off, or null when it is not known
function showSpindle(dir) {
  spindleOn = dir || '';
  document.getElementById('btnSpinCW').classList.toggle('active', dir === 'CW');
  document.getElementById('btnSpinCCW').classList.toggle('active', dir === 'CCW');
  document.getElementById('btnSpinOFF').classList.toggle('active-off', dir === '');
}

// Coolant buttons are overrides too, so they work during a job, a macro, probing and on hold.
// They light up from the A: field of the status report, so they show what is really on.
// After a hold, grblHAL can put the coolant back to what it was. That is left as it is.
const COOLANT_STATES = ['IDLE', 'RUN', 'HOLD'];   // grblHAL ignores the bytes in every other state
let coolantOn = { flood: false, mist: false };

function toggleCoolant(type) {
  if (!connected) { log('err', 'Not connected'); return; }
  const name = type === 'flood' ? 'Flood' : 'Mist';
  if (link) { log('err', 'Files are being transferred. Not sent: ' + name); return; }
  // The Tool state reads G-code instead. The change turned the coolant off without telling the G-code parser,
  // which skips an M8 that it thinks is active, so start from M9
  if (tcManual()) {
    const want = { ...coolantOn, [type]: !coolantOn[type] };
    sendCmd('M9');
    if (want.mist) sendCmd('M7');
    if (want.flood) sendCmd('M8');
    return;
  }
  rtSend(type === 'flood' ? '\xA0' : '\xA1');
  const state = macState().split(':')[0];
  log('info', name + (COOLANT_STATES.includes(state) ? ' toggled' : ' not changed. grblHAL ignores the coolant buttons in the state ' + state));
}

function showCoolant(flood, mist) {
  coolantOn = { flood, mist };
  document.getElementById('btnFlood').classList.toggle('active', flood);
  document.getElementById('btnMist').classList.toggle('active', mist);
}

// grblHAL sends A: when something changed, and next to Ov: while anything is on.
// So Ov: without A: means that everything is off.
function accessoriesOnStatus(parts) {
  const on = parts.find(p => p.startsWith('A:'));
  if (!on && !parts.some(p => p.startsWith('Ov:'))) return;
  const has = c => !!on && on.includes(c, 2);
  showCoolant(has('F'), has('M'));
  showSpindle(has('S') ? 'CW' : has('C') ? 'CCW' : '');
}
