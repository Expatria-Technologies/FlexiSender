// ═══════════════════════════════════════════════
// FILE LOADING
// ═══════════════════════════════════════════════
// The job is sent from the loaded file, so another one can't replace it while it runs
function jobKeepsFile() {
  if (running) log('err', 'A job is running. Stop it before you open another file');
  return running;
}

function loadFile(input) {
  const file=input.files[0]; if(!file) return;
  input.value='';   // or choosing the same file again would do nothing
  openFile(file);
}

function openFile(file) {
  if (jobKeepsFile()) return;
  const reader=new FileReader();
  reader.onload=e=>processGcode(e.target.result,file.name,file.size);
  reader.readAsText(file);
}

async function uploadAndOpenFile(input) {
  const file = input.files[0];
  if (!file) return;
  input.value = '';
  if (jobKeepsFile()) return;
  openFile(file);
  const problem = connected ? controllerBusy() : 'Not connected';
  if (problem) { log('err', problem + '. The file was opened, but not uploaded'); return; }

  const btn = document.querySelector('.upload-open-btn'), label = btn.textContent;
  btn.classList.add('uploading');
  await prbFileJob('Uploading ' + file.name + '…', async () => {
    prbCheckUpload('The file was opened, but not uploaded.');
    fileCheckName(file.name);
    const data = new Uint8Array(await file.arrayBuffer());
    log('info', `Uploading "${file.name}" (${fmtBytes(data.length)}) to the SD card`);
    await ymodemSend('/' + file.name, data, sent => { btn.textContent = `⏳ ${Math.round(sent / data.length * 100)}%…`; });
    const files = sdPrograms(await fileList()), saved = files.find(f => f.name.toLowerCase() === file.name.toLowerCase());
    sdShowFiles(files, saved && saved.name);
    if (saved && saved.size !== data.length) throw new Error(`${file.name} has ${saved.size} bytes on the card instead of ${data.length}. Upload it again.`);
    log('info', `✓ Upload complete: "${file.name}" saved to the SD card`);
    return file.name + ' is on the card';
  }, 'sdStatus');
  btn.classList.remove('uploading');
  btn.textContent = label;
}

// A file dropped on the RUN page opens like OPEN. Anywhere else it is ignored, because the
// browser would leave this page to show the file, and lose the connection.
function dropOnRun(e) { return !!e.target.closest && !!e.target.closest('#tabpanel-run'); }
function dropMark(on) { document.querySelector('.viewport-wrap').classList.toggle('drag', on); }
window.addEventListener('dragover', e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  const open = dropOnRun(e) && !running;
  e.dataTransfer.dropEffect = open ? 'copy' : 'none';
  dropMark(open);
});
window.addEventListener('dragleave', e => { if (!e.relatedTarget) dropMark(false); });
window.addEventListener('drop', e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  dropMark(false);
  if (dropOnRun(e) && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
});

function processGcode(text, name, size) {
  if (jobKeepsFile()) return;   // a job can start while the file is being read
  gcodeLines=[]; gcodeLineNos=[];
  text.split('\n').forEach((l,i)=>{ l=l.trim(); if(l) { gcodeLines.push(l); gcodeLineNos.push(i+1); } });
  lineHead=0; segmentIndex=0; jobLast=null; jobWcs=null; executedFrom=0;
  slReset();
  hmOnProgram(text, name, size);
  sdOnProgram(text, name, size);
  document.getElementById('fileName').textContent=name;
  updateProgress(0,gcodeLines.length);

  // Parse toolpath
  const result = parseProgram();
  totalMoves = result.cutCount;
  totalRapids = result.rapidCount;

  placeJob();
  fitView();

  document.getElementById('btnStart').disabled=false;
  document.getElementById('vpStats').innerHTML=
    `X: 0.000&nbsp;&nbsp;Y: 0.000&nbsp;&nbsp;Z: 0.000<br>CUTS: ${totalMoves}&nbsp;&nbsp;RAPIDS: ${totalRapids}`;
  log('info','Loaded: '+name+' ('+gcodeLines.length+' lines, '+totalMoves+' cuts, '+totalRapids+' rapids)');

  if (result.badArcs.length)
    log('err', result.badArcs.length + ' arc(s) are not valid and are drawn as straight lines. The controller will reject them. First: ' + result.badArcs[0]);

  setProgLimits(result.limits);
}

// about: the line is an estimate
function updateProgress(cur,total,about) {
  const pct=total>0?(cur/total*100):0;
  document.getElementById('progressFill').style.width=pct.toFixed(1)+'%';
  document.getElementById('progressText').textContent=(about?'≈ ':'')+cur+' / '+total+' lines ('+pct.toFixed(0)+'%)';
}
