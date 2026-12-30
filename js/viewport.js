// ═══════════════════════════════════════════════
// THREE.JS 3D VIEWPORT
// ═══════════════════════════════════════════════
const canvas = document.getElementById('threeCanvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setClearColor(0x0f0f17, 1);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 10000);
camera.position.set(80, 60, 100);
camera.lookAt(0, 0, 0);

// Lights
scene.add(new THREE.AmbientLight(0x223355, 2.5));
const dlight = new THREE.DirectionalLight(0xffffff, 0.5);
dlight.position.set(1, 2, 1);
scene.add(dlight);

// Grid — rebuilt dynamically when extents change
let gridHelper = null;
let _vpBoundary = null;
let _vpOriginAxes = [];

// The view is in machine coordinates. Only the height is drawn from the program's work
// zero, so that the job sits on the grid and not at the bottom of the Z travel.
// Default extents (mm, machine coords — 0,0 is home, workspace is negative)
let vpXMin = -300, vpXMax = 0;
let vpYMin = -300, vpYMax = 0;

// The controller's travel is used unless the operator typed other values
let vpByHand = false;
let vpTravel = null;         // the same four values from the controller, null when it can't tell

const VP_STORAGE_KEY = 'fs-viewport-extents';

function vpLoadExtents() {
  try {
    const raw = localStorage.getItem(VP_STORAGE_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      vpXMin = d.xMin ?? -300; vpXMax = d.xMax ?? 0;
      vpYMin = d.yMin ?? -300; vpYMax = d.yMax ?? 0;
      vpByHand = !d.auto;
    }
  } catch(_) {}
}

function vpSaveExtents() {
  try { localStorage.setItem(VP_STORAGE_KEY, JSON.stringify({ xMin: vpXMin, xMax: vpXMax, yMin: vpYMin, yMax: vpYMax, auto: !vpByHand })); } catch(_) {}
}

function rebuildViewportGrid() {
  // Remove old objects
  if (gridHelper)       { scene.remove(gridHelper);   gridHelper.geometry.dispose(); gridHelper.material.dispose(); gridHelper = null; }
  if (_vpBoundary)      { scene.remove(_vpBoundary);  _vpBoundary.geometry.dispose(); _vpBoundary.material.dispose(); _vpBoundary = null; }
  _vpOriginAxes.forEach(l => { scene.remove(l); l.geometry.dispose(); l.material.dispose(); });
  _vpOriginAxes = [];

  // Three.js coordinate mapping: machine X → Three X, machine Y → Three -Z
  // Grid sits at y=0
  const threeXMin = vpXMin, threeXMax = vpXMax;
  const threeZMin = -vpYMax, threeZMax = -vpYMin;
  const sizeX = Math.abs(threeXMax - threeXMin) || 200;
  const sizeZ = Math.abs(threeZMax - threeZMin) || 200;
  const cx = (threeXMin + threeXMax) / 2;
  const cz = (threeZMin + threeZMax) / 2;

  // Grid using standard GridHelper — positioned and sized to workspace
  const gridSize = Math.max(sizeX, sizeZ);
  const divisions = Math.min(40, Math.max(10, Math.round(gridSize / 20)));
  gridHelper = new THREE.GridHelper(gridSize, divisions, 0x2a2720, 0x1a1814);
  gridHelper.position.set(cx, 0, cz);
  gridHelper.renderOrder = -3;   // under the keepout zone, see keepRender()
  scene.add(gridHelper);

  // Workspace boundary outline
  const pts = [
    new THREE.Vector3(threeXMin, 0.1, threeZMin),
    new THREE.Vector3(threeXMax, 0.1, threeZMin),
    new THREE.Vector3(threeXMax, 0.1, threeZMax),
    new THREE.Vector3(threeXMin, 0.1, threeZMax),
    new THREE.Vector3(threeXMin, 0.1, threeZMin),
  ];
  const bdGeo = new THREE.BufferGeometry().setFromPoints(pts);
  _vpBoundary = new THREE.Line(bdGeo, new THREE.LineBasicMaterial({ color: 0x443e2e }));
  _vpBoundary.renderOrder = -3;
  scene.add(_vpBoundary);

  // Axis indicators at origin (0,0,0 = machine home)
  const axLen = Math.min(sizeX, sizeZ) * 0.05;
  const makeVpAxis = (v, color) => {
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.2, 0), v.clone().multiplyScalar(axLen).add(new THREE.Vector3(0, 0.2, 0))]);
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color }));
    scene.add(l);
    _vpOriginAxes.push(l);
  };
  makeVpAxis(new THREE.Vector3(1, 0, 0),  0xff3333);
  makeVpAxis(new THREE.Vector3(-1, 0, 0), 0x992222);
  makeVpAxis(new THREE.Vector3(0, 0, -1), 0x33ff66);
  makeVpAxis(new THREE.Vector3(0, 0, 1),  0x226633);
  makeVpAxis(new THREE.Vector3(0, 1, 0),  0x3399ff);

  // Re-centre camera on workspace
  target.set(cx, 0, cz);
  spherical.radius = Math.max(sizeX, sizeZ) * 1.4;
  viewFitted = false;
  updateCamera();
}

vpLoadExtents();

// Toolhead marker
// CylinderGeometry(0, 1.5, 4, 8) has its centre at y=0, tip at y=+2, base at y=-2.
// After rotation.x = PI the tip flips to y=-2. We shift the mesh up by 2 so the
// tip lands exactly at y=0 (the group origin), which is placed on the toolpath.
const toolGeo = new THREE.CylinderGeometry(0, 1.5, 4, 8);
const toolMat = new THREE.MeshPhongMaterial({ color: 0xff8c42, emissive: 0x2a1000 });
const toolMesh = new THREE.Mesh(toolGeo, toolMat);
toolMesh.rotation.x = Math.PI;
toolMesh.position.y = 2; // shift up so tip is at y=0
const toolGroup = new THREE.Group();
toolGroup.add(toolMesh);
// Tool body cylinder — sits on top of the cone base (cone base is at y=4)
const bodyGeo = new THREE.CylinderGeometry(1, 1, 6, 8);
const bodyMat = new THREE.MeshPhongMaterial({ color: 0x778899 });
const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
bodyMesh.position.y = 7; // cone tip at 0, cone base at 4, body centre at 4+3=7
toolGroup.add(bodyMesh);
toolGroup.position.set(0, 0, 0);
scene.add(toolGroup);

// Glow ring under tool
const ringGeo = new THREE.RingGeometry(1.5, 2.5, 16);
const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd740, side: THREE.DoubleSide, transparent: true, opacity: 0.4 });
const ringMesh = new THREE.Mesh(ringGeo, ringMat);
ringMesh.rotation.x = -Math.PI/2;
toolGroup.add(ringMesh);

let showToolhead = true;

// Toolpath lines
let rapidLines = null, cutLines = null, executedLines = null;
const pathGroup = new THREE.Group();   // holds the lines, placed at the program's work zero
scene.add(pathGroup);
let toolpathSegments = []; // [{from, to, isRapid}], from the program's work zero
let toolpathLineEnds = new Map(); // G-code line number → segments drawn up to the end of that line
let toolpathHasN = false;      // the program has N words, which key the map above
let toolpathLineMoves = new Map(); // moves of each line, see parseGcodeToToolpath()
let toolpathToolChanges = []; // lines with M6, counted from 0
let totalMoves = 0, totalRapids = 0;

// Live trace line (executed so far)
let executedPoints = [];
let executedGeo = null;
let executedLine = null;

// Orbit controls (manual implementation)
let isOrbiting = false, isPanning = false;
let lastMouse = {x:0,y:0};
let spherical = {theta: -0.8, phi: 0.7, radius: 180};
let target = new THREE.Vector3(0, 0, 0);
let viewFitted = false;  // the view still shows the job as FIT framed it, so it follows the job

function updateCamera() {
  camera.position.x = target.x + spherical.radius * Math.sin(spherical.phi) * Math.sin(spherical.theta);
  camera.position.y = target.y + spherical.radius * Math.cos(spherical.phi);
  camera.position.z = target.z + spherical.radius * Math.sin(spherical.phi) * Math.cos(spherical.theta);
  camera.lookAt(target);
}
updateCamera();
rebuildViewportGrid();

canvas.addEventListener('mousedown', e => {
  if (e.button === 0) isOrbiting = true;
  if (e.button === 2) isPanning = true;
  lastMouse = {x: e.clientX, y: e.clientY};
});
canvas.addEventListener('contextmenu', e => e.preventDefault());
window.addEventListener('mouseup', () => { isOrbiting = false; isPanning = false; });
window.addEventListener('mousemove', e => {
  if (!isOrbiting && !isPanning) return;
  const dx = e.clientX - lastMouse.x;
  const dy = e.clientY - lastMouse.y;
  lastMouse = {x: e.clientX, y: e.clientY};
  if (isOrbiting) {
    spherical.theta -= dx * 0.007;
    spherical.phi = Math.max(0.05, Math.min(Math.PI - 0.05, spherical.phi - dy * 0.007));
  }
  if (isPanning) {
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    camera.getWorldDirection(up); right.crossVectors(up, camera.up).normalize();
    const panSpeed = spherical.radius * 0.001;
    target.addScaledVector(right, -dx * panSpeed);
    target.y += dy * panSpeed;
    viewFitted = false;
  }
  updateCamera();
});
canvas.addEventListener('wheel', e => {
  viewFitted = false;
  spherical.radius = Math.max(1, Math.min(2000, spherical.radius * (1 + e.deltaY * 0.001)));
  updateCamera();
  e.preventDefault();
}, {passive:false});

// ── Touch support ─────────────────────────────────────────────────────────────
let _lastTouches = null;

function _touchMidpoint(t0, t1) {
  return { x: (t0.clientX + t1.clientX) / 2, y: (t0.clientY + t1.clientY) / 2 };
}
function _touchDist(t0, t1) {
  const dx = t0.clientX - t1.clientX, dy = t0.clientY - t1.clientY;
  return Math.sqrt(dx*dx + dy*dy);
}

canvas.addEventListener('touchstart', e => {
  e.preventDefault();
  _lastTouches = Array.from(e.touches);
}, {passive: false});

canvas.addEventListener('touchmove', e => {
  e.preventDefault();
  const touches = Array.from(e.touches);
  if (!_lastTouches || _lastTouches.length === 0) { _lastTouches = touches; return; }

  if (touches.length === 1 && _lastTouches.length === 1) {
    // Single finger — orbit
    const dx = touches[0].clientX - _lastTouches[0].clientX;
    const dy = touches[0].clientY - _lastTouches[0].clientY;
    spherical.theta -= dx * 0.007;
    spherical.phi = Math.max(0.05, Math.min(Math.PI - 0.05, spherical.phi - dy * 0.007));
    updateCamera();

  } else if (touches.length === 2 && _lastTouches.length === 2) {
    // Two fingers — pan + pinch zoom
    const midNow  = _touchMidpoint(touches[0], touches[1]);
    const midPrev = _touchMidpoint(_lastTouches[0], _lastTouches[1]);
    const dx = midNow.x - midPrev.x;
    const dy = midNow.y - midPrev.y;

    // Pan
    const right = new THREE.Vector3();
    const dir   = new THREE.Vector3();
    camera.getWorldDirection(dir); right.crossVectors(dir, camera.up).normalize();
    const panSpeed = spherical.radius * 0.001;
    target.addScaledVector(right, -dx * panSpeed);
    target.y += dy * panSpeed;
    viewFitted = false;

    // Pinch zoom
    const distNow  = _touchDist(touches[0], touches[1]);
    const distPrev = _touchDist(_lastTouches[0], _lastTouches[1]);
    if (distPrev > 0) {
      spherical.radius = Math.max(1, Math.min(2000, spherical.radius * (distPrev / distNow)));
    }
    updateCamera();
  }

  _lastTouches = touches;
}, {passive: false});

canvas.addEventListener('touchend', e => {
  _lastTouches = Array.from(e.touches);
}, {passive: false});

function setView(v) {
  document.querySelectorAll('.view-btn').forEach(b => b.classList.remove('active'));
  event.target.classList.add('active');
  const r = spherical.radius;
  if (v==='iso') { spherical.theta=-0.8; spherical.phi=0.7; }
  else if (v==='top') { spherical.theta=0; spherical.phi=0.01; }
  else if (v==='front') { spherical.theta=0; spherical.phi=Math.PI/2; }
  else if (v==='side') { spherical.theta=Math.PI/2; spherical.phi=Math.PI/2; }
  updateCamera();
}

function fitView() {
  if (toolpathSegments.length === 0) return;
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  pathGroup.updateMatrix();
  toolpathSegments.forEach(s => [s.from, s.to].forEach(v => box.expandByPoint(p.copy(v).applyMatrix4(pathGroup.matrix))));
  const center = new THREE.Vector3(); box.getCenter(center);
  const size = new THREE.Vector3(); box.getSize(size);
  target.copy(center);
  spherical.radius = Math.max(size.length() * 1.5, 10);
  viewFitted = true;
  updateCamera();
}

function toggleToolhead() {
  showToolhead = !showToolhead;
  toolGroup.visible = showToolhead;
  document.getElementById('btnToolhead').textContent = showToolhead ? 'TOOL ●' : 'TOOL ○';
}

// Resize
function resizeRenderer() {
  const wrap = canvas.parentElement;
  const w = wrap.clientWidth, h = wrap.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resizeRenderer).observe(canvas.parentElement);
resizeRenderer();

// Animate
let animFrameId;
function animate() {
  animFrameId = requestAnimationFrame(animate);
  // Pulse tool glow
  const t = Date.now() * 0.002;
  ringMat.opacity = 0.2 + 0.2 * Math.sin(t);
  renderer.render(scene, camera);
}
animate();

function vpRender() {
  for (const [id, val] of Object.entries({ vpXMin, vpXMax, vpYMin, vpYMax })) document.getElementById(id).value = val;
  vpRenderNote();
}

function vpRenderNote() {
  const t = vpTravel;
  document.getElementById('vpNote').textContent =
    !vpByHand ? (t ? 'Read from the controller.' : 'Filled in from the controller when you connect, if homing is on.')
    : 'Set by hand.' + (t ? ` The controller's travel is X ${t.xMin} to ${t.xMax}, Y ${t.yMin} to ${t.yMax}.` : '');
  document.getElementById('vpTravelBtn').style.display = vpByHand ? '' : 'none';
}

// Reads the machine's travel. As in grblHAL's limits_set_work_envelope(): the travel lies
// below zero, except when homing sets the origin at the switch ($22 bit 3) and the axis
// homes in the negative direction ($23). Without homing, zero can be anywhere.
async function vpReadTravel() {
  const ids = [12, 13, 22, 23, 130, 131, ...JOG_LIMIT_SETTINGS, ...JOG_RATE_SETTINGS, ...(keepFlags !== null ? KEEP_SETTINGS : [])];
  // All at once, so that nothing else gets in between
  const answers = await Promise.all(ids.map(id => {
    delete settingsValues[id];
    return new Promise(resolve => cmdSend('$' + id, resolve, { quiet: true }));
  }));
  if (answers.some(a => a !== 'ok')) cmdSend('');     // grblHAL refuses G-code after an error until an empty line
  vpSetTravel();
  jogSetRates();
  keepRender();
}

function vpSetTravel() {
  const [homing, dir, x, y] = [22, 23, 130, 131].map(id => parseFloat(settingsValues[id]));
  const range = (bit, len) => (homing & 8) && (dir & bit) ? [0, len] : [-len, 0];
  vpTravel = null;
  if ((homing & 1) && x > 0 && y > 0) {
    const [xMin, xMax] = range(1, x), [yMin, yMax] = range(2, y);
    vpTravel = { xMin, xMax, yMin, yMax };
  }
  if (!vpByHand) vpUseTravel();
  else vpRenderNote();
}

function vpUseTravel() {
  vpByHand = false;
  const t = vpTravel;
  if (t && (t.xMin !== vpXMin || t.xMax !== vpXMax || t.yMin !== vpYMin || t.yMax !== vpYMax)) {
    vpXMin = t.xMin; vpXMax = t.xMax; vpYMin = t.yMin; vpYMax = t.yMax;
    rebuildViewportGrid();
  }
  vpSaveExtents();
  vpRender();
}

function vpApply() {
  const xMin = parseFloat(document.getElementById('vpXMin').value);
  const xMax = parseFloat(document.getElementById('vpXMax').value);
  const yMin = parseFloat(document.getElementById('vpYMin').value);
  const yMax = parseFloat(document.getElementById('vpYMax').value);
  if (isNaN(xMin) || isNaN(xMax) || isNaN(yMin) || isNaN(yMax)) return;
  if (xMin >= xMax || yMin >= yMax) return;  // invalid range — wait for more input
  vpXMin = xMin; vpXMax = xMax; vpYMin = yMin; vpYMax = yMax;
  vpByHand = true;
  vpSaveExtents();
  vpRenderNote();
  rebuildViewportGrid();
}
