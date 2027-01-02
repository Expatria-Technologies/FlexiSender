// ═══════════════════════════════════════════════
// HEIGHT MAP — probes a surface on a grid, like ioSender's height map
// ═══════════════════════════════════════════════
// The page is part of the PROBING tab and uses its feeds and distances. It needs no scripts on the
// controller: every move is sent from here, so that it can pause between the points.
// height-map-apply.js adds the map to the program.
//
// A map is { xMin, xMax, yMin, yMax, nx, ny, z, wcs, zero }, in mm and in the work coordinates of wcs.
// z has the heights column by column: z[i * ny + j] is at the i-th X and j-th Y. zero is the machine
// position of the work zero while probing. A map from a file has no wcs and zero.
const HM_MAX_POINTS = 10000;
const HM_BACKOFF = 1;        // mm between the fast and the slow touch, or the Z clearance if that is less

let hmMap = null;            // the last complete map
let hmRun = null;            // { map, next }: the map being probed. next() goes on after a pause
let hmOptions = { lock: true, pause: false, zero: false };
let hmProgram = null;        // { text, name, size } of the open program as it was loaded
let hmApplied = null;        // the map that is in the program now
let hmOpening = false;       // the program is being replaced by its own changed version
let hmCycleStart = false;    // the cycle start input was on in the last report

function hmLoadState() {
  try { Object.assign(hmOptions, JSON.parse(localStorage.getItem('fs-heightmap-options') || '{}')); } catch(_) {}
  try { const m = JSON.parse(localStorage.getItem('fs-heightmap')); if (m) hmMap = hmCheck(m); } catch(_) {}
  prbEl('hmArea').innerHTML = ['hmx', 'hmy', 'hmw', 'hmh'].map(k => prbInput(k, PRB_HINTS[k].label)).join('');
  prbEl('hmGrid').innerHTML = ['hmgx', 'hmgy'].map(k => prbInput(k, PRB_HINTS[k].label)).join('');
  for (const [id, key] of [['hmLock', 'lock'], ['hmPause', 'pause'], ['hmZero', 'zero']]) prbEl(id).checked = hmOptions[key];
  new ResizeObserver(hmDraw).observe(prbEl('hmView'));
}

function hmKeep(map) {
  hmMap = map;
  try { localStorage.setItem('fs-heightmap', JSON.stringify(map)); } catch(_) {}
}

// Throws if the values can't be a map
function hmCheck(m) {
  const numbers = [m.xMin, m.xMax, m.yMin, m.yMax, ...m.z];
  if (!numbers.every(Number.isFinite) || !(m.xMax > m.xMin) || !(m.yMax > m.yMin) || !(m.nx >= 2) || !(m.ny >= 2) || m.z.length !== m.nx * m.ny)
    throw new Error('The height map is not complete');
  return m;
}

// ── Settings ──────────────────────────────────────────────────────────────────
function hmSetOption(key, on) {
  hmOptions[key] = on;
  try { localStorage.setItem('fs-heightmap-options', JSON.stringify(hmOptions)); } catch(_) {}
  if (key === 'lock' && on) prbPutValue('hmgy', prbValues.hmgx);
  hmRender();
}

function hmOnInput(key) {
  if (hmOptions.lock && key === 'hmgx') prbPutValue('hmgy', prbValues.hmgx);
  if (hmOptions.lock && key === 'hmgy') prbPutValue('hmgx', prbValues.hmgy);
  hmRender();
}

function hmFromLimits() {
  const l = progLimits, name = wmProgramNames()[0];
  if (!l || !l.hasX || !l.hasY) { prbStatus('The program has no X and Y moves', 'err'); return; }
  if (connected && name && wcsActive && name !== wcsActive) { prbStatus(`The program runs in ${name}. Select it as the WCS first.`, 'err'); return; }
  const put = (key, v) => prbPutValue(key, +v.toFixed(3));
  put('hmx', l.xMin); put('hmy', l.yMin);
  put('hmw', l.xMax - l.xMin); put('hmh', l.yMax - l.yMin);
  prbStatus('');
  hmRender();
}

// An empty map from the fields. The grid is made a little finer where it doesn't fit the area
function hmPlan(quiet) {
  const read = quiet ? (key, check) => { const v = parseFloat(prbValues[key]); if (!prbInRange(v, check)) throw new Error(); return v; }
    : (key, check) => prbNumber(key, check, PRB_HINTS[key].label);
  const x = read('hmx'), y = read('hmy'), w = read('hmw', 'pos'), h = read('hmh', 'pos'), gx = read('hmgx', 'pos'), gy = read('hmgy', 'pos');
  const cells = (size, grid) => Math.max(1, Math.ceil(size / grid - 0.01));   // a typed 13.333 fits 40 mm three times
  const nx = cells(w, gx) + 1, ny = cells(h, gy) + 1;
  if (nx * ny > HM_MAX_POINTS) throw new Error(`That is ${nx * ny} points. Use a larger grid size`);
  return { xMin: x, xMax: x + w, yMin: y, yMax: y + h, nx, ny, z: [] };
}

function hmPoint(map, i, j) {
  return { x: map.xMin + (map.xMax - map.xMin) * i / (map.nx - 1), y: map.yMin + (map.yMax - map.yMin) * j / (map.ny - 1) };
}

// ── Probing ───────────────────────────────────────────────────────────────────
function hmStart() {
  let map, feed;
  const value = key => { const p = PRB_PARAMS.find(p => p.key === key); return prbNumber(key, p.check, p.label); };
  try {
    prbCheckReady();
    if (mstWaiting()) throw new Error(MST_WAIT_TEXT);
    if (prbTriggered) throw new Error('The probe is already triggered');
    map = hmPlan();
    feed = { fast: value('fast'), slow: value('slow'), traverse: value('traverse'), maxz: value('maxz'), back: Math.min(value('clrz'), HM_BACKOFF) };
    const tool = value('tool');
    if (tool && tool !== currentToolNumber) throw new Error(`Probe tool is not in the spindle. Loaded tool: ${currentToolNumber}`);
  } catch(e) { prbStatus(e.message, 'err'); return; }
  if (Math.hypot(map.xMin - machineX, map.yMin - machineY) > 0.01 &&
    !confirm(`The machine will move to X${fmtPos(map.xMin)} Y${fmtPos(map.yMin)} at its current height. Is the way clear?`)) return;
  const options = { ...hmOptions };
  hmRun = { map, next: null };
  prbWork(prbItem, run => hmProbe(run, map, feed, options), `Height map: ${map.nx} x ${map.ny} points`).then(() => { hmRun = null; hmRender(); });
}

async function hmProbe(run, map, feed, options) {
  const send = line => prbSend(run, line), num = v => v.toFixed(4);
  await send('G21 G90 G94');
  await Promise.race([run.stopped, tcFullReport()]);
  const top = machineZ, zeroZ = wcoZ, home = { x: machineX, y: machineY }, at = { ...home };
  map.wcs = wcsActive;
  map.zero = { x: wcoX, y: wcoY, turn: wcoR };

  // Sends a probing move. Returns true on contact, and its work Z is then in contact
  let contact = 0;
  const probe = async line => {
    run.contact = null;
    await send(line);
    if (!run.contact) throw new Error('The controller did not report the result of the probing move');
    contact = run.contact.z - zeroZ;
    return run.contact.hit;
  };
  const go = async ({ x, y }) => {
    if (Math.hypot(x - at.x, y - at.y) < 0.005) return;
    if (await probe(`G38.3 X${num(x)} Y${num(y)} F${feed.traverse}`)) {
      await send(`G1 X${num(at.x)} Y${num(at.y)} F${feed.fast}`);
      throw new Error('Unexpected contact while moving to the next point. Start higher above the surface');
    }
    at.x = x; at.y = y;
  };
  const touch = async () => {
    const miss = async text => { await send(`G0 Z${num(top)}`); throw new Error(text); };
    if (!await probe(`G38.3 Z${num(top - feed.maxz)} F${feed.fast}`)) await miss(`No contact within the max Z distance at X${fmtPos(at.x)} Y${fmtPos(at.y)}`);
    if (feed.slow) {
      const first = contact;
      await send(`G1 Z${num(Math.min(top, first + feed.back))} F${feed.traverse}`);
      if (!await probe(`G38.3 Z${num(first - feed.back)} F${feed.slow}`)) await miss('The slow touch made no contact');
    }
    await send(`G0 Z${num(top)}`);
    return contact;
  };

  const total = map.nx * map.ny, found = [];
  let count = 0;
  for (let i = 0; i < map.nx; i++) for (let k = 0; k < map.ny; k++) {
    const j = i % 2 ? map.ny - 1 - k : k;      // back and forth
    await go(hmPoint(map, i, j));
    count++;
    if (options.pause && count > 1) {
      prbStatus(`Paused before point ${count} of ${total}. Press PROBE NEXT POINT, or cycle start on the machine.`, 'run');
      await Promise.race([run.stopped, new Promise(resolve => { hmRun.next = resolve; hmRenderButtons(); })]);
      hmRun.next = null;
      hmRenderButtons();
    }
    prbStatus(`Probing point ${count} of ${total}…`, 'run');
    found[i * map.ny + j] = await touch();
    map.z[i * map.ny + j] = found[i * map.ny + j] - found[0];
    hmDraw();
  }

  // Heights count from the first point, or from X0 Y0 when Z zero is set there. The map is kept
  // before the last moves, so that it isn't lost when one of them goes wrong
  const keep = zero => { map.z = found.map(z => +(z - zero).toFixed(4)); hmKeep(map); };
  keep(found[0]);
  try {
    let zero = found[0];
    if (options.zero) {
      prbStatus('Probing at X0 Y0…', 'run');
      await go({ x: 0, y: 0 });
      zero = await touch();
    }
    await go(home);
    if (options.zero) {
      const stored = wcsTable[wcsActive];        // read at the start of the run
      if (!stored) throw new Error('The offset of the active WCS is not known');
      await send(`G10 L2 P0 Z${num(stored.z + zero)}`);
      keep(zero);
    }
  } catch(e) {
    e.after = '. The map was kept' + (options.zero ? '. Z zero was not set, and the heights count from the first point.' : '.');
    throw e;
  }
  return `Done: ${total} points, from ${hmSigned(Math.min(...map.z))} to ${hmSigned(Math.max(...map.z))} mm.` + (options.zero ? ` Z zero of ${map.wcs} set at X0 Y0.` : '');
}

function hmNext() { if (hmRun && hmRun.next) hmRun.next(); }

// A cycle start button on the machine goes on after a pause too
function hmOnPins(pins) {
  const on = pins.includes('S');
  if (on && !hmCycleStart) hmNext();
  hmCycleStart = on;
}

// ── The map in the program ────────────────────────────────────────────────────
function hmOnProgram(text, name, size) {
  if (hmOpening) return;
  hmProgram = { text, name, size };
  hmApplied = null;
  hmRender();
}

function hmOpen(text, name, size, map) {
  hmOpening = true;
  try { processGcode(text, name, size); } finally { hmOpening = false; }
  hmApplied = map;
  hmRender();
}

// Always starts from the program as it was loaded, so a second map replaces the first one
function hmApplyToProgram() {
  if (!hmMap || !hmProgram) return;
  if (running) { prbStatus('A job is running', 'err'); return; }
  const { wcs, zero } = hmMap, now = wcs && connected ? wcsZero(wcs) : null;
  if (zero && now && (Math.hypot(now.x - zero.x, now.y - zero.y) > 0.01 || Math.abs(now.turn - zero.turn) > 0.01) &&
    !confirm(`The X and Y zero of ${wcs} has moved since this map was probed, so the map no longer lies on the same place of the surface. Apply it anyway?`)) return;
  let lines;
  try { lines = hmApply(hmMap, hmProgram.text.split(/\r?\n/), wcs, wcsActive); }
  catch(e) { prbStatus('The height map was not applied. ' + e.message, 'err'); return; }
  const text = lines.join('\n');
  hmOpen(text, hmProgram.name + ' (height map)', text.length, hmMap);
  const out = hmOutside();
  log('info', 'Height map applied to ' + hmProgram.name);
  prbStatus('The height map is in the program.' + (out > 0.01 ? ` The program reaches ${out.toFixed(1)} mm past the map. The heights at its edge are used there.` : ''), out > 0.01 ? 'run' : 'ok');
}

function hmRemoveFromProgram() {
  if (!hmApplied || !hmProgram) return;
  if (running) { prbStatus('A job is running', 'err'); return; }
  hmOpen(hmProgram.text, hmProgram.name, hmProgram.size, null);
  prbStatus('The program is as it was loaded', 'ok');
}

// How far the program goes past the map, in mm
function hmOutside() {
  const l = progLimits, m = hmMap;
  return !l || !m ? 0 : Math.max(0, l.hasX ? Math.max(m.xMin - l.xMin, l.xMax - m.xMax) : 0, l.hasY ? Math.max(m.yMin - l.yMin, l.yMax - m.yMax) : 0);
}

// ── Files, in ioSender's format ───────────────────────────────────────────────
function hmSave() {
  if (!hmMap) return;
  const { xMin, xMax, yMin, yMax, nx, ny, z } = hmMap, rows = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) rows.push(`  <point X="${i}" Y="${j}">${z[i * ny + j]}</point>`);
  fileDownload('heightmap.map', `<?xml version="1.0" encoding="utf-8"?>\n<heightmap MinX="${xMin}" MinY="${yMin}" MaxX="${xMax}" MaxY="${yMax}" SizeX="${nx}" SizeY="${ny}" ZOffset="0">\n${rows.join('\n')}\n</heightmap>\n`);
}

function hmParse(text) {
  const root = new DOMParser().parseFromString(text.replace(/^\uFEFF/, ''), 'text/xml').querySelector('heightmap');
  if (!root) throw new Error('This is not a height map file');
  const get = name => Number(root.getAttribute(name) ?? NaN), offset = get('ZOffset') || 0;
  const map = { xMin: get('MinX'), xMax: get('MaxX'), yMin: get('MinY'), yMax: get('MaxY'), nx: get('SizeX'), ny: get('SizeY'), z: [] };
  if (!(map.nx * map.ny <= HM_MAX_POINTS)) throw new Error('The height map is not complete, or has too many points');
  map.z = new Array(map.nx * map.ny).fill(NaN);
  root.querySelectorAll('point').forEach(p => { map.z[p.getAttribute('X') * map.ny + +p.getAttribute('Y')] = parseFloat(p.textContent) + offset; });
  return hmCheck(map);
}

async function hmLoad(input) {
  const file = input.files[0];
  if (!file) return;
  input.value = '';
  try {
    const map = hmParse(await file.text());
    if (probeBusy()) return;
    hmKeep(map);
    const put = (key, v) => prbPutValue(key, +v.toFixed(3));
    put('hmx', map.xMin); put('hmw', map.xMax - map.xMin); put('hmgx', (map.xMax - map.xMin) / (map.nx - 1));
    put('hmy', map.yMin); put('hmh', map.yMax - map.yMin); put('hmgy', (map.yMax - map.yMin) / (map.ny - 1));
    if (prbValues.hmgx !== prbValues.hmgy) { prbEl('hmLock').checked = false; hmSetOption('lock', false); }
    prbStatus(`${file.name} loaded`, 'ok');
  } catch(e) { prbStatus(e.message, 'err'); }
  hmRender();
}

// ── Display ───────────────────────────────────────────────────────────────────
function hmSigned(v) { return (v > 0 ? '+' : '') + fmtPos(v); }

function hmRender() {
  hmRenderButtons();
  const info = [];
  try { const p = hmPlan(true); info.push(`The grid has ${p.nx} × ${p.ny} = ${p.nx * p.ny} points.`); }
  catch(e) { info.push(e.message || 'Fill in the area and the grid size.'); }
  if (!hmOptions.zero) info.push('Heights count from the first point, at X start and Y start. Set Z zero on the surface there before the job.');
  if (hmMap) info.push(`Map: ${hmMap.nx} × ${hmMap.ny} points${hmMap.wcs ? ' in ' + hmMap.wcs : ''}, from ${hmSigned(Math.min(...hmMap.z))} (blue) to ${hmSigned(Math.max(...hmMap.z))} mm (red).`);
  if (hmApplied) info.push(hmApplied === hmMap ? 'It is applied to the open program.' : 'The open program still has an earlier map.');
  prbEl('hmInfo').textContent = info.join(' ');
  hmDraw();
  hmBuildMesh();
}

function hmRenderButtons() {
  const busy = probeBusy();
  prbEl('hmNextBtn').style.display = hmRun && hmRun.next ? '' : 'none';
  prbEl('hmLimitsBtn').disabled = busy || !hmProgram;
  prbEl('hmApplyBtn').disabled = busy || !hmMap || !hmProgram || hmApplied === hmMap;
  prbEl('hmRemoveBtn').disabled = busy || !hmApplied;
  prbEl('hmLoadBtn').disabled = busy;
  prbEl('hmSaveBtn').disabled = busy || !hmMap;
}

// Blue below zero, gray at zero, red above. largest: the height with the full color
function hmColor(z, largest) {
  const t = largest ? Math.max(-1, Math.min(1, z / largest)) : 0, end = t < 0 ? [59, 130, 246] : [239, 68, 68];
  return [90, 90, 88].map((c, i) => Math.round(c + (end[i] - c) * Math.abs(t)));
}

// The map, or the grid that the fields describe, seen from above
function hmDraw() {
  const view = prbEl('hmView'), canvas = prbEl('hmCanvas'), width = view.clientWidth;
  if (!width) return;
  let map = hmRun ? hmRun.map : null;
  if (!map) try { map = hmPlan(true); } catch(_) {}
  const same = (a, b) => ['xMin', 'xMax', 'yMin', 'yMax'].every(k => Math.abs(a[k] - b[k]) < 0.002) && a.nx === b.nx && a.ny === b.ny;
  if (hmMap && !hmRun && (!map || same(map, hmMap))) map = hmMap;
  const g = canvas.getContext('2d'), sharp = window.devicePixelRatio || 1;
  const left = 58, right = 34, above = 18, below = 30, w = map ? map.xMax - map.xMin : 1, h = map ? map.yMax - map.yMin : 1;
  const scale = Math.min((width - left - right) / w, 460 / h), height = Math.max(20, h * scale) + above + below;
  canvas.width = width * sharp; canvas.height = height * sharp;
  canvas.style.width = width + 'px'; canvas.style.height = height + 'px';
  if (!map) return;
  g.scale(sharp, sharp);
  const px = x => left + (x - map.xMin) * scale, py = y => height - below - (y - map.yMin) * scale;
  const probed = map.z.filter(z => z !== undefined), largest = Math.max(0, ...probed.map(Math.abs));

  if (probed.length === map.nx * map.ny) {
    const cols = Math.min(240, map.nx * 12), rows = Math.min(240, map.ny * 12), image = new ImageData(cols, rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++)
      image.data.set([...hmColor(hmHeight(map, map.xMin + w * (c + 0.5) / cols, map.yMax - h * (r + 0.5) / rows), largest), 255], (r * cols + c) * 4);
    const surface = document.createElement('canvas');
    surface.width = cols; surface.height = rows;
    surface.getContext('2d').putImageData(image, 0, 0);
    g.drawImage(surface, px(map.xMin), py(map.yMax), w * scale, h * scale);
  }
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  g.strokeStyle = css('--border2');
  g.strokeRect(px(map.xMin), py(map.yMax), w * scale, h * scale);
  if (progLimits && progLimits.hasX && progLimits.hasY) {       // what the program covers
    const l = progLimits;
    g.save();
    g.beginPath(); g.rect(0, 0, width, height - below + 6); g.clip();
    g.setLineDash([5, 4]); g.strokeStyle = css('--accent');
    g.strokeRect(px(l.xMin), py(l.yMax), (l.xMax - l.xMin) * scale, (l.yMax - l.yMin) * scale);
    g.restore();
  }

  const stepX = w * scale / (map.nx - 1), stepY = h * scale / (map.ny - 1), size = Math.max(1, Math.min(4, Math.min(stepX, stepY) / 4));
  const labels = stepX > 54 && stepY > 26, inside = stepX > 90;   // room to keep those at the sides inside the map
  g.font = `13px ${css('--mono')}`; 
  for (let i = 0; i < map.nx; i++) for (let j = 0; j < map.ny; j++) {
    const p = hmPoint(map, i, j), z = map.z[i * map.ny + j], x = px(p.x), y = py(p.y);
    g.fillStyle = z === undefined ? css('--text3') : probed.length < map.nx * map.ny ? `rgb(${hmColor(z, largest)})` : css('--text');
    g.beginPath(); g.arc(x, y, size, 0, 2 * Math.PI); g.fill();
    if (labels && z !== undefined) { g.fillStyle = css('--text'); const side = !inside ? 0 : i === 0 ? 1 : i === map.nx - 1 ? -1 : 0; g.textAlign = ['right', 'center', 'left'][side + 1]; g.fillText(hmSigned(z), x + 7 * side, y + (j === map.ny - 1 ? 17 : -8)); }
  }
  g.fillStyle = css('--text2');
  g.textAlign = 'left'; g.fillText('X ' + +map.xMin.toFixed(2), left, height - 8);
  g.textAlign = 'right'; g.fillText('X ' + +map.xMax.toFixed(2), width - right < px(map.xMax) ? width - right : Math.max(px(map.xMax), left + 130), height - 8);
  g.fillText('Y ' + +map.yMin.toFixed(2), left - 6, py(map.yMin) + 4);
  g.fillText('Y ' + +map.yMax.toFixed(2), left - 6, py(map.yMax) + 4);
}

// The applied map in the 3D view, at its real height
let hmMesh = null, hmMeshOf = null;
function hmBuildMesh() {
  if (hmMeshOf === hmApplied) return;
  hmMeshOf = hmApplied;
  if (hmMesh) { pathGroup.remove(hmMesh); hmMesh.geometry.dispose(); hmMesh.material.dispose(); hmMesh = null; }
  if (!hmApplied) return;
  const map = hmApplied, points = [], colors = [], faces = [], largest = Math.max(...map.z.map(Math.abs));
  for (let i = 0; i < map.nx; i++) for (let j = 0; j < map.ny; j++) {
    const { x, y } = hmPoint(map, i, j), k = i * map.ny + j;
    points.push(x, map.z[k], -y);
    colors.push(...hmColor(map.z[k], largest).map(c => c / 255));
    if (i && j) faces.push(k, k - 1, k - map.ny - 1, k, k - map.ny - 1, k - map.ny);
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  shape.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  shape.setIndex(faces);
  hmMesh = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.45, depthWrite: false }));
  hmMesh.renderOrder = -0.5;   // under the toolpath, over the grid
  pathGroup.add(hmMesh);
}
