// ═══════════════════════════════════════════════
// CONSOLE
// ═══════════════════════════════════════════════
let conLines=0;
const CON_CLASS={tx:'con-tx',rx:'con-rx',ok:'con-ok',err:'con-err',info:'con-info',alarm:'con-alarm'};
const CON_MARK={tx:'→',rx:'←',ok:'✓',err:'✗',info:'ℹ',alarm:'⚠'};
function log(type,msg) {
  if(manualCmd&&type!=='tx')manualCmd.answered=true;
  // VERBOSE has already shown what was sent and received
  if(conVerbose&&(type==='tx'||type==='rx'||type==='ok'||msg===conRaw))return;
  conAdd(CON_CLASS[type]||'con-rx',CON_MARK[type]||'·',msg);
}

function conAdd(cls,pre,msg) {
  const out=document.getElementById('consoleOut');
  const div=document.createElement('div'); div.className='con-line';
  div.innerHTML='<span class="'+cls+'">'+pre+' '+esc(msg)+'</span>';
  out.appendChild(div); conLines++;
  if(cls==='con-tx')conTx=div;
  conTrim();
  conScroll();
}

// Lines of the job that are not executed yet don't count, so that those are never removed
function conTrim() {
  const out=document.getElementById('consoleOut');
  const max=(conFollow?consoleMaxLines:Math.max(consoleMaxLines,CON_READING_MAX))+conJob.length+conJobLeft;
  while(conLines>max){out.removeChild(out.firstChild);conLines--;}
}

// Shows the end of the log. During a job, that is where the machine is: the lines after it are only sent.
// Uses rAF, which avoids forcing a synchronous layout on every log line
function conScroll() {
  if(!conFollow||conScrolling)return;
  conScrolling=true;
  requestAnimationFrame(() => {
    conScrolling=false;
    if(!conFollow)return;
    const out=document.getElementById('consoleOut'), next=!conVerbose&&conJob.length&&conJob[0].el;
    const at=next?out.scrollTop+next.getBoundingClientRect().top-out.getBoundingClientRect().top-out.clientHeight/2:Infinity;
    out.scrollTop=Math.min(at,out.scrollHeight);
    conTop=out.scrollTop; conHeight=out.clientHeight;
  });
}

// ── Lines of the job: sent or executed ────────────────────────────────────────
// An ok only says that grblHAL has read a line. Its moves wait in the planner, and Bf: in the status
// report gives the free places there. The last lines that together fill the used places are still to come
let conTx=null;                // the last line shown as sent
let conJob=[];                 // { el, blocks, read } of the lines sent and not executed, oldest first
let conJobLeft=0;              // lines of the last job that were sent and never executed
let conPlanner=0;              // places in the planner, the most that were ever free
let conResting=0;              // reports in a row that said Idle

// at: index of the program line. Without it, the line comes from START FROM LINE
function conJobSent(at) {
  conJob.push({ el:conTx, blocks:at===undefined?1:conLineBlocks(at), read:false });
}

// Places in the planner that a program line takes
function conLineBlocks(at) { return (toolpathLineMoves.get(at)||[]).reduce((n,arc)=>n+(arc?conArcBlocks(...arc):1),0); }

// As in mc_arc() of grblHAL, which cuts an arc into short lines
function conArcBlocks(radius,angle) {
  const tol=parseFloat(settingsValues[12])||0.002;
  return 2*radius>tol?Math.max(1,Math.floor(Math.abs(angle)/2*radius/Math.sqrt(tol*(2*radius-tol)))):1;
}

// A refused line is never executed, so it keeps its arrow
function conJobOnAnswer(raw) {
  const i=conJob.findIndex(l=>!l.read);
  if(i<0)return;
  if(raw==='ok')conJob[i].read=true; else conJob.splice(i,1);
}

function conJobOnStatus(parts) {
  conResting=parts[0]==='Idle'?conResting+1:0;
  const bf=parts.find(p=>p.startsWith('Bf:')), free=bf?parseInt(bf.slice(3)):NaN;
  if(free>conPlanner)conPlanner=free;
  if(!conJob.length)return;
  let left=isNaN(free)?(conResting>1?0:Infinity):conPlanner-free;   // Bf: can be turned off in $10
  let done=conJob.findIndex(l=>!l.read);
  if(done<0)done=conJob.length;
  while(done>0&&left>0)left-=conJob[--done].blocks;
  if(!done)return;
  conJob.splice(0,done).forEach(({el})=>{
    const text=el.firstChild;
    text.classList.add('con-done');
    text.textContent=CON_MARK.ok+text.textContent.slice(1);
  });
  conTrim();
  conScroll();
}

// After a stop, the lines that were not executed keep their arrow, and the ones before them stay in the log
function conJobClear() { conJobLeft+=conJob.length; conJob=[]; conResting=0; }

function conJobStart() { conJobClear(); conJobLeft=0; conToEnd(); }

// ── Verbose ───────────────────────────────────────────────────────────────────
// Shows everything that goes over the connection, also the status reports and file transfers
let conVerbose=false;
let conRaw=null;               // the received line that is being handled, so that log() doesn't repeat it
let conLinkBuf='';             // start of a line received during a file transfer
let conFollow=true;            // false while the user has scrolled to read something
let conTop=0, conHeight=0;     // scroll position and height of the log when it last scrolled
let conScrolling=false;        // a scroll to the end is on its way
const CON_READING_MAX=2000;    // lines kept while the user has scrolled up, so that they don't move away

const CON_REALTIME={
  '?':'status report','!':'feed hold','~':'cycle start','\x18':'reset','\x19':'stop',
  '\x80':'status report','\x85':'jog cancel','\x87':'full status report',
  '\x90':'feed 100%','\x91':'feed +10%','\x92':'feed -10%','\x93':'feed +1%','\x94':'feed -1%',
  '\x95':'rapid 100%','\x96':'rapid 50%','\x97':'rapid 25%',
  '\x99':'spindle 100%','\x9A':'spindle +10%','\x9B':'spindle -10%','\x9C':'spindle +1%','\x9D':'spindle -1%',
  '\x9E':'spindle stop','\xA0':'flood','\xA1':'mist','\xA3':'tool change acknowledged',
};
const CON_CONTROL={'\x04':'EOT','\x06':'ACK','\x15':'NAK','\x18':'CAN'};

function conHex(c){return '0x'+c.charCodeAt(0).toString(16).toUpperCase().padStart(2,'0');}
function conPrintable(s){return s.replace(/[^\x20-\x7E\u00A0-\uFFFF]/g,c=>'<'+(CON_CONTROL[c]||conHex(c))+'>');}

// data: text or bytes, as handed to the connection
function conSent(data) {
  if(!conVerbose)return;
  if(typeof data!=='string'){
    if(data.length>2){conAdd('con-rt','→',`[YMODEM packet ${data[1]}, ${data.length} bytes]`);return;}
    data=String.fromCharCode(...data);
  }
  if(data==='\n')conAdd('con-rt','→','(empty line)');
  else if(data.endsWith('\n'))conAdd('con-tx','→',conPrintable(data.slice(0,-1)));
  else if(link&&link.ymodem)conAdd('con-rt','→',conPrintable(data));
  else conAdd('con-rt','→',(/[!-~]/.test(data)?data:conHex(data))+(CON_REALTIME[data]?' ('+CON_REALTIME[data]+')':''));
}

function conReceived(line) {
  if(!conVerbose)return;
  const type=line==='ok'?'ok':/^error:/.test(line)?'err':/^ALARM:/.test(line)?'alarm':line[0]==='['?'info':line[0]==='<'?'rt':'rx';
  conAdd('con-'+type,'←',conPrintable(line));
}

// During a file transfer the input is not only lines: YMODEM answers with single characters
function conLinkReceived(text) {
  if(!conVerbose)return;
  const lines=(conLinkBuf+text).split('\n');
  conLinkBuf=lines.pop();
  if(link.ymodem&&conLinkBuf){lines.push(conLinkBuf);conLinkBuf='';}
  lines.map(l=>l.trim()).filter(Boolean).forEach(conReceived);
}

function conSetVerbose(on) {
  conVerbose=on; conLinkBuf='';
  document.getElementById('conVerbose').checked=on;
  if(!on)conToEnd();
  modSaveState();
}

function conToEnd() {
  conFollow=true;
  conTrim();
  conScroll();
}

// The next line comes too soon to read an earlier one, so scrolling stops the log from following.
// Scrolling to the end, a command or a new job starts it again
function conOnScroll() {
  const out=document.getElementById('consoleOut'), top=out.scrollTop, moved=top-conTop, sized=out.clientHeight!==conHeight;
  conTop=top; conHeight=out.clientHeight;
  if(conScrolling||sized)return;
  if(!conFollow){if(moved>0&&conAtEnd(100))conToEnd();}   // new lines keep moving the end away
  else if(Math.abs(moved)>=5)conFollow=false;
}

function conAtEnd(margin) {
  const out=document.getElementById('consoleOut');
  return out.scrollHeight-out.scrollTop-out.clientHeight<margin;
}

// The wheel or a finger moves the log only a little at first, and the next line would undo that
function conOnScrollStart(e) {
  const out=document.getElementById('consoleOut');
  if(out.scrollHeight>out.clientHeight&&!(e.deltaY>0&&conAtEnd(5)))conFollow=false;
}

function esc(s){return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
function clearConsole(){document.getElementById('consoleOut').innerHTML='';conLines=0;conFollow=true;conJobClear();conJobLeft=0;}

function sendManual() {
  const inp = document.getElementById('conInput');
  const cmd = inp.value.trim();
  if (!cmd) return;
  if (!conFollow) conToEnd();
  const m = manualCmd = { answered: false };
  m.done = raw => {
    // grblHAL refuses G-code after an error until it gets an empty line. A manual
    // tool change sends that itself, see tcOnManualAnswer().
    if (raw !== 'ok' && !tcManual()) cmdSend('', null, { quiet: true });
    if (m !== manualCmd) return;
    if (!m.answered) log('ok', 'ok');
  };
  if (sendCmd(cmd, m.done)) {   // a refused command stays in the line
    cmdHistory = [cmd, ...cmdHistory.filter(c => c !== cmd)];
    histIdx = -1; inp.value = '';
  }
  updateKbdDisplay();
}

// Put an earlier command in the console line, to change it or send it again
function conRecall(cmd) {
  document.getElementById('conInput').value = cmd;
  histIdx = -1;
  updateKbdDisplay();
}

function conLogTap(e) {
  const line = e.target.closest('.con-tx');
  if (!line || String(getSelection())) return;   // selecting text to copy
  conRecall(line.textContent.slice(2));
  if (e.pointerType === 'mouse') document.getElementById('conInput').focus();   // by touch, this would open the tablet's keyboard
}

function handleConInput(e) {
  const inp = document.getElementById('conInput');
  if (e.key === 'Enter') { sendManual(); return; }
  if (e.key === 'ArrowUp')   { histIdx = Math.min(histIdx + 1, cmdHistory.length - 1); inp.value = cmdHistory[histIdx] || ''; }
  if (e.key === 'ArrowDown') { histIdx = Math.max(histIdx - 1, -1); inp.value = histIdx >= 0 ? cmdHistory[histIdx] : ''; }
}
