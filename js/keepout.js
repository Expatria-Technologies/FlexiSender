// ═══════════════════════════════════════════════
// KEEPOUT — the ATCi plugin's keepout zone around the tool rack, in the 3D view
// ═══════════════════════════════════════════════
// $683 bit 0 turns the zone on, $684 to $687 are its corners in machine coordinates (mm).
// The plugin switches it off for a while, for example during a tool change. The ATCI:
// field, which it adds to every status report, has an E while the zone is enforced.
const KEEP_SETTINGS = [683, 684, 685, 686, 687];
let keepFlags = null;            // from ATCI:, null when the controller has no ATCi plugin
let keepShown = '';              // what the zone was drawn from
const keepGroup = new THREE.Group();
scene.add(keepGroup);

function keepOnStatus(parts) {
  const field = parts.find(p => p.startsWith('ATCI:'));
  if (!field) return;
  keepFlags = field.slice(5);
  keepRender();
}

function keepOnClose() {
  keepFlags = null;
  KEEP_SETTINGS.forEach(id => delete settingsValues[id]);
  keepRender();
}

function keepRender() {
  const [set, x1, y1, x2, y2] = KEEP_SETTINGS.map(id => parseFloat(settingsValues[id]));
  // The plugin takes the corners in any order
  const xMin = Math.min(x1, x2), xMax = Math.max(x1, x2), yMin = Math.min(y1, y2), yMax = Math.max(y1, y2);
  const on = keepFlags !== null && keepFlags.includes('E');
  const exists = keepFlags !== null && (set & 1) && xMax > xMin && yMax > yMin;
  const shown = exists ? [xMin, xMax, yMin, yMax, on].join() : '';
  if (shown === keepShown) return;
  keepShown = shown;

  keepGroup.children.forEach(o => { o.geometry.dispose(); o.material.dispose(); });
  keepGroup.clear();
  if (!exists) return;

  // Red while enforced, gray while the plugin has it switched off. Drawn over the grid and under
  // everything else by order, because from far away the depth is too coarse to keep them apart
  const material = color => ({ color, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(xMax - xMin, yMax - yMin), new THREE.MeshBasicMaterial(material(on ? 0x471c23 : 0x1c1d27)));
  fill.rotation.x = -Math.PI / 2;
  fill.position.set((xMin + xMax) / 2, 0, -(yMin + yMax) / 2);
  fill.renderOrder = -2;
  const corners = [[xMin, yMin], [xMax, yMin], [xMax, yMax], [xMin, yMax]].map(([x, y]) => new THREE.Vector3(x, 0, -y));
  const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(corners), new THREE.LineBasicMaterial(material(on ? 0xef4444 : 0x94a3b8)));
  outline.renderOrder = -1;
  keepGroup.add(fill, outline);
}
