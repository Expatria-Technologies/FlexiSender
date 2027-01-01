// ═══════════════════════════════════════════════
// TABS
// ═══════════════════════════════════════════════
let _camTabInited = false;
function switchTab(tab) {
  // Refuse to switch to a locked tab (options tab is always unlockable)
  if (tab !== 'options' && _lockedTabs.has(tab)) return;
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.getElementById('tab-' + tab).classList.add('active');
  document.getElementById('tabpanel-' + tab).classList.add('active');
  if (tab === 'settings' && !settingsLoaded && connected) loadSettings();
  if (tab === 'camera' && !_camTabInited) { _camTabInited = true; initCameraTab(); }
  if (tab === 'tooltable') loadToolTable();
  if (tab === 'macros') macReadWhenFree();
  if (tab === 'probing') macCheckCard();
}
