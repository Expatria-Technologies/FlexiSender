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
  reader.onload=e=>processGcode(e.target.result,file.name);
  reader.readAsText(file);
}

function uploadAndOpenFile(input) {
  const file = input.files[0];
  if (!file) return;
  if (jobKeepsFile()) { input.value = ''; return; }

  // Load into sender immediately (same as Open)
  const reader = new FileReader();
  reader.onload = e => processGcode(e.target.result, file.name);
  reader.readAsText(file);

  // Derive HTTP base URL from WebSocket URL
  // ws://host:port  →  http://host:port
  // wss://host:port →  https://host:port
  const wsUrl = document.getElementById('wsUrl').value.trim();
  const httpUrl = wsUrl.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/+$/, '');
  const uploadUrl = httpUrl + '/upload';

  // Mark button as uploading
  const btn = document.querySelector('.upload-open-btn');
  btn.classList.add('uploading');
  btn.textContent = '⏳ UPLOADING…';

  log('info', `Uploading "${file.name}" (${(file.size/1024).toFixed(1)} KB) to ${uploadUrl}`);

  const formData = new FormData();
  formData.append('file', file, file.name);

  // Use XMLHttpRequest so we can track upload progress
  const xhr = new XMLHttpRequest();

  xhr.upload.addEventListener('progress', e => {
    if (e.lengthComputable) {
      const pct = Math.round(e.loaded / e.total * 100);
      btn.textContent = `⏳ ${pct}%…`;
    }
  });

  xhr.addEventListener('load', () => {
    btn.classList.remove('uploading');
    btn.textContent = '📤 UPLOAD & OPEN';
    if (xhr.status >= 200 && xhr.status < 300) {
      log('info', `✓ Upload complete: "${file.name}" saved to SD card`);
    } else {
      log('err', `Upload failed: HTTP ${xhr.status} ${xhr.statusText} — check controller is reachable and SD card is mounted`);
    }
    // Reset input so same file can be re-uploaded if needed
    input.value = '';
  });

  xhr.addEventListener('error', () => {
    btn.classList.remove('uploading');
    btn.textContent = '📤 UPLOAD & OPEN';
    log('err', `Upload failed: could not reach ${uploadUrl} — is the controller connected and does it have a web server?`);
    input.value = '';
  });

  xhr.addEventListener('timeout', () => {
    btn.classList.remove('uploading');
    btn.textContent = '📤 UPLOAD & OPEN';
    log('err', `Upload timed out — controller did not respond in time`);
    input.value = '';
  });

  xhr.timeout = 30000; // 30 s — generous for slow SD writes
  xhr.open('POST', uploadUrl);
  xhr.send(formData);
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

function processGcode(text, name) {
  if (jobKeepsFile()) return;   // a job can start while the file is being read
  gcodeLines=[]; gcodeLineNos=[];
  text.split('\n').forEach((l,i)=>{ l=l.trim(); if(l) { gcodeLines.push(l); gcodeLineNos.push(i+1); } });
  lineHead=0; segmentIndex=0; jobLast=null; jobWcs=null; executedFrom=0;
  slReset();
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

function updateProgress(cur,total) {
  const pct=total>0?(cur/total*100):0;
  document.getElementById('progressFill').style.width=pct.toFixed(1)+'%';
  document.getElementById('progressText').textContent=cur+' / '+total+' lines ('+pct.toFixed(0)+'%)';
}
