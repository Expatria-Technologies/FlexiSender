// Signal LEDs on the position tile: the limit switches, the toolsetter and the probe

// Pn: lists the inputs that are on. Its P is the input that grblHAL probes with, and P: tells which
// one that is: 0 probe, 1 toolsetter, 2 second probe. Since build 20261008, grblHAL also reports each
// probe input by itself, as I (probe), J (toolsetter) and K (second probe). A full report has the ones
// that are on. Other reports have them only after a change, a small letter for off, and only with the
// Extended option in $10.
const SIG_OWN_BUILD = 20261008;
let sigInput = 0;                       // the input behind Pn:P
let sigOwn = { I: false, J: false };    // the last state from I and J

// The toolsetter has an input of its own, from PROBES= in $I
function sigHasToolsetter() {
  const probes = (prbNewOpt || []).find(o => o.startsWith('PROBES='));
  return !!probes && !!(parseInt(probes.slice(7)) & 2);
}

// One in five requests is for a full report, or the toolsetter would not be up to date without the Extended option
let sigPolls = 0;
function sigPollByte() {
  sigPolls = (sigPolls + 1) % 5;
  return !sigPolls && prbBuild >= SIG_OWN_BUILD && sigHasToolsetter() ? '\x87' : '\x80';
}

function sigSet(id, name, on) {
  const led = document.getElementById(id), text = name + ': ' + (on === null ? 'not available' : on ? 'on' : 'off');
  if (led.title === text) return;
  led.classList.toggle('on', !!on);
  led.classList.toggle('none', on === null);
  led.title = text;
  led.setAttribute('aria-label', text);
}

function sigOnStatus(parts) {
  const get = key => { const p = parts.find(p => p.startsWith(key + ':')); return p && p.slice(key.length + 1); };
  const pins = get('Pn') || '', full = get('FW') !== undefined, input = parseInt(get('P'));
  if (!isNaN(input)) sigInput = input;
  for (const c of 'IJ') {
    if (pins.includes(c)) sigOwn[c] = true;
    else if (full || pins.includes(c.toLowerCase())) sigOwn[c] = false;
  }
  const active = pins.includes('P');
  for (const a of 'XYZ') sigSet('sigLimit' + a, a + ' limit switch', pins.includes(a));
  sigSet('sigProbe', 'Probe', sigInput === 1 ? sigOwn.I : active);
  sigSet('sigTool', 'Toolsetter', !sigHasToolsetter() ? null : sigInput === 1 ? active : sigOwn.J);
}

function sigOnClose() {
  sigInput = 0; sigOwn = { I: false, J: false };
  for (const a of 'XYZ') sigSet('sigLimit' + a, a + ' limit switch', null);
  sigSet('sigProbe', 'Probe', null);
  sigSet('sigTool', 'Toolsetter', null);
}
