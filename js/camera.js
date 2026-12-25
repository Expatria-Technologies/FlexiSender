// ═══════════════════════════════════════════════
// CAMERA ENGINE
// ═══════════════════════════════════════════════
let camStream       = null;
let camActive       = false;
let camZoomVal      = 1.0;
let camCrossSizeVal = 80;
let camCrossStyle   = 'cross';
let camCrossColor   = '#00d4ff';
let camOffsetX      = 0;   // mm from spindle to camera (stored)
let camOffsetY      = 0;
// Crosshair position in canvas-fraction coords (0.5 = center)
let camCrossX       = 0.5;
let camCrossY       = 0.5;
// Drag state
let camDragging     = false;
let camShiftDrag    = false;
let camDragStartCross = { x: 0.5, y: 0.5 };
let camDragStartMouse = { x: 0, y: 0 };
// Measuring offset
let camMeasuring    = false;
let camMeasureStartPos = null;

// Enumerate cameras when tab is opened
async function initCameraTab() {
  try {
    // Request permission first so labels are available
    const tmp = await navigator.mediaDevices.getUserMedia({ video: true });
    tmp.getTracks().forEach(t => t.stop());
  } catch(e) { /* permission denied — list will be empty */ }
  await populateCameraList();
}

async function populateCameraList() {
  const sel = document.getElementById('camSelect');
  const devices = await navigator.mediaDevices.enumerateDevices();
  const cams = devices.filter(d => d.kind === 'videoinput');
  sel.innerHTML = '<option value="">— select camera —</option>';
  cams.forEach((d, i) => {
    const opt = document.createElement('option');
    opt.value = d.deviceId;
    opt.textContent = d.label || 'Camera ' + (i + 1);
    sel.appendChild(opt);
  });
  if (cams.length === 1) sel.value = cams[0].deviceId;
}

function selectCamera(deviceId) {
  if (camActive) stopCamera();
}

async function startCamera() {
  const deviceId = document.getElementById('camSelect').value;
  const constraints = { video: deviceId ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } } : { width: { ideal: 1920 }, height: { ideal: 1080 } } };
  try {
    camStream = await navigator.mediaDevices.getUserMedia(constraints);
    const video = document.getElementById('camVideo');
    video.srcObject = camStream;
    await new Promise(res => video.onloadedmetadata = res);
    video.play();

    document.getElementById('camOffMsg').style.display = 'none';
    document.getElementById('camWrap').style.display = 'block';
    document.getElementById('camStartBtn').disabled = true;
    document.getElementById('camStopBtn').disabled  = false;
    document.getElementById('camGoCameraBtn').disabled   = false;
    document.getElementById('camGoSpindleBtn').disabled  = false;
    document.getElementById('camZeroHereBtn').disabled   = false;
    camActive = true;

    // Size canvas to match video
    fitCamView();
    video.onresize = fitCamView;   // stream changed resolution or rotated
    resizeCamCanvas();
    new ResizeObserver(resizeCamCanvas).observe(video);
    requestAnimationFrame(camLoop);
  } catch(e) {
    log('err', 'Camera error: ' + e.message);
  }
}

function stopCamera() {
  if (camStream) { camStream.getTracks().forEach(t => t.stop()); camStream = null; }
  camActive = false;
  document.getElementById('camWrap').style.display = 'none';
  document.getElementById('camOffMsg').style.display = '';
  document.getElementById('camStartBtn').disabled = false;
  document.getElementById('camStopBtn').disabled  = true;
  document.getElementById('camGoCameraBtn').disabled   = true;
  document.getElementById('camGoSpindleBtn').disabled  = true;
  document.getElementById('camZeroHereBtn').disabled   = true;
}

// Give the view the stream's aspect ratio; CSS scales it to fit the window
function fitCamView() {
  const video = document.getElementById('camVideo');
  if (!video.videoWidth || !video.videoHeight) return;
  document.getElementById('camWrap').style.setProperty('--cam-ar', video.videoWidth / video.videoHeight);
}

function resizeCamCanvas() {
  const video  = document.getElementById('camVideo');
  const canvas = document.getElementById('camCanvas');
  canvas.width  = video.offsetWidth;
  canvas.height = video.offsetHeight;
}

// Animation loop — draws video with zoom then overlay
function camLoop() {
  if (!camActive) return;
  drawOverlay();
  requestAnimationFrame(camLoop);
}

function drawOverlay() {
  const video  = document.getElementById('camVideo');
  const canvas = document.getElementById('camCanvas');
  if (!canvas.width || !canvas.height) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Draw zoom rect indicator if zoomed
  if (camZoomVal > 1) {
    // Calculate zoom viewport from video and blit into canvas
    const vw = video.videoWidth  || w;
    const vh = video.videoHeight || h;
    const zw = vw / camZoomVal, zh = vh / camZoomVal;
    const zx = (camCrossX * vw) - zw/2;
    const zy = (camCrossY * vh) - zh/2;
    // Use canvas to draw the zoomed region
    ctx.save();
    ctx.drawImage(video, Math.max(0,zx), Math.max(0,zy), zw, zh, 0, 0, w, h);
    ctx.restore();
  }

  // Crosshair position in canvas pixels
  const cx = camCrossX * w;
  const cy = camCrossY * h;
  const sz = camCrossSizeVal;

  ctx.save();
  ctx.strokeStyle = camCrossColor;
  ctx.lineWidth   = 1.5;
  ctx.shadowColor = 'rgba(0,0,0,0.8)';
  ctx.shadowBlur  = 3;

  if (camCrossStyle === 'cross' || camCrossStyle === 'both') {
    // Horizontal line with gap
    const gap = 8;
    ctx.beginPath(); ctx.moveTo(cx - sz, cy); ctx.lineTo(cx - gap, cy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + gap, cy); ctx.lineTo(cx + sz, cy); ctx.stroke();
    // Vertical line with gap
    ctx.beginPath(); ctx.moveTo(cx, cy - sz); ctx.lineTo(cx, cy - gap); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy + gap); ctx.lineTo(cx, cy + sz); ctx.stroke();
  }

  if (camCrossStyle === 'circle' || camCrossStyle === 'both') {
    ctx.beginPath(); ctx.arc(cx, cy, sz * 0.5, 0, Math.PI*2); ctx.stroke();
  }

  if (camCrossStyle === 'dot') {
    ctx.fillStyle = camCrossColor;
    ctx.beginPath(); ctx.arc(cx, cy, 4, 0, Math.PI*2); ctx.fill();
    // Small cross
    ctx.beginPath(); ctx.moveTo(cx-12,cy); ctx.lineTo(cx+12,cy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx,cy-12); ctx.lineTo(cx,cy+12); ctx.stroke();
  }

  ctx.restore();

  // Update position display
  updateCamPositionDisplay();
}

// ── Mouse interaction ──────────────────────────────────────────────────────
function camMouseDown(e) {
  const rect = document.getElementById('camCanvas').getBoundingClientRect();
  const mx = (e.clientX - rect.left) / rect.width;
  const my = (e.clientY - rect.top)  / rect.height;

  if (e.shiftKey) {
    // Shift+drag: move crosshair (parallax compensation)
    camShiftDrag = true;
    camDragStartCross = { x: camCrossX, y: camCrossY };
    camDragStartMouse = { x: mx, y: my };
  }
  camDragging = true;
}

function camMouseMove(e) {
  if (!camDragging || !camShiftDrag) return;
  const rect = document.getElementById('camCanvas').getBoundingClientRect();
  const mx = (e.clientX - rect.left) / rect.width;
  const my = (e.clientY - rect.top)  / rect.height;
  camCrossX = Math.max(0.05, Math.min(0.95, camDragStartCross.x + (mx - camDragStartMouse.x)));
  camCrossY = Math.max(0.05, Math.min(0.95, camDragStartCross.y + (my - camDragStartMouse.y)));
  drawOverlay();
}

function camMouseUp(e) {
  if (camShiftDrag && camDragging) {
    // Crosshair moved — offer to compute offset from displacement
    // Offset from crosshair offset ≈ mm offset (user needs to set scale manually)
    // Just update the display; measureOffset() does the math
  }
  camDragging = false; camShiftDrag = false;
}

// Right-click restores crosshair to center
document.addEventListener('contextmenu', e => {
  if (e.target.id === 'camDragLayer') {
    e.preventDefault();
    camCrossX = 0.5; camCrossY = 0.5;
    drawOverlay();
  }
});

// ── Crosshair style / color ────────────────────────────────────────────────
function setCrosshairStyle(style) {
  camCrossStyle = style;
  document.querySelectorAll('[data-style]').forEach(b => b.classList.toggle('active', b.dataset.style === style));
  drawOverlay();
}

function setCrosshairColor(color) {
  camCrossColor = color;
  document.querySelectorAll('[data-color]').forEach(b => {
    b.classList.toggle('active', b.dataset.color === color);
    if (b.dataset.color === color) b.style.background = color + '22';
    else b.style.background = '';
  });
  drawOverlay();
}

// ── Position display ───────────────────────────────────────────────────────
// The offset is along the machine's axes. This gives it along those of the active WCS
function camWorkOffset() { return gcRotate(camOffsetX, camOffsetY, -wcoR); }

function updateCamPositionDisplay() {
  // Spindle = current machine pos
  const sx = machineX, sy = machineY;
  // Camera pos = spindle + offset
  const off = camWorkOffset(), cx = sx + off.x, cy = sy + off.y;
  document.getElementById('camSpindlePos').textContent =
    'X:' + sx.toFixed(3) + ' Y:' + sy.toFixed(3);
  document.getElementById('camCameraPos').textContent =
    'X:' + cx.toFixed(3) + ' Y:' + cy.toFixed(3);
}

// ── Camera offset measurement ──────────────────────────────────────────────
// IOSender workflow:
//  1. Jog spindle to a known point, note position → spindle pos A
//  2. Click MEASURE OFFSET — records spindle pos A
//  3. Jog until camera crosshair is over the same point → spindle pos B
//  4. Offset = B - A
function measureOffset() {
  if (!connected) { log('err', 'Not connected'); return; }
  if (!camMeasuring) {
    camMeasureStartPos = { x: mposX, y: mposY };
    camMeasuring = true;
    log('info', 'Camera offset: spindle position recorded at X:' + machineX.toFixed(3) + ' Y:' + machineY.toFixed(3));
    log('info', 'Now jog so the camera crosshair is over the same point, then click MEASURE OFFSET again.');
    document.querySelector('[onclick="measureOffset()"]').textContent = '✓ CONFIRM OFFSET';
    document.querySelector('[onclick="measureOffset()"]').classList.add('primary');
  } else {
    // Second click — compute offset
    camSetOffset('X', (mposX - camMeasureStartPos.x).toFixed(4));
    camSetOffset('Y', (mposY - camMeasureStartPos.y).toFixed(4));
    camMeasuring = false;
    document.querySelector('[onclick="measureOffset()"]').textContent = '📏 MEASURE OFFSET';
    document.querySelector('[onclick="measureOffset()"]').classList.remove('primary');
    log('info', 'Camera offset set: X:' + camOffsetX + ' Y:' + camOffsetY + ' mm');
    mstTouch();
  }
}

// Takes a typed, measured or loaded offset. Text that is not a number leaves it as it was
function camSetOffset(axis, value) {
  const text = String(value).trim(), v = Number(text);
  if (text !== '' && Number.isFinite(v)) {
    if (axis === 'X') camOffsetX = v; else camOffsetY = v;
    saveCamSettings();
  }
  document.getElementById('camOff' + axis).value = axis === 'X' ? camOffsetX : camOffsetY;
}

// The moves and the zero under the camera are wrong with another offset than the machine's
function camReady() {
  if (!connected) { log('err', 'Not connected'); return false; }
  if (mstWaiting()) { log('err', MST_WAIT_TEXT); return false; }
  return true;
}

// ── Move commands ──────────────────────────────────────────────────────────
// The targets are absolute and in mm, whatever the last program left active
// Move TO camera position — spindle moves to where camera currently is
function goToCamera() {
  if (!camReady()) return;
  // Camera is at machineX+offsetX, machineY+offsetY
  // To put camera at origin (0,0 WCS), move spindle to -offset
  // But typical use: move spindle to camera's current ground position
  const off = camWorkOffset(), tx = machineX + off.x, ty = machineY + off.y;
  sendCmd('G21 G90 G0 X' + tx.toFixed(4) + ' Y' + ty.toFixed(4));
  log('info', 'Moving spindle to camera position');
}

// Move BACK — move spindle back by offset (camera had been at the point, now spindle goes there)
function goToSpindle() {
  if (!camReady()) return;
  const off = camWorkOffset(), tx = machineX - off.x, ty = machineY - off.y;
  sendCmd('G21 G90 G0 X' + tx.toFixed(4) + ' Y' + ty.toFixed(4));
  log('info', 'Moving spindle back from camera position');
}

// Zero WCS at the point currently under the camera crosshair
function zeroAtCrosshair() {
  if (!camReady()) return;
  // Camera is currently at machineX+offsetX, machineY+offsetY
  // The crosshair is offset within the image by (camCrossX-0.5, camCrossY-0.5) — but without
  // knowing the pixel-to-mm scale we can only zero at camera center
  // Set WCS origin at camera position: G10 L20 sets current position to 0
  // but we need to account for the offset, so we move spindle there first
  const off = camWorkOffset();
  sendCmd('G21 G10 L20 P0 X' + off.x.toFixed(4) + ' Y' + off.y.toFixed(4));
  log('info', 'WCS zeroed at camera position');
}

// ── Persist camera settings ────────────────────────────────────────────────
function saveCamSettings() {
  try {
    localStorage.setItem('flexisender_cam', JSON.stringify({
      offsetX: camOffsetX, offsetY: camOffsetY,
      crossStyle: camCrossStyle, crossColor: camCrossColor,
      crossSize: camCrossSizeVal, zoom: camZoomVal
    }));
  } catch(e) {}
}

function loadCamSettings() {
  try {
    const s = JSON.parse(localStorage.getItem('flexisender_cam') || '{}');
    if (s.offsetX !== undefined) { camOffsetX = s.offsetX; document.getElementById('camOffX').value = s.offsetX; }
    if (s.offsetY !== undefined) { camOffsetY = s.offsetY; document.getElementById('camOffY').value = s.offsetY; }
    if (s.crossStyle) setCrosshairStyle(s.crossStyle);
    if (s.crossColor) setCrosshairColor(s.crossColor);
    if (s.crossSize)  { camCrossSizeVal = s.crossSize; document.getElementById('camCrossSize').value = s.crossSize; }
    if (s.zoom)       { camZoomVal = s.zoom; document.getElementById('camZoom').value = s.zoom; document.getElementById('camZoomDisp').textContent = s.zoom.toFixed(1)+'x'; }
  } catch(e) {}
}

// Update crosshair size display inline
document.getElementById('camCrossSize').addEventListener('input', function() {
  document.getElementById('camCrossSizeDisp').textContent = this.value;
  saveCamSettings();
});
document.getElementById('camZoom').addEventListener('change', saveCamSettings);
loadCamSettings();

// Hook switchTab to init camera list on first open
const _origSwitchTab = switchTab;
// (switchTab already handles camera tab opening via the inline check)
