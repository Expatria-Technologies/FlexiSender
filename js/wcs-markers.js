// ═══════════════════════════════════════════════
// WCS MARKERS — named labels at the zero of the work offsets, in the 3D view
// ═══════════════════════════════════════════════
// Shown for every WCS the program moves in, and for the active one, which is green
const WM_HEIGHT = 24, WM_TIP = 8;   // of a label and the point under it, in screen pixels
const wmGroup = new THREE.Group();
scene.add(wmGroup);
let wmZeros = {};                   // last known zero of each WCS, kept while the offsets are read again
let wmShown = '';                   // what the labels were drawn from

function wmReset() { wmZeros = {}; }

// Every WCS the program moves in, by name
function wmProgramNames() { return [...new Set(placeWcs.map(n => n || placeStart))].filter(Boolean); }

function wmUpdate() {
  const names = WCS_NAMES.filter(n => n === wcsActive || wmProgramNames().includes(n));
  for (const n of names) wmZeros[n] = wcsZero(n) || wmZeros[n];

  // Offsets with the same zero share one label, or they would hide each other
  const labels = new Map();
  for (const n of names) {
    const zero = wmZeros[n];
    if (!zero) continue;
    const at = [zero.x, zero.y, zero.z - placeZero.z].map(v => v.toFixed(2)).join();
    if (!labels.has(at)) labels.set(at, []);
    labels.get(at).push(n);
  }
  const shown = wcsActive + JSON.stringify([...labels]);
  if (shown === wmShown) return;
  wmShown = shown;

  wmGroup.children.forEach(s => { s.material.map.dispose(); s.material.dispose(); });
  wmGroup.clear();
  labels.forEach((group, at) => {
    const [x, y, z] = at.split(',').map(Number), label = wmLabel(group);
    label.position.set(x, z, -y);
    wmGroup.add(label);
  });
  wmScale();
}

function wmLabel(names) {
  const font = '700 17px "Barlow Condensed", sans-serif', sharp = Math.max(2, window.devicePixelRatio);
  const c = document.createElement('canvas'), g = c.getContext('2d');
  g.font = font;
  const widths = names.map(n => Math.ceil(g.measureText(n).width) + 14);
  const width = widths.reduce((a, b) => a + b, 0) + 2, height = WM_HEIGHT + WM_TIP;
  c.width = width * sharp; c.height = height * sharp;   // clears the font
  g.scale(sharp, sharp);
  g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  const active = names.includes(wcsActive);
  g.fillStyle = active ? '#22c55e' : '#94a3b8';   // border and point
  g.fillRect(0, 0, width, WM_HEIGHT);
  g.beginPath(); g.moveTo(width / 2 - 6, WM_HEIGHT); g.lineTo(width / 2 + 6, WM_HEIGHT); g.lineTo(width / 2, height); g.fill();
  let x = 1;
  names.forEach((n, i) => {
    const on = n === wcsActive;
    g.fillStyle = on ? '#22c55e' : '#2a271e';
    g.fillRect(x, 1, widths[i], WM_HEIGHT - 2);
    g.fillStyle = on ? '#0f0e0c' : '#f1f5f9';
    g.fillText(n, x + widths[i] / 2, WM_HEIGHT / 2 + 1);
    x += widths[i];
  });

  const map = new THREE.CanvasTexture(c);
  map.minFilter = THREE.LinearFilter; map.generateMipmaps = false;
  // The same size on the screen at any zoom, and never hidden by the toolpath
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, sizeAttenuation: false }));
  label.center.set(0.5, 0);     // the point is at the zero
  label.renderOrder = active ? 3 : 2;
  label.userData = { names, width, height };
  return label;
}

function wmScale() {
  const perPixel = 2 * Math.tan(camera.fov * Math.PI / 360) / (canvas.parentElement.clientHeight || 1);
  wmGroup.children.forEach(s => s.scale.set(s.userData.width * perPixel, s.userData.height * perPixel, 1));
}
new ResizeObserver(wmScale).observe(canvas.parentElement);
