// ── Probing scripts that come with FlexiSender ────────────────────────────────
const PRB_DEFAULTS = {};     // file name → text, filled in by the files in probing-scripts/

// statusId: the status line that shows how it goes
function prbInstallMissing(statusId = 'macStatus') {
  return prbFileJob('Installing…', async () => {
    prbCheckUpload();
    macFiles = await macList(true);
    const missing = macMissingScripts();
    for (const [i, f] of missing.entries()) {
      prbFileStatus(`Uploading ${f} (${i + 1} of ${missing.length})…`, 'run', statusId);
      await macUpload(macFind(f) || f, PRB_DEFAULTS[f]);
    }
    return missing.length ? `${missing.length} scripts installed and checked` : 'Nothing to install. Scripts already on the controller were left as they are.';
  }, statusId);
}

// Brings every script to the default text. A routine that corrects its zero for a rotated WCS relies on
// the others, and probe_begin allows it to run there. So that one goes last, in case this is interrupted
function prbUpdateAll() {
  if (!confirm('Replace every probing script on the controller with the version in FlexiSender? Changes you made to them are lost.')) return;
  return macJob('Checking the scripts…', async () => {
    prbCheckUpload();
    macFiles = await macList(true);
    const names = Object.keys(PRB_DEFAULTS), old = [], last = 'probe_begin.macro';
    for (const f of [...names.filter(f => f !== last), last]) {
      if (!macMissing(f)) {
        const file = macFile(macFind(f));
        file.text = await prbReadText(file.path);
        if (file.text === PRB_DEFAULTS[f]) continue;
      }
      old.push(f);
    }
    for (const [i, f] of old.entries()) {
      macStatus(`Uploading ${f} (${i + 1} of ${old.length})…`, 'run');
      await macUpload(macFind(f) || f, PRB_DEFAULTS[f]);
    }
    names.forEach(f => { delete macDrafts[macFind(f)]; });
    return old.length ? `${old.length} scripts updated and checked` : 'All scripts were already up to date';
  });
}
