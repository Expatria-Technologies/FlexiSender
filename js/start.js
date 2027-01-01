// ═══════════════════════════════════════════════
// START — runs last, when every other file has loaded
// ═══════════════════════════════════════════════
log('info','FlexiSender ready — IOSender-compatible character-counting stream.');
log('info','Open a G-code file to preview the toolpath, then connect and run.');
updateRunButtons();

prbLoadState();
hmLoadState();
prbRender();
hmRender();
macRender();
mstRender();
