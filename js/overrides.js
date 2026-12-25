// ═══════════════════════════════════════════════
// REAL-TIME OVERRIDES
// grblHAL override bytes (sent via rtSend — bypass RX buffer, no \n):
//   Feed:    0x90=reset100  0x91=+10%  0x92=-10%  0x93=+1%  0x94=-1%
//   Rapid:   0x95=reset100  0x96=50%   0x97=25%
//   Spindle: 0x99=reset100  0x9A=+10%  0x9B=-10%  0x9C=+1%  0x9D=-1%
//   Coolant: 0xA0=flood on/off  0xA1=mist on/off
// ═══════════════════════════════════════════════

// Current known controller values (updated from Ov: status field)
let ovrCurrent = { feed: 100, rapid: 100, spindle: 100 };

function updateOvrDisplay(type, value) {
  ovrCurrent[type] = value;
  const sliderMap = { feed: 'ovrFeedSlider', rapid: 'ovrRapidSlider', spindle: 'ovrSpinSlider' };
  const valMap    = { feed: 'ovrFeedVal',    rapid: 'ovrRapidVal',    spindle: 'ovrSpinVal'    };
  const slider = document.getElementById(sliderMap[type]);
  const valEl  = document.getElementById(valMap[type]);
  if (slider) slider.value = value;
  if (valEl)  valEl.textContent = value + '%';
}

function resetOverride(type) {
  if (!connected) return;
  const resetByte = { feed: '\x90', rapid: '\x95', spindle: '\x99' }[type];
  if (!resetByte) return;
  rtSend(resetByte);
  // Optimistically update UI — Ov: in next status will confirm
  updateOvrDisplay(type, 100);
}

// Called by slider oninput — drives the controller from current value to target
// using the minimum set of +10/-10/+1/-1 increment bytes.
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

  // Feed and spindle: use increment bytes to reach target from current controller value.
  // We use the last known controller value (ovrCurrent) as the starting point.
  const incBig  = { feed: '\x91', spindle: '\x9A' }[type]; // +10%
  const decBig  = { feed: '\x92', spindle: '\x9B' }[type]; // -10%
  const incSmall= { feed: '\x93', spindle: '\x9C' }[type]; // +1%
  const decSmall= { feed: '\x94', spindle: '\x9D' }[type]; // -1%

  let current = ovrCurrent[type];
  let delta = target - current;

  // Cap commands to avoid flooding — max 20 bytes per slider move
  let cmds = 0;
  const MAX = 20;

  // Send 10% steps first, then 1% steps
  while (delta >= 10 && cmds < MAX)  { rtSend(incBig);   delta -= 10; current += 10; cmds++; }
  while (delta <= -10 && cmds < MAX) { rtSend(decBig);   delta += 10; current -= 10; cmds++; }
  while (delta >= 1 && cmds < MAX)   { rtSend(incSmall); delta -= 1;  current += 1;  cmds++; }
  while (delta <= -1 && cmds < MAX)  { rtSend(decSmall); delta += 1;  current -= 1;  cmds++; }

  ovrCurrent[type] = current;
}

function setSpindle(mode) {
  if (jobRefuses('Spindle')) return;
  const rpm = parseInt(document.getElementById('spindleRPM').value) || 0;
  if (mode === 'CW')  sendCmd('M3 S' + rpm);
  if (mode === 'CCW') sendCmd('M4 S' + rpm);
  if (mode === 'OFF') sendCmd('M5');
  document.getElementById('btnSpinCW').classList.remove('active','active-off');
  document.getElementById('btnSpinCCW').classList.remove('active','active-off');
  document.getElementById('btnSpinOFF').classList.remove('active','active-off');
  if (mode === 'CW')  document.getElementById('btnSpinCW').classList.add('active');
  if (mode === 'CCW') document.getElementById('btnSpinCCW').classList.add('active');
  if (mode === 'OFF') document.getElementById('btnSpinOFF').classList.add('active-off');
}

// Coolant buttons are overrides too, so they work during a job, a macro, probing and on hold.
// They light up from the A: field of the status report, so they show what is really on.
const COOLANT_STATES = ['IDLE', 'RUN', 'HOLD'];   // grblHAL ignores the bytes in every other state
let coolantOn = { flood: false, mist: false };
let coolantHeld = null;    // what is on during a hold, see coolantOnStatus()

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
  if (state === 'HOLD' && coolantHeld) coolantHeld[type] = !coolantHeld[type];
  log('info', name + (COOLANT_STATES.includes(state) ? ' toggled' : ' not changed. grblHAL ignores the coolant buttons in the state ' + state));
}

function showCoolant(flood, mist) {
  coolantOn = { flood, mist };
  document.getElementById('btnFlood').classList.toggle('active', flood);
  document.getElementById('btnMist').classList.toggle('active', mist);
}

// grblHAL sends A: when something changed, and next to Ov: while anything is on.
// So Ov: without A: means that the coolant is off.
function coolantOnStatus(parts) {
  const on = parts.find(p => p.startsWith('A:'));
  if (on) showCoolant(on.includes('F', 2), on.includes('M', 2));
  else if (parts.some(p => p.startsWith('Ov:'))) showCoolant(false, false);

  // After a hold, grblHAL sets the coolant back to what it was when the current move was read.
  // It reports that at once, so put it back to what was on during the hold.
  if (parts[0].startsWith('Hold')) {
    if (on || !coolantHeld) coolantHeld = { ...coolantOn };
    return;
  }
  if (parts[0] === 'Run' && on && coolantHeld) {
    if (coolantOn.flood !== coolantHeld.flood) rtSend('\xA0');
    if (coolantOn.mist !== coolantHeld.mist) rtSend('\xA1');
  }
  coolantHeld = null;
}
