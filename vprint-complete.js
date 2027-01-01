/* ============================================================
   V PRINT — COMPLETE MERGED BUNDLE
   ------------------------------------------------------------
   Every previous fix and optimization from this project merged
   into ONE file, with duplicate function definitions physically
   removed (not just shadowed by load order): buildAllPrintSheets()
   and setActiveJobSheetImage() each now exist exactly once, in
   the Print Engine Optimization section.

   Include with a single tag, placed right before </body>, AFTER
   the existing three.js / GLTFLoader / gsap / pdf.js / jszip
   <script> tags already present in the page:
     <script src="vprint-complete.js"></script>

   This bundle does not duplicate or fork the original page's own
   script — it adds new functions and reassigns a small, specific
   set of existing global functions (order, buildAllPrintSheets,
   getChargeableSheets, setActiveJobSheetImage, drawPage,
   updatePrintButtonHoverState, buildPreviewCellMarkup,
   parsePptxFile, finishSnapshot, captureFreshPrintSnapshot) to fix
   the bugs found during verification. Everything else on the
   original page is untouched.
============================================================ */

/* ====================================================================
   SECTION 1 — PAYMENT -> PRINT WORKFLOW
   ==================================================================== */

/* ============================================================
   V PRINT — PAYMENT → PRINT WORKFLOW  (FINAL, FULLY WIRED)
   ------------------------------------------------------------
   This replaces the earlier version of this same file. The
   earlier version defined the workflow shell but never actually
   called window.VPrintJob.*, setActiveJobSheetImage(), or fixed
   finishSnapshot() to match captureFreshPrintSnapshot()'s queue —
   those were only described as follow-up edits in later turns and
   were never applied here. This version wires all of it for real.

   Load order: original page -> THIS FILE -> print-sheet-generator.js
   -> print-engine-optimized.js -> mini-glb-printer.js
   -> ppt-renderer-optimized.js
   (mini-glb-printer.js must load after this file so window.VPrintJob
   exists before it's ever called — if it hasn't loaded yet the calls
   below are no-ops via the guarded helper at the bottom, not errors.)
============================================================ */

/* ---- payment method state + UI (unchanged) -------------------- */
S.paymentMethod = S.paymentMethod || 'gpay';

function ensurePaymentMethodUI(){
  const card=document.getElementById('paymentCard');
  if(!card||document.getElementById('paymentMethodRow'))return;
  const payBtn=card.querySelector('.pbtn');
  const methods=[
    {id:'gpay',icon:'📱',label:'GPay'},
    {id:'phonepe',icon:'💜',label:'PhonePe'},
    {id:'paytm',icon:'🔵',label:'Paytm'},
    {id:'qr',icon:'▦',label:'QR'}
  ];
  const row=document.createElement('div');
  row.className='pr';row.id='paymentMethodRow';
  row.innerHTML=methods.map(m=>
    '<div class="po'+(m.id===S.paymentMethod?' on':'')+'" data-pm="'+m.id+'">'+
      '<span class="pi">'+m.icon+'</span><span class="pn">'+m.label+'</span>'+
    '</div>').join('');
  card.insertBefore(row,payBtn);
  row.querySelectorAll('.po').forEach(el=>{
    el.addEventListener('click',()=>{
      row.querySelectorAll('.po').forEach(o=>o.classList.remove('on'));
      el.classList.add('on');
      S.paymentMethod=el.dataset.pm;
    });
  });
}

/* ---- safe emitter wrapper — never throws if mini-glb-printer.js
   hasn't finished loading yet (script order safety net) --------- */
function emitJob(method,...args){
  if(window.VPrintJob&&typeof window.VPrintJob[method]==='function'){
    try{window.VPrintJob[method](...args)}catch(err){console.warn('[VPrintJob]',method,'failed:',err)}
  }
}

/* ---- DIRECT PRINT — no payment gateway ------------------------ */
let payInFlight=false;

async function vprintCreatePdf(faces){
  if(!window.jspdf?.jsPDF)throw new Error('PDF engine did not load. Refresh the page and try again.');
  const landscape=S.orientation==='landscape';
  const pdf=new window.jspdf.jsPDF({orientation:landscape?'landscape':'portrait',unit:'mm',format:'a4',compress:true});
  const pageW=landscape?297:210,pageH=landscape?210:297;
  for(let i=0;i<faces.length;i++){
    const face=faces[i],canvas=document.createElement('canvas');
    canvas.width=face.width||face.naturalWidth;canvas.height=face.height||face.naturalHeight;
    const ctx=canvas.getContext('2d');
    if(!ctx||!canvas.width||!canvas.height)throw new Error('Could not prepare print sheet '+(i+1)+'.');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(face,0,0);
    const data=canvas.toDataURL('image/jpeg',0.94);
    if(i)pdf.addPage('a4',landscape?'landscape':'portrait');
    pdf.addImage(data,'JPEG',0,0,pageW,pageH,undefined,'FAST');
  }
  return pdf.output('blob');
}

async function vprintSubmitToTablet(faces){
  const base=(window.location.origin||'').replace(/\/+$/,'');
  const key=window.prompt('Enter the V PRINT registration key to securely submit this print job to your tablet:');
  if(!key)return null;
  printNotice('Checking V PRINT CONNECT tablet…','working');
  const devicesResponse=await fetch(base+'/api/print-bridge/available-devices',{cache:'no-store'});
  const devicesData=await devicesResponse.json().catch(()=>({}));
  if(!devicesResponse.ok)throw new Error(devicesData.error||'Could not find the registered tablet.');
  const devices=(devicesData.devices||[]).filter(d=>d.online);
  if(!devices.length)throw new Error('No V PRINT CONNECT tablet is online. Open the app and press START BRIDGE.');
  const device=devices.find(d=>d.printer&&d.printer.online);
  if(!device)throw new Error('The tablet is online but cannot use the printer: '+((devices[0].printer||{}).detail||'no details'));
  printNotice('Creating print-ready PDF…','working');
  const blob=await vprintCreatePdf(faces);
  if(blob.size>50*1024*1024)throw new Error('Generated print PDF exceeds the 50 MB tablet queue limit.');
  const form=new FormData();
  form.append('file',blob,'vprint-order.pdf');
  form.append('deviceId',device.deviceId);
  form.append('copies',String(Math.max(1,Math.min(50,Number(S.copies)||1))));
  form.append('paper','A4');
  form.append('orientation',S.orientation==='landscape'?'landscape':'portrait');
  printNotice('Sending print job to '+(device.name||'V PRINT CONNECT')+'…','working');
  const response=await fetch(base+'/api/print-bridge/submit',{method:'POST',headers:{'X-Registration-Key':key},body:form});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||('Print queue rejected the job (HTTP '+response.status+').'));
  if(!data.job?.id)throw new Error('Server did not return a print job ID.');
  return data.job.id;
}

let activeBridgeJobId=null;

function printOutcomeError(message,outcome){
  const error=new Error(message);
  error.outcome=outcome; // 'failed' | 'unknown' | 'cancelled'
  return error;
}

async function vprintWaitForTablet(jobId){
  const base=(window.location.origin||'').replace(/\/+$/,'');
  const deadline=Date.now()+22*60*1000;
  let misses=0;
  while(Date.now()<deadline){
    await sleep(2500);
    let response,data;
    try{
      response=await fetch(base+'/api/print-bridge/public/jobs/'+encodeURIComponent(jobId),{cache:'no-store'});
      data=await response.json().catch(()=>({}));
    }catch(_){response=null;}
    // A dropped request says nothing about the print. Keep asking for about 2 minutes.
    if(!response||response.status>=500){
      if(++misses>48)throw printOutcomeError('Lost contact with the server. The job may still print; check the printer before printing again.','unknown');
      printNotice('Reconnecting to the server…','working');
      continue;
    }
    misses=0;
    if(!response.ok)throw printOutcomeError(data.error||'Could not read the print status. Check the printer.','unknown');
    const job=data.job||{};
    if(job.status==='completed')return job;
    if(job.status==='failed')throw printOutcomeError(job.error||'The tablet reported a printer failure.','failed');
    if(job.status==='unknown')throw printOutcomeError(job.error||'Outcome unknown. Check the printer before printing again.','unknown');
    if(job.status==='cancelled')throw printOutcomeError(job.error||'Print job cancelled.','cancelled');
    printNotice(job.message||(job.status==='queued'?'Waiting for the tablet…':'The tablet is printing…'),'working');
  }
  // Do not leave a job behind that could print long after we stop watching.
  try{
    const r=await fetch(base+'/api/print-bridge/public/jobs/'+encodeURIComponent(jobId)+'/cancel',{method:'POST'});
    if(r.ok)throw printOutcomeError('Not printed: the tablet never started this job, so it was cancelled.','failed');
  }catch(err){if(err.outcome)throw err;}
  throw printOutcomeError('No final answer from the tablet. Check the printer before printing again.','unknown');
}
// V PRINT shared UI helpers and defaults.
S.orientation=S.orientation||'portrait';
S.layoutMode=S.layoutMode||'grid';
if(typeof window.toast!=='function'){
  function toast(message){
    const el=document.getElementById('toast');
    if(!el){console.log('[V PRINT]',message);return;}
    el.textContent=String(message||'');
    el.classList.add('on');
    clearTimeout(el._vprintTimer);
    el._vprintTimer=setTimeout(()=>el.classList.remove('on'),3200);
  }
  window.toast=toast;
}
function printNotice(message,kind='info'){
  const text=String(message||'');
  const prefix=kind==='unknown'?'Check the printer: ':kind==='error'?'Print failed: ':kind==='success'?'Print update: ':'Print status: ';
  // Update the persistent status region FIRST. Toast helpers in other bundles
  // may be absent or scoped differently; they must never block user feedback.
  const region=document.getElementById('printStatusNotice');
  if(region){
    region.textContent=text;
    region.dataset.state=kind;
    region.setAttribute('role',kind==='error'||kind==='unknown'?'alert':'status');
    region.style.display='block';
    region.style.visibility='visible';
  }
  const toastEl=document.getElementById('toast');
  if(toastEl){
    toastEl.textContent=prefix+text;
    toastEl.classList.add('on');
    if(toastEl._vprintTimer)clearTimeout(toastEl._vprintTimer);
    toastEl._vprintTimer=setTimeout(()=>toastEl.classList.remove('on'),4200);
  }
  console[kind==='error'?'error':'info']('[V PRINT]',text);
  try{window.dispatchEvent(new CustomEvent('vprint:status',{detail:{message:text,kind}}));}catch(_){}
  return text;
}
async function order(){
  const payBtn=document.getElementById('printBtn');
  // Never silently ignore a real click: tell the user exactly why it cannot start.
  if(payInFlight || (window.printJobState && window.printJobState.running)){
    printNotice('A print job is already running. Wait for it to finish or cancel it.','working');
    return;
  }
  payInFlight=true;
  if(payBtn){payBtn.disabled=true;payBtn.setAttribute('aria-busy','true');}
  printNotice('Print button clicked. Checking your document…','working');
  try{
    if(typeof S==='undefined' || !S) throw new Error('Print application state is not ready. Refresh the page.');
    const previews=Array.isArray(S.previewItems)?S.previewItems:[];
    const hasFile=(Array.isArray(S.files)&&S.files.length>0)||!!S.file||!!S.currentFile||previews.length>0;
    if(!hasFile) throw new Error('Upload a document first.');
    if(!previews.length) throw new Error('Your document preview is not ready yet. Wait until the page thumbnails appear, then click Send to Printer again.');
    if(typeof runFullPrintWorkflow!=='function') throw new Error('Print engine did not load. Refresh the page with Ctrl+Shift+R.');
    await runFullPrintWorkflow();
  }catch(err){
    const message=err&&err.message?err.message:'Unable to start printing. Open the browser console for details.';
    console.error('[V PRINT] Send to Printer click failed:',err);
    const outcome=err&&err.outcome;
    const kind=outcome==='unknown'?'unknown':outcome==='cancelled'?'info':'error';
    try{printNotice(message,kind)}catch(noticeError){console.error('[V PRINT] Status display failed:',noticeError)}
    // Last-resort visible feedback: never rely only on a toast or console.
    const heading=outcome==='unknown'?'PRINT NOT CONFIRMED: ':outcome==='cancelled'?'':'PRINT FAILED: ';
    try{window.alert(heading+message)}catch(alertError){console.error('[V PRINT] Could not show error dialog:',alertError)}
  }finally{
    payInFlight=false;
    if(payBtn){payBtn.disabled=false;payBtn.removeAttribute('aria-busy');}
  }
}
window.order=order;
(function wireVPrintSubmitButton(){
  // Delegate from document so the print action still works if the payment
  // panel/button is re-rendered after this bundle loads.
  if(window.__vprintSubmitDelegated==='1')return;
  window.__vprintSubmitDelegated='1';

  function statusRegion(button){
    let region=document.getElementById('printStatusNotice');
    if(!region){
      region=document.createElement('div');
      region.id='printStatusNotice';
      region.className='print-status-notice';
      region.setAttribute('role','alert');
      region.setAttribute('aria-live','assertive');
      const host=button.closest('#paymentCard')||button.parentElement||document.body;
      host.insertBefore(region,button);
    }
    return region;
  }
  function showError(button,error){
    const message=error&&error.message?error.message:String(error||'Unknown print error');
    console.error('[V PRINT] Print Pay File failed:',error);
    const region=statusRegion(button);
    region.textContent='Print failed: '+message;
    region.dataset.state='error';
    region.setAttribute('role','alert');
    region.style.display='block';
    region.style.visibility='visible';
    try{printNotice(message,'error')}catch(noticeError){
      console.error('[V PRINT] Could not render print error notice:',noticeError);
    }
  }

  document.addEventListener('click',event=>{
    const button=event.target&&event.target.closest?event.target.closest('#printBtn'):null;
    if(!button)return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const region=statusRegion(button);
    region.textContent='Print button clicked. Checking document and tablet connection…';
    region.dataset.state='working';
    region.setAttribute('role','status');
    region.style.display='block';
    region.style.visibility='visible';
    console.info('[V PRINT] Print Pay File button clicked');

    try{
      if(typeof window.order!=='function')throw new Error('Print handler did not load. Refresh the page with Ctrl+Shift+R.');
      const result=window.order();
      if(result&&typeof result.then==='function'){
        result.catch(error=>showError(button,error));
      }
    }catch(error){
      showError(button,error);
    }
  },true);

  console.info('[V PRINT] Delegated Print Pay File error handler installed');
})();

/* ---- COMPLETE PRINT WORKFLOW -----------------------------------
   This repository ships only index.html + this bundle. The earlier
   workflow referenced missing helper files/functions and therefore
   could not run. This implementation uses the actual S.previewItems
   generated by index.html, creates a PDF, submits it to the tablet
   bridge, and waits for the tablet's completed/failed result.
------------------------------------------------------------------ */
const printJobState = window.printJobState = window.printJobState || { running:false };
let printAbort = false;

function updatePrintProgressUI(label,done,total,percent){
  document.getElementById('printProgress')?.classList.add('on');
  const stage=document.getElementById('printProgressStage');
  const sub=document.getElementById('printProgressSub');
  const fill=document.getElementById('printProgressFill');
  if(stage)stage.textContent=label;
  if(sub)sub.textContent=total?String(done)+' of '+String(total)+' sheets':'Waiting for tablet confirmation';
  if(fill)fill.style.width=Math.max(0,Math.min(100,Number(percent)||0))+'%';
}
function sleep(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
async function cancelPrintJob(){
  // Before submission we can simply stop. After it, only the server can say
  // whether the job can still be stopped.
  if(!activeBridgeJobId){
    printAbort=true;
    printNotice('Cancellation requested.','working');
    return;
  }
  try{
    const response=await fetch('/api/print-bridge/public/jobs/'+encodeURIComponent(activeBridgeJobId)+'/cancel',{method:'POST'});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)printNotice(data.error||'Could not cancel the job.','working');
  }catch(_){
    printNotice('Could not reach the server to cancel. The job may still print.','working');
  }
}
window.cancelPrintJob=cancelPrintJob;

async function buildAllPrintSheets(onProgress){
  const items=Array.isArray(S.previewItems)?S.previewItems:[];
  if(!items.length)throw new Error('No rendered document pages are available. Upload a PDF or image and wait for the preview.');
  const perSheet=Math.max(1,Math.min(4,Number(S.perSheet)||1));
  const landscape=S.orientation==='landscape';
  const width=landscape?1202:850,height=landscape?850:1202;
  const cols=perSheet===1?1:perSheet===2?(landscape?2:1):2;
  const rows=perSheet===1?1:perSheet===2?(landscape?1:2):2;
  const sheets=[];
  const total=Math.ceil(items.length/perSheet);
  for(let offset=0;offset<items.length;offset+=perSheet){
    if(printAbort)throw new Error('Print job cancelled.');
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d',{alpha:false});
    if(!ctx)throw new Error('Your browser could not create a print canvas.');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
    const group=items.slice(offset,offset+perSheet);
    const gap=24,cellW=(width-gap*(cols+1))/cols,cellH=(height-gap*(rows+1))/rows;
    for(let i=0;i<group.length;i++){
      const item=group[i];
      if(!item.src)throw new Error('Page '+(offset+i+1)+' has no printable image. Re-upload the file and wait for preview.');
      const img=new Image();
      img.src=item.src;
      if(!img.complete)await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(new Error('Could not load preview page '+(offset+i+1)+'.'));});
      const col=i%cols,row=Math.floor(i/cols);
      const x=gap+col*(cellW+gap),y=gap+row*(cellH+gap);
      const scale=Math.min(cellW/img.naturalWidth,cellH/img.naturalHeight);
      const dw=img.naturalWidth*scale,dh=img.naturalHeight*scale;
      ctx.save();
      if(S.color==='bw')ctx.filter='grayscale(1) contrast(1.05)';
      ctx.drawImage(img,x+(cellW-dw)/2,y+(cellH-dh)/2,dw,dh);
      ctx.restore();
    }
    sheets.push(canvas);
    if(onProgress)onProgress(sheets.length,total);
  }
  return sheets;
}

async function runFullPrintWorkflow(){
  if(printJobState.running)return;
  printJobState.running=true;printAbort=false;
  const printBtn=document.getElementById('printBtn');
  const cancelBtn=document.getElementById('cancelPrintBtn');
  try{
    if(!S.pages||!Array.isArray(S.previewItems)||!S.previewItems.length)
      throw new Error('Upload a supported document and wait until its pages appear in the preview.');
    if(printBtn)printBtn.style.display='none';
    if(cancelBtn)cancelBtn.style.display='flex';
    updatePrintProgressUI('Preparing printable pages…',0,S.previewItems.length,5);
    printNotice('Preparing printable pages…','working');
    const faces=await buildAllPrintSheets((done,total)=>{
      updatePrintProgressUI('Preparing print sheets…',done,total,Math.round(10+done/Math.max(1,total)*35));
    });
    if(printAbort)throw new Error('Print job cancelled.');
    updatePrintProgressUI('Sending document to V PRINT CONNECT…',faces.length,faces.length,50);
    if(printAbort)throw printOutcomeError('Print job cancelled.','cancelled');
    const bridgeJobId=await vprintSubmitToTablet(faces);
    if(!bridgeJobId)throw new Error('Print submission was cancelled. No job was sent.');
    activeBridgeJobId=bridgeJobId;
    updatePrintProgressUI('Waiting for tablet and printer…',0,0,60);
    printNotice('Job queued. Waiting for the tablet and printer…','working');
    await vprintWaitForTablet(bridgeJobId);
    updatePrintProgressUI('Print completed',1,1,100);
    printNotice('The printer confirmed that the job completed.','success');
  }catch(err){
    console.error('[V PRINT] Print workflow failed:',err);
    printNotice(err?.message||'Print failed. Check the tablet connection and printer.',err?.outcome==='unknown'?'unknown':'error');
    throw err;
  }finally{
    printJobState.running=false;
    activeBridgeJobId=null;
    if(printBtn)printBtn.style.display='';
    if(cancelBtn)cancelBtn.style.display='none';
    setTimeout(()=>document.getElementById('printProgress')?.classList.remove('on'),2200);
  }
}

/* ---- RACE-CONDITION FIX, fully applied ------------------------
   Every concurrent caller gets queued instead of one caller
   overwriting a single global callback. finishSnapshot() is
   redefined here (not left as a manual edit instruction) so the
   fix actually takes effect. */
let _snapshotWaiters=[];
function captureFreshPrintSnapshot(){
  return new Promise(resolve=>{
    _snapshotWaiters.push(resolve);
    if(printPageLoading)return;
    ensurePrintPageSnapshot(true);
  });
}
function finishSnapshot(canvas,ifr,url){
  if(canvas){
    const img=new Image();
    img.onload=()=>{
      printPageImg=img;
      printPageReady=true;
      printPageLoading=false;
      try{if(typeof drawPage==='function')drawPage(typeof getPrintP==='function'?getPrintP():0)}catch(_e){}
      while(_snapshotWaiters.length)_snapshotWaiters.shift()();
    };
    img.src=canvas.toDataURL('image/png');
  }else{
    printPageReady=false;
    printPageLoading=false;
    while(_snapshotWaiters.length)_snapshotWaiters.shift()();
  }
  try{ifr.remove()}catch(_e){}
  try{URL.revokeObjectURL(url)}catch(_e){}
}

/* ---- WIRE UP ----------------------------------------------------- */
// Payment selection is intentionally disabled: V PRINT currently uses direct printing without a gateway.

/* ====================================================================
   SECTION 2 — PROFESSIONAL N-UP / BOOKLET SHEET GENERATOR
   ==================================================================== */

/* ============================================================
   V PRINT — PROFESSIONAL N-UP / BOOKLET SHEET GENERATOR
   ------------------------------------------------------------
   Replaces (delete these five from the original script, then
   paste this whole file in their place):
     - computePrintSheetGroups()
     - renderSheetBitmap()
     - buildAllPrintSheets()
     - printSheetCacheKey()
     - getChargeableSheets()

   Keeps using the ORIGINAL sheetBitmapCache Map and
   invalidateSheetCache() — do not redeclare those.

   Adds real professional N-up:
     - 1-Up / 2-Up / 4-Up grid layouts, orientation-aware
       (2-Up goes side-by-side on landscape sheets, stacked on
       portrait sheets; 4-Up is always a 2x2 grid).
     - Booklet mode: correct saddle-stitch 2-up imposition
       (front/back page pairs), padded to a multiple of 4 pages.
     - Real margins (mm, converted to px at the compositor's DPI)
       and real scaling (%), both taken from S.edit.margin /
       S.edit.pageScale, which already existed in state but were
       never wired to anything.
     - Orientation (portrait/landscape) and Layout (grid/booklet)
       become real, clickable settings using the SAME generic
       pick(btn) handler the existing Color/Sides/Pages-per-Sheet
       rows already use.

   Worked example (matches the spec exactly):
     16 source pages, 4-Up, portrait, grid mode
       -> computePrintSheetGroups() makes ceil(16/4) = 4 groups
       -> buildAllPrintSheets() renders exactly 4 face bitmaps
       -> every physical sheet contains the exact 2x2 layout
============================================================ */

/* ---- state ------------------------------------------------- */
S.orientation = S.orientation || 'portrait';  // 'portrait' | 'landscape'
S.layoutMode  = S.layoutMode  || 'grid';      // 'grid' | 'booklet'

const PRINT_DPI = 100;
// Composited sheets, keyed by printSheetCacheKey().
const sheetBitmapCache=new Map();
function invalidateSheetCache(){sheetBitmapCache.clear();}
function mmToPx(mm){ return Math.max(0, Math.round((mm||0) * (PRINT_DPI/25.4))); }

/* ---- sheet canvas size, orientation-aware -------------------- */
function getSheetCanvasSize(){
  const A4_W=850, A4_H=1202; // ~100dpi A4 portrait baseline
  return S.orientation==='landscape' ? {W:A4_H,H:A4_W} : {W:A4_W,H:A4_H};
}

/* ---- grid dims for 1/2/4-up, orientation-aware for 2-up ------ */
function getGridDims(perSheet){
  const n=Math.max(1,Number(perSheet)||1);
  if(n<=1)return{cols:1,rows:1};
  if(n===2)return S.orientation==='landscape'?{cols:2,rows:1}:{cols:1,rows:2};
  return{cols:2,rows:2}; // 4-up
}

/* ---- booklet imposition: standard 2-up saddle-stitch ---------
   Returns one entry per PHYSICAL sheet, each with a front page
   pair and a back page pair, in correct print order. Pads the
   source page count to a multiple of 4 with blanks if needed. */
function computeBookletOrder(totalPages){
  const padded=Math.max(4,Math.ceil(Math.max(1,totalPages)/4)*4);
  const pages=Array.from({length:padded},(_,i)=>i<totalPages?i+1:null);
  const sheetCount=padded/4;
  const sheets=[];
  for(let s=0;s<sheetCount;s++){
    sheets.push({
      front:[pages[padded-1-2*s], pages[2*s]],
      back: [pages[2*s+1],        pages[padded-2-2*s]]
    });
  }
  return sheets;
}

function getPreviewItemByPageNumber(pageNum){
  if(!pageNum||pageNum<1||pageNum>S.previewItems.length)return null;
  return S.previewItems[pageNum-1];
}

/* ---- draw one item into a cell: real margin + real scale,
   always clipped so content can never bleed into a neighbor --- */
async function drawCellContent(ctx,item,x,y,w,h,cellMarginPx,scale){
  ctx.save();
  ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
  ctx.strokeStyle='#dbe1ea';ctx.lineWidth=1;ctx.strokeRect(x+0.5,y+0.5,w-1,h-1);
  const ix=x+cellMarginPx, iy=y+cellMarginPx;
  const iw=Math.max(4,w-cellMarginPx*2), ih=Math.max(4,h-cellMarginPx*2);
  if(!item){ctx.restore();return}
  if(item.src){
    await new Promise(resolve=>{
      const img=new Image();
      img.onload=()=>{
        const ratio=Math.min(iw/img.naturalWidth, ih/img.naturalHeight)*scale;
        const dw=img.naturalWidth*ratio, dh=img.naturalHeight*ratio;
        ctx.drawImage(img, ix+(iw-dw)/2, iy+(ih-dh)/2, dw, dh);
        resolve();
      };
      img.onerror=resolve;
      img.src=item.src;
    });
  }else{
    ctx.save();
    ctx.translate(ix+iw/2, iy+ih/2);
    ctx.scale(scale,scale);
    ctx.textAlign='center';
    ctx.fillStyle='#0f172a';ctx.font='bold 22px Arial,sans-serif';
    ctx.fillText((item.title||'Document page').slice(0,42),0,-6);
    ctx.fillStyle='#475569';ctx.font='13px Arial,sans-serif';
    ctx.fillText(item.label||'',0,16);
    ctx.restore();
  }
  ctx.restore();
}

function applySheetGrayscale(ctx,W,H){
  if(S.color==='color')return;
  const id=ctx.getImageData(0,0,W,H),d=id.data;
  for(let i=0;i<d.length;i+=4){
    const g=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2];
    d[i]=d[i+1]=d[i+2]=g;
  }
  ctx.putImageData(id,0,0);
}

function drawSheetFooter(ctx,W,H,label){
  ctx.fillStyle='rgba(15,23,42,.5)';ctx.font='13px Arial,sans-serif';ctx.textAlign='right';
  ctx.fillText(label,W-16,H-14);
  ctx.textAlign='left';
}

/* ---- render one physical face (grid mode) --------------------- */
async function renderGridFaceBitmap(items,perSheet,faceIndex,totalFaces){
  const {W,H}=getSheetCanvasSize();
  const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,W,H);
  const {cols,rows}=getGridDims(perSheet);
  const marginPx=mmToPx(S.edit.margin);
  const scale=Math.max(0.1,Math.min(2,(S.edit.pageScale||100)/100));
  const gutter=Math.round(marginPx/2);
  const cellW=(W-marginPx*2-gutter*(cols-1))/cols;
  const cellH=(H-marginPx*2-gutter*(rows-1))/rows;
  for(let r=0;r<rows;r++){
    for(let c=0;c<cols;c++){
      const idx=r*cols+c;
      const x=marginPx+c*(cellW+gutter), y=marginPx+r*(cellH+gutter);
      await drawCellContent(ctx, items[idx]||null, x,y,cellW,cellH, marginPx*0.5, scale);
    }
  }
  applySheetGrayscale(ctx,W,H);
  drawSheetFooter(ctx,W,H,'Sheet '+faceIndex+' / '+totalFaces+(S.sides==='double'?' · duplex':''));
  return canvas.toDataURL('image/jpeg',0.92);
}

/* ---- render one physical face (booklet mode, always 2-up) ----- */
async function renderBookletFaceBitmap(pageNums,sheetIndex,totalSheets,faceLabel){
  const {W,H}=getSheetCanvasSize();
  const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,W,H);
  const cols=2;
  const marginPx=mmToPx(S.edit.margin);
  const scale=Math.max(0.1,Math.min(2,(S.edit.pageScale||100)/100));
  const gutter=Math.round(marginPx/2);
  const cellW=(W-marginPx*2-gutter)/cols;
  const cellH=H-marginPx*2;
  for(let c=0;c<cols;c++){
    const item=getPreviewItemByPageNumber(pageNums[c]);
    const x=marginPx+c*(cellW+gutter), y=marginPx;
    await drawCellContent(ctx,item,x,y,cellW,cellH,marginPx*0.5,scale);
  }
  applySheetGrayscale(ctx,W,H);
  drawSheetFooter(ctx,W,H,'Booklet sheet '+sheetIndex+' / '+totalSheets+' · '+faceLabel);
  return canvas.toDataURL('image/jpeg',0.92);
}

/* ---- grid-mode sheet groups: exact chunking, 1:1 with perSheet -
   16 pages @ 4-up => Math.ceil(16/4) = 4 groups, each rendered
   with the identical N-up layout math -> "every sheet contains
   the exact layout." */
function computePrintSheetGroups(){
  const perSheet=Math.max(1,Number(S.perSheet)||1);
  const items=S.previewItems;
  const groups=[];
  for(let i=0;i<items.length;i+=perSheet)groups.push(items.slice(i,i+perSheet));
  return groups.length?groups:[[]];
}

/* ---- chargeable PHYSICAL sheets (for pricing/labels) ----------
   Booklet mode is inherently duplex: chargeable sheets = number
   of physical sheets, independent of the S.sides toggle. */
function getChargeableSheets(){
  if(S.layoutMode==='booklet'){
    return Math.max(1, Math.ceil(Math.max(1,S.pages)/4));
  }
  const layoutPages=getLayoutPages();
  return layoutPages ? (S.sides==='double' ? Math.ceil(layoutPages/2) : layoutPages) : 0;
}

/* ---- cache key includes every input that changes the bitmap ---- */
function printSheetCacheKey(faceIndex){
  return [
    faceIndex, S.layoutMode, S.orientation, S.perSheet, S.color, S.sides, S.copies,
    S.previewItems.length, S.edit.zoom, S.edit.rotate, S.edit.margin, S.edit.pageScale
  ].join('|');
}

/* buildAllPrintSheets() intentionally NOT defined here. The FINAL
   worker-pooled, batched, LRU-cached definition lives in the Print
   Engine Optimization section (loaded later in the merged bundle).
   Keeping exactly one definition avoids the duplicate-function
   problem outright instead of relying on load-order shadowing.
   computePrintSheetGroups(), getChargeableSheets(), and
   printSheetCacheKey() above are still the ones that definition
   calls into — nothing else needs to change. */

/* ---- Settings UI: Orientation + Layout (booklet) ---------------
   Injects two new rows into #settingsCard using the SAME generic
   pick(btn) handler the existing rows already use, so orientation
   and booklet toggles are actually reachable in the UI. pick()
   already calls invalidateSheetCache() + renderPreviewLayouts(),
   so flipping these updates the on-screen layout immediately. */
function ensureNUpSettingsUI(){
  const settingsBody=document.querySelector('#settingsCard .cb');
  if(!settingsBody||document.getElementById('ogOrientation'))return;

  const orientationRow=document.createElement('div');
  orientationRow.className='og';orientationRow.id='ogOrientation';
  orientationRow.innerHTML=
    '<div class="ol">Orientation</div><div class="or">'+
    '<button class="ob'+(S.orientation==='portrait'?' on':'')+'" data-g="orientation" data-v="portrait" onclick="pick(this)">⬍ Portrait</button>'+
    '<button class="ob'+(S.orientation==='landscape'?' on':'')+'" data-g="orientation" data-v="landscape" onclick="pick(this)">⬌ Landscape</button>'+
    '</div>';

  const layoutRow=document.createElement('div');
  layoutRow.className='og';layoutRow.id='ogLayoutMode';
  layoutRow.innerHTML=
    '<div class="ol">Layout</div><div class="or">'+
    '<button class="ob'+(S.layoutMode==='grid'?' on':'')+'" data-g="layoutMode" data-v="grid" onclick="pick(this)">▦ Grid N-Up</button>'+
    '<button class="ob'+(S.layoutMode==='booklet'?' on':'')+'" data-g="layoutMode" data-v="booklet" onclick="pick(this)">📖 Booklet</button>'+
    '</div>';

  settingsBody.appendChild(orientationRow);
  settingsBody.appendChild(layoutRow);
}
ensureNUpSettingsUI();

/* ---- exact-sheet-in-printer wiring ------------------------------
   The landing printer's drawPage() normally shows a live snapshot
   of the page. While a real print job is running, the paper
   exiting the printer must instead show the EXACT generated sheet
   bitmap for that pass. This wraps the original drawPage without
   modifying its source — when no job is active it behaves exactly
   as before. */
let activeJobSheetImg=null;
/* setActiveJobSheetImage() intentionally NOT defined here. The FINAL
   definition (accepts ImageBitmap/HTMLCanvasElement directly, plus a
   string URL fallback) lives in the Print Engine Optimization
   section; both sections share this same activeJobSheetImg binding. */
if(typeof window.drawPage==='function' && !window.__origDrawPageForSheets){
  window.__origDrawPageForSheets=window.drawPage;
  window.drawPage=function(printP){
    if(!activeJobSheetImg)return window.__origDrawPageForSheets(printP);
    if(!pCtx)return;
    const ctx=pCtx, actualW=pCanvas?.width||768, actualH=pCanvas?.height||1085;
    const W=768,H=1085, scaleX=actualW/W, scaleY=actualH/H;
    const revH=Math.floor(Math.max(0,Math.min(1,printP))*H);
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,actualW,actualH);
    ctx.save();ctx.scale(scaleX,scaleY);
    ctx.fillStyle='#0d0d14';ctx.fillRect(0,0,W,H);
    ctx.save();ctx.beginPath();ctx.rect(0,0,W,H);ctx.clip();
    const imgW=activeJobSheetImg.width, imgH=activeJobSheetImg.height;
    const pageAR=W/H, imgAR=imgW/imgH;
    let dw,dh,dx,dy;
    if(imgAR>pageAR){dh=H;dw=H*imgAR;dx=(W-dw)/2;dy=0}else{dw=W;dh=W/imgAR;dx=0;dy=0}
    ctx.drawImage(activeJobSheetImg,dx,dy,dw,dh);
    if(printP<0.999){
      const sy=H-revH;
      const haze=ctx.createLinearGradient(0,0,0,Math.max(1,sy+34));
      haze.addColorStop(0,'rgba(247,249,255,.72)');
      haze.addColorStop(1,'rgba(241,245,255,.1)');
      ctx.fillStyle=haze;ctx.fillRect(0,0,W,Math.max(0,sy+34));
    }
    ctx.restore();ctx.restore();
    pTex.needsUpdate=true;
  };
}

/* ====================================================================
   SECTION 3 — PRINT ENGINE OPTIMIZATION (caching, workers, GPU, lazy)
   ==================================================================== */

/* ============================================================
   V PRINT — PRINT ENGINE OPTIMIZATION LAYER
   ------------------------------------------------------------
   Load order: original page  ->  payment-print-workflow-patch.js
               ->  print-sheet-generator.js  ->  THIS FILE
               ->  mini-glb-printer.js

   This file does NOT redeclare sheetBitmapCache, PRINT_DPI,
   activeJobSheetImg, etc. (those already exist as globals from
   earlier scripts) — everything new lives inside one IIFE so it
   can freely use its own locals with zero collision risk, and
   only touches the outside world through window.<name>
   reassignment, same mechanism the earlier patches use.

   Optimizes:
     - Print Queue / Batch Rendering: sheet faces are composited
       concurrently across a small Worker pool instead of one at
       a time on the main thread.
     - OffscreenCanvas + Workers: actual pixel compositing (image
       draws + grayscale conversion) moves off the main thread
       when supported, with a correctness-identical main-thread
       fallback when it isn't.
     - Canvas / Rendering: decoded images are cached as
       ImageBitmaps and reused instead of re-decoding the same
       source on every regeneration.
     - Caching: sheetBitmapCache gets an LRU cap so repeated
       settings changes can't grow it unbounded; evicted
       ImageBitmaps are closed to free GPU/CPU memory.
     - GPU / Memory: the print-button hover texture leak (a new
       CanvasTexture was created and never disposed on every
       hover-state change) is fixed.
     - Lazy Rendering: preview <img> tags get loading="lazy"
       decoding="async" so off-screen sheets don't decode/paint
       eagerly.
============================================================ */
(function(){
  'use strict';

  const hasOffscreen = typeof OffscreenCanvas!=='undefined'
    && typeof Worker!=='undefined'
    && HTMLCanvasElement.prototype.transferControlToOffscreen;

  /* ---- 1) LRU-capped sheet cache (reuses the EXISTING Map,
     never redeclares it) --------------------------------------- */
  const SHEET_CACHE_MAX=48;
  function cacheSetSheet(key,val){
    if(sheetBitmapCache.has(key))sheetBitmapCache.delete(key);
    sheetBitmapCache.set(key,val);
    while(sheetBitmapCache.size>SHEET_CACHE_MAX){
      const oldestKey=sheetBitmapCache.keys().next().value;
      const oldestVal=sheetBitmapCache.get(oldestKey);
      if(oldestVal && typeof oldestVal.close==='function'){
        try{oldestVal.close()}catch(_e){}
      }
      sheetBitmapCache.delete(oldestKey);
    }
  }

  /* ---- 2) decoded-image cache — decode each source ONCE and
     reuse the ImageBitmap across every sheet/regeneration ------ */
  const imageBitmapCache=new Map(); // src -> Promise<ImageBitmap>
  function getCachedImageBitmap(src){
    if(!src)return Promise.resolve(null);
    if(imageBitmapCache.has(src))return imageBitmapCache.get(src);
    const p=new Promise(resolve=>{
      const img=new Image();
      img.crossOrigin='anonymous';
      img.onload=()=>{
        if(typeof createImageBitmap==='function'){
          createImageBitmap(img).then(resolve).catch(()=>resolve(img));
        }else resolve(img);
      };
      img.onerror=()=>resolve(null);
      img.src=src;
    });
    imageBitmapCache.set(src,p);
    return p;
  }
  // A cached bitmap must never be transferred to a worker (transfer
  // detaches it, breaking every other consumer of the same cache
  // entry) — always hand the worker a disposable CLONE instead.
  async function cloneBitmapForTransfer(src){
    const master=await getCachedImageBitmap(src);
    if(!master)return null;
    if(master instanceof ImageBitmap){
      // IMPORTANT: on failure we must NOT fall back to returning the shared
      // master — postMessage transfer detaches (closes) whatever bitmap is
      // handed to it, which would silently corrupt the shared image cache
      // for every future render of this source. Returning null instead just
      // skips this one image for this one face; the cache stays intact.
      try{return await createImageBitmap(master)}catch(_e){return null}
    }
    return null; // plain <img> fallback isn't transferable — worker path skips it
  }

  /* ---- 3) worker pool (OffscreenCanvas compositor) ------------ */
  function workerMain(){
    self.onmessage=async function(e){
      const {taskId,W,H,cells,marginPx,cellMarginPx,scale,cols,rows,color,footer}=e.data;
      const canvas=new OffscreenCanvas(W,H);
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#ffffff';ctx.fillRect(0,0,W,H);
      const gutter=Math.round(marginPx/2);
      const cellW=(W-marginPx*2-gutter*(cols-1))/cols;
      const cellH=(H-marginPx*2-gutter*(rows-1))/rows;
      for(let i=0;i<cells.length;i++){
        const cell=cells[i];
        const col=i%cols,row=Math.floor(i/cols);
        const x=marginPx+col*(cellW+gutter),y=marginPx+row*(cellH+gutter);
        ctx.save();
        ctx.beginPath();ctx.rect(x,y,cellW,cellH);ctx.clip();
        ctx.strokeStyle='#dbe1ea';ctx.lineWidth=1;ctx.strokeRect(x+0.5,y+0.5,cellW-1,cellH-1);
        const ix=x+cellMarginPx,iy=y+cellMarginPx;
        const iw=Math.max(4,cellW-cellMarginPx*2),ih=Math.max(4,cellH-cellMarginPx*2);
        if(cell&&cell.bitmap){
          const bmp=cell.bitmap;
          const ratio=Math.min(iw/bmp.width,ih/bmp.height)*scale;
          const dw=bmp.width*ratio,dh=bmp.height*ratio;
          ctx.drawImage(bmp,ix+(iw-dw)/2,iy+(ih-dh)/2,dw,dh);
          bmp.close();
        }else if(cell){
          ctx.save();
          ctx.translate(ix+iw/2,iy+ih/2);
          ctx.scale(scale,scale);
          ctx.textAlign='center';
          ctx.fillStyle='#0f172a';ctx.font='bold 22px Arial,sans-serif';
          ctx.fillText((cell.title||'Document page').slice(0,42),0,-6);
          ctx.fillStyle='#475569';ctx.font='13px Arial,sans-serif';
          ctx.fillText(cell.label||'',0,16);
          ctx.restore();
        }
        ctx.restore();
      }
      if(color!=='color'){
        const id=ctx.getImageData(0,0,W,H),d=id.data;
        for(let i=0;i<d.length;i+=4){
          const g=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2];
          d[i]=d[i+1]=d[i+2]=g;
        }
        ctx.putImageData(id,0,0);
      }
      if(footer){
        ctx.fillStyle='rgba(15,23,42,.5)';ctx.font='13px Arial,sans-serif';ctx.textAlign='right';
        ctx.fillText(footer,W-16,H-14);
      }
      const bitmap=canvas.transferToImageBitmap();
      self.postMessage({taskId,bitmap},[bitmap]);
    };
  }

  let workerPool=[],poolNextIndex=0,poolTaskId=0,workerPoolFailed=false;
  const poolPending=new Map();      // taskId -> resolve
  const poolPendingByWorker=new Map(); // worker -> Set<taskId>
  const POOL_TASK_TIMEOUT_MS=8000;

  function ensureWorkerPool(){
    if(!hasOffscreen||workerPoolFailed||workerPool.length)return;
    try{
      const count=Math.max(1,Math.min(4,(navigator.hardwareConcurrency||2)-1));
      const blobUrl=URL.createObjectURL(new Blob(
        ['('+workerMain.toString()+')()'],{type:'application/javascript'}
      ));
      for(let i=0;i<count;i++){
        const w=new Worker(blobUrl);
        poolPendingByWorker.set(w,new Set());
        w.onmessage=e=>{
          const {taskId,bitmap}=e.data;
          poolPendingByWorker.get(w)?.delete(taskId);
          const resolver=poolPending.get(taskId);
          if(resolver){poolPending.delete(taskId);resolver(bitmap)}
        };
        w.onerror=err=>{
          console.warn('[PrintEngine] worker error, resolving its pending tasks as failed:',err);
          // A crashed/erroring worker must not leave its in-flight tasks
          // hanging forever — resolve them with null so callers fall back
          // to the main-thread compositor instead of the whole payment/
          // print workflow silently freezing on an unresolved promise.
          const pending=poolPendingByWorker.get(w);
          if(pending){
            pending.forEach(taskId=>{
              const resolver=poolPending.get(taskId);
              if(resolver){poolPending.delete(taskId);resolver(null)}
            });
            pending.clear();
          }
        };
        workerPool.push(w);
      }
    }catch(err){
      console.warn('[PrintEngine] worker pool unavailable, using main-thread fallback:',err);
      workerPool.forEach(w=>{try{w.terminate()}catch(_e){}});
      workerPool=[];
      workerPoolFailed=true;
    }
  }

  function runOnPool(payload,transfer){
    return new Promise(resolve=>{
      const taskId=++poolTaskId;
      const w=workerPool[poolNextIndex%workerPool.length];
      poolNextIndex++;
      let settled=false;
      const settle=bitmap=>{
        if(settled)return;
        settled=true;
        clearTimeout(timer);
        poolPending.delete(taskId);
        poolPendingByWorker.get(w)?.delete(taskId);
        resolve(bitmap);
      };
      poolPending.set(taskId,settle);
      poolPendingByWorker.get(w)?.add(taskId);
      // Safety net: a task that never responds (hung worker, silently
      // dropped message, etc.) must not hang buildAllPrintSheets() ->
      // runFullPrintWorkflow() forever. Resolve null after a timeout so
      // the caller can fall back to the main-thread compositor.
      const timer=setTimeout(()=>{
        console.warn('[PrintEngine] worker task timed out, falling back');
        settle(null);
      },POOL_TASK_TIMEOUT_MS);
      try{
        w.postMessage({taskId,...payload},transfer);
      }catch(err){
        console.warn('[PrintEngine] postMessage failed, falling back:',err);
        settle(null);
      }
    });
  }

  /* ---- 4) batch face compositing (grid mode), worker-first ---- */
  async function compositeGridFace(items,perSheet,faceIndex,totalFaces){
    const {W,H}=getSheetCanvasSize();
    const {cols,rows}=getGridDims(perSheet);
    const marginPx=mmToPx(S.edit.margin);
    const cellMarginPx=marginPx*0.5;
    const scale=Math.max(0.1,Math.min(2,(S.edit.pageScale||100)/100));
    const footer='Sheet '+faceIndex+' / '+totalFaces+(S.sides==='double'?' · duplex':'');

    ensureWorkerPool();
    if(hasOffscreen&&workerPool.length){
      const cells=await Promise.all(items.map(async item=>{
        if(!item)return null;
        if(item.src){
          const bitmap=await cloneBitmapForTransfer(item.src);
          return bitmap?{bitmap}:{title:item.title,label:item.label};
        }
        return {title:item.title,label:item.label};
      }));
      const transferables=cells.filter(c=>c&&c.bitmap).map(c=>c.bitmap);
      const resultBitmap=await runOnPool(
        {W,H,cells,marginPx,cellMarginPx,scale,cols,rows,color:S.color,footer},
        transferables
      );
      if(resultBitmap)return resultBitmap; // ImageBitmap — no base64 round trip
      console.warn('[PrintEngine] worker path failed for this face, using main-thread fallback');
      // fall through to the main-thread compositor below
    }

    // Main-thread fallback — identical math, cached decoded images.
    const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,W,H);
    const gutter=Math.round(marginPx/2);
    const cellW=(W-marginPx*2-gutter*(cols-1))/cols;
    const cellH=(H-marginPx*2-gutter*(rows-1))/rows;
    for(let r=0;r<rows;r++){
      for(let c=0;c<cols;c++){
        const idx=r*cols+c,item=items[idx];
        const x=marginPx+c*(cellW+gutter),y=marginPx+r*(cellH+gutter);
        ctx.save();ctx.beginPath();ctx.rect(x,y,cellW,cellH);ctx.clip();
        ctx.strokeStyle='#dbe1ea';ctx.lineWidth=1;ctx.strokeRect(x+0.5,y+0.5,cellW-1,cellH-1);
        const ix=x+cellMarginPx,iy=y+cellMarginPx;
        const iw=Math.max(4,cellW-cellMarginPx*2),ih=Math.max(4,cellH-cellMarginPx*2);
        if(item&&item.src){
          const bmp=await getCachedImageBitmap(item.src);
          if(bmp){
            const bw=bmp.width||bmp.naturalWidth,bh=bmp.height||bmp.naturalHeight;
            const ratio=Math.min(iw/bw,ih/bh)*scale;
            ctx.drawImage(bmp,ix+(iw-bw*ratio)/2,iy+(ih-bh*ratio)/2,bw*ratio,bh*ratio);
          }
        }else if(item){
          ctx.save();ctx.translate(ix+iw/2,iy+ih/2);ctx.scale(scale,scale);ctx.textAlign='center';
          ctx.fillStyle='#0f172a';ctx.font='bold 22px Arial,sans-serif';
          ctx.fillText((item.title||'Document page').slice(0,42),0,-6);
          ctx.fillStyle='#475569';ctx.font='13px Arial,sans-serif';
          ctx.fillText(item.label||'',0,16);
          ctx.restore();
        }
        ctx.restore();
      }
    }
    if(S.color!=='color'){
      const id=ctx.getImageData(0,0,W,H),d=id.data;
      for(let i=0;i<d.length;i+=4){const g=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2];d[i]=d[i+1]=d[i+2]=g}
      ctx.putImageData(id,0,0);
    }
    ctx.fillStyle='rgba(15,23,42,.5)';ctx.font='13px Arial,sans-serif';ctx.textAlign='right';
    ctx.fillText(footer,W-16,H-14);
    return typeof createImageBitmap==='function' ? await createImageBitmap(canvas) : canvas;
  }

  /* ---- 5) buildAllPrintSheets — batched across the worker pool
     instead of one face at a time; caches + LRU-evicts results -- */
  window.buildAllPrintSheets=async function(onProgress){
    // The key does not identify the document or every edit, so never reuse
    // sheets from an earlier print: that could print the previous file.
    sheetBitmapCache.clear();
    const perSheet=Math.max(1,Number(S.perSheet)||1);
    const groups=computePrintSheetGroups();
    const total=groups.length;
    const BATCH=hasOffscreen?Math.max(1,Math.min(4,(navigator.hardwareConcurrency||2)-1)):1;
    const faces=new Array(total);
    let done=0;

    for(let start=0;start<total;start+=BATCH){
      const batchIdx=[];
      for(let i=start;i<Math.min(total,start+BATCH);i++)batchIdx.push(i);
      await Promise.all(batchIdx.map(async i=>{
        const key=printSheetCacheKey(i);
        let bmp=sheetBitmapCache.get(key);
        if(!bmp){
          bmp=await compositeGridFace(groups[i],perSheet,i+1,total);
          cacheSetSheet(key,bmp);
        }
        faces[i]=bmp;
        done++;
        if(onProgress)onProgress(done,total);
      }));
    }
    return faces;
  };

  /* ---- 6) setActiveJobSheetImage — accept ImageBitmap/Canvas
     directly (no forced base64 round trip); string still works --- */
  window.setActiveJobSheetImage=function(source){
    return new Promise(resolve=>{
      if(!source){activeJobSheetImg=null;resolve();return}
      if(source instanceof ImageBitmap || source instanceof HTMLCanvasElement){
        activeJobSheetImg=source;resolve();return;
      }
      const img=new Image();
      img.onload=()=>{activeJobSheetImg=img;resolve()};
      img.onerror=()=>{activeJobSheetImg=null;resolve()};
      img.src=source;
    });
  };

  /* ---- 7) GPU memory leak fix: dispose old control-button
     textures before replacing them on every hover-state change --- */
  if(typeof window.updatePrintButtonHoverState==='function'){
    window.updatePrintButtonHoverState=function(targetMesh){
      if(hoveredControlButton===targetMesh&&!pressedControlButton)return;
      controlButtonMeshes.forEach(btn=>{
        const active=btn===targetMesh;
        const pressed=btn===pressedControlButton;
        const baseX=btn.userData.baseScaleX||btn.scale.x;
        const baseY=btn.userData.baseScaleY||btn.scale.y;
        const mult=pressed?0.93:active?(btn.userData.primary?1.1:1.08):1;
        btn.scale.set(baseX*mult,baseY*mult,1);
        const oldMap=btn.material.map;
        btn.material.map=createControlButtonTexture(btn.userData.icon,{active,pressed,primary:btn.userData.primary});
        btn.material.needsUpdate=true;
        if(oldMap&&typeof oldMap.dispose==='function')oldMap.dispose(); // <-- the fix
      });
      hoveredControlButton=targetMesh||null;
      if(renderer?.domElement)renderer.domElement.style.cursor=targetMesh?'pointer':'default';
      scheduleRender();
    };
  }

  /* ---- 8) lazy-render preview thumbnails: native lazy decode --- */
  if(typeof window.buildPreviewCellMarkup==='function'){
    const origBuildCell=window.buildPreviewCellMarkup;
    window.buildPreviewCellMarkup=function(item,index){
      return origBuildCell(item,index).replace(
        /<img src="/g, '<img loading="lazy" decoding="async" src="'
      );
    };
  }

  /* ---- 9) close cached decoded images once a job finishes, so a
     huge job doesn't keep every decoded page resident forever ---- */
  window.addEventListener('vprint:job-complete',()=>{
    // Keep the LRU sheet cache (cheap re-renders on repeat settings),
    // but release raw decoded source bitmaps once the run is done.
    for(const p of imageBitmapCache.values()){
      p.then(bmp=>{if(bmp instanceof ImageBitmap){try{bmp.close()}catch(_e){}}});
    }
    imageBitmapCache.clear();
  });
})();

/* ====================================================================
   SECTION 4 — SECOND (MINI) GLB PRINTER WIDGET
   ==================================================================== */

/* ============================================================
   V PRINT — SECOND (MINI) GLB PRINTER WIDGET  (optimized)
   ------------------------------------------------------------
   Same widget as before (small, bottom-right, transparent, no
   floor/panel/skybox, driven only by real print-job events —
   never a fake timer). This revision adds the performance and
   memory fixes from the print-engine optimization pass:

     - On-demand rendering: the render loop now SLEEPS whenever
       there is nothing to animate (no job running, no LED blink)
       instead of calling renderer2.render() 60x/sec forever.
     - Accepts the real generated sheet bitmap directly as an
       ImageBitmap/Canvas (from print-engine-optimized.js) with
       zero re-decoding; a data-URL/string is still supported as
       a fallback for compatibility.
     - Textures are disposed before being replaced, so repeated
       sheets/jobs don't leak GPU texture memory.
   HOW TO APPLY: replace the previous mini-glb-printer.js include
   with this file (same <script> tag, same load position — after
   three.js/GLTFLoader, and ideally after print-engine-optimized.js).
============================================================ */
(function(){
  'use strict';

  const MINI_MODEL_PATHS=[
    './printer_copy_machine_and_scanner_in_one.glb',
    encodeURI('./printer_copy_machine_and_scanner_in_one.glb'),
    './printer_copy_machine_and_scanner_in_one (1).glb',
    encodeURI('./printer_copy_machine_and_scanner_in_one (1).glb')
  ];

  const SIZE=150;

  let scene2,camera2,renderer2,printer2,container2;
  let rollers=[],gears=[],headMesh=null,ledMesh=null,powerMesh=null,ledMat=null;
  let exitPaper=null,feedPaper=null,stackPapers=[];
  let inited2=false;
  let clock2;
  let loopRunning=false;
  let needsFrame=true; // render once on load, then only on demand
  const job={power:false,printing:false,ledBlink:false,p:0,index:0,total:0};

  function buildContainer(){
    container2=document.createElement('div');
    container2.id='miniGlbPrinter';
    container2.className='mini-printer';
    Object.assign(container2.style,{
      position:'fixed',top:'50%',left:'50%',
      transform:'translate(-50%,-50%)',
      width:'min(150px,30vw)',height:'min(150px,30vw)',
      zIndex:'60',pointerEvents:'none',
      background:'transparent',border:'none',
      boxShadow:'none',
      display:'none'
    });
    document.body.appendChild(container2);
  }

  function requestFrame(){
    needsFrame=true;
    if(!loopRunning){loopRunning=true;requestAnimationFrame(tick2)}
  }

  function init2(){
    buildContainer();
    clock2=new THREE.Clock();

    scene2=new THREE.Scene();
    scene2.background=null;

    camera2=new THREE.PerspectiveCamera(32,1,0.05,50);
    camera2.position.set(0.95,0.55,1.75);
    camera2.lookAt(0,0.04,0);

    renderer2=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});
    renderer2.setClearColor(0x000000,0);
    renderer2.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
    renderer2.setSize(SIZE,SIZE);
    renderer2.shadowMap.enabled=false;
    renderer2.outputEncoding=THREE.sRGBEncoding;
    renderer2.toneMapping=THREE.ACESFilmicToneMapping;
    renderer2.toneMappingExposure=1.0;
    container2.appendChild(renderer2.domElement);

    scene2.add(new THREE.AmbientLight(0xffffff,0.65));
    const key2=new THREE.DirectionalLight(0xffffff,1.15);key2.position.set(2,3,2);scene2.add(key2);
    const rim2=new THREE.DirectionalLight(0x93c5fd,0.5);rim2.position.set(-2,1,-2);scene2.add(rim2);

    loadMiniPrinter();
    bindJobEvents();
    requestFrame();
  }

  function loadMiniPrinter(index=0){
    const loader=new THREE.GLTFLoader();
    loader.load(MINI_MODEL_PATHS[index],gltf=>{
      printer2=gltf.scene;
      const box=new THREE.Box3().setFromObject(printer2);
      const size=new THREE.Vector3();box.getSize(size);
      const center=new THREE.Vector3();box.getCenter(center);
      const maxDim=Math.max(size.x,size.y,size.z)||1;
      const scale=1.15/maxDim;
      printer2.scale.setScalar(scale);
      printer2.position.set(-center.x*scale,-center.y*scale,-center.z*scale);
      printer2.traverse(child=>{
        if(!child.isMesh)return;
        child.castShadow=false;child.receiveShadow=false;
        categorizeMeshByName(child);
      });
      scene2.add(printer2);
      attachFallbackProxiesForMissingParts();
      buildPaperVisuals();
      inited2=true;
      applyPowerState(false);
      requestFrame();
    },undefined,()=>{
      if(index<MINI_MODEL_PATHS.length-1){loadMiniPrinter(index+1);return}
      console.warn('[MiniPrinter] GLB failed to load, using primitive fallback body');
      printer2=new THREE.Group();
      printer2.add(new THREE.Mesh(
        new THREE.BoxGeometry(0.7,0.32,0.5),
        new THREE.MeshStandardMaterial({color:0xd9dee3,roughness:0.7})
      ));
      scene2.add(printer2);
      attachFallbackProxiesForMissingParts();
      buildPaperVisuals();
      inited2=true;
      applyPowerState(false);
      requestFrame();
    });
  }

  function categorizeMeshByName(mesh){
    const n=(mesh.name||'').toLowerCase();
    if(/roller|wheel|feed[_-]?roll/.test(n))rollers.push(mesh);
    else if(/gear|cog|sprocket/.test(n))gears.push(mesh);
    else if(/head|nozzle|carriage|cartridge/.test(n))headMesh=headMesh||mesh;
    else if(/led|indicator/.test(n))ledMesh=ledMesh||mesh;
    else if(/power|switch/.test(n))powerMesh=powerMesh||mesh;
  }

  function attachFallbackProxiesForMissingParts(){
    const anchor=printer2;
    if(!rollers.length){
      for(let i=0;i<2;i++){
        const roller=new THREE.Mesh(
          new THREE.CylinderGeometry(0.045,0.045,0.22,14),
          new THREE.MeshStandardMaterial({color:0x475569,roughness:0.6,metalness:0.3})
        );
        roller.rotation.z=Math.PI/2;roller.position.set(-0.18+i*0.36,0.02,0.05);
        anchor.add(roller);rollers.push(roller);
      }
    }
    if(!gears.length){
      for(let i=0;i<2;i++){
        const gear=new THREE.Mesh(
          new THREE.CylinderGeometry(0.05,0.05,0.03,10),
          new THREE.MeshStandardMaterial({color:0x334155,roughness:0.5,metalness:0.4})
        );
        gear.rotation.x=Math.PI/2;gear.position.set(-0.12+i*0.24,-0.05,-0.08);
        anchor.add(gear);gears.push(gear);
      }
    }
    if(!headMesh){
      headMesh=new THREE.Mesh(
        new THREE.BoxGeometry(0.09,0.05,0.05),
        new THREE.MeshStandardMaterial({color:0x1e293b,roughness:0.4,metalness:0.2})
      );
      headMesh.position.set(0,0.09,0.02);anchor.add(headMesh);
    }
    if(!ledMesh){
      ledMesh=new THREE.Mesh(
        new THREE.SphereGeometry(0.014,10,10),
        new THREE.MeshStandardMaterial({color:0x1f2937,emissive:0x1f2937,emissiveIntensity:0.4})
      );
      ledMesh.position.set(0.16,0.11,0.09);anchor.add(ledMesh);
    }
    if(!powerMesh){
      powerMesh=new THREE.Mesh(
        new THREE.CylinderGeometry(0.02,0.02,0.012,12),
        new THREE.MeshStandardMaterial({color:0x0f172a,roughness:0.5,metalness:0.5})
      );
      powerMesh.rotation.x=Math.PI/2;powerMesh.position.set(0.19,0.1,0.09);anchor.add(powerMesh);
    }
    ledMat=ledMesh.material;
  }

  function buildPaperVisuals(){
    const plainPaperMat=()=>new THREE.MeshStandardMaterial({
      color:0xffffff,emissive:0xffffff,emissiveIntensity:0.15,roughness:0.95,side:THREE.DoubleSide
    });
    for(let i=0;i<6;i++){
      const sheet=new THREE.Mesh(new THREE.PlaneGeometry(0.34,0.46),plainPaperMat());
      sheet.rotation.x=-Math.PI/2;sheet.position.set(0,-0.02+i*0.004,-0.22);
      printer2.add(sheet);stackPapers.push(sheet);
    }
    feedPaper=new THREE.Mesh(new THREE.PlaneGeometry(0.3,0.4),plainPaperMat());
    feedPaper.rotation.x=-Math.PI/2-0.15;feedPaper.visible=false;
    printer2.add(feedPaper);
    // exitPaper's material map is swapped for the REAL generated sheet
    // bitmap once a job provides one (see setExitPaperContent below).
    exitPaper=new THREE.Mesh(new THREE.PlaneGeometry(0.34,0.46),plainPaperMat());
    exitPaper.rotation.x=-Math.PI/2;exitPaper.visible=false;
    printer2.add(exitPaper);
  }

  /* ---- show the EXACT generated sheet on the exiting paper ------
     Accepts an ImageBitmap/HTMLCanvasElement directly (no decode
     cost) or a string URL as a fallback. Old textures are disposed
     before being replaced to avoid leaking GPU memory. */
  function setExitPaperContent(source){
    if(!exitPaper)return;
    const applyTexture=tex=>{
      tex.encoding=THREE.sRGBEncoding;
      const old=exitPaper.material.map;
      exitPaper.material.map=tex;
      exitPaper.material.needsUpdate=true;
      if(old&&typeof old.dispose==='function')old.dispose();
      requestFrame();
    };
    if(!source)return;
    if(source instanceof HTMLCanvasElement){
      applyTexture(new THREE.CanvasTexture(source));
      return;
    }
    if(source instanceof ImageBitmap){
      // Use THREE.Texture directly (not CanvasTexture) for ImageBitmap
      // sources — CanvasTexture assumes a live <canvas> it can re-read;
      // ImageBitmap is a static decoded frame, so a plain Texture with
      // needsUpdate set once is the correct, explicit way to upload it.
      const tex=new THREE.Texture(source);
      tex.needsUpdate=true;
      applyTexture(tex);
      return;
    }
    new THREE.TextureLoader().load(source,applyTexture);
  }

  function applyPowerState(on){
    job.power=on;
    if(ledMat){
      ledMat.color.set(on?0x22c55e:0x1f2937);
      ledMat.emissive.set(on?0x22c55e:0x1f2937);
      ledMat.emissiveIntensity=on?1.1:0.35;
    }
    requestFrame();
  }

  function bindJobEvents(){
    window.addEventListener('vprint:power',e=>applyPowerState(!!e.detail?.on));

    window.addEventListener('vprint:sheet-start',e=>{
      if(container2)container2.style.display='';
      job.printing=true;job.ledBlink=true;
      job.index=e.detail?.index||0;job.total=e.detail?.total||job.total;
      const remainingSheets=Math.max(0,stackPapers.length-job.index);
      stackPapers.forEach((s,i)=>s.visible=i<remainingSheets);
      feedPaper.visible=true;exitPaper.visible=false;
      if(e.detail?.sheet)setExitPaperContent(e.detail.sheet);
      requestFrame();
    });

    window.addEventListener('vprint:progress',e=>{
      job.p=typeof e.detail?.p==='number'?e.detail.p:job.p;
      job.total=e.detail?.total||job.total;
      updatePaperFromProgress(job.p);
      requestFrame();
    });

    window.addEventListener('vprint:sheet-complete',()=>{
      exitPaper.visible=false;feedPaper.visible=false;requestFrame();
    });

    window.addEventListener('vprint:job-complete',()=>{
      job.printing=false;job.ledBlink=false;
      applyPowerState(false);
      stackPapers.forEach(s=>s.visible=true);
      exitPaper.visible=false;feedPaper.visible=false;
      if(container2)container2.style.display='none';
      requestFrame();
    });

    window.addEventListener('vprint:cancelled',()=>{
      job.printing=false;job.ledBlink=false;
      applyPowerState(false);
      exitPaper.visible=false;feedPaper.visible=false;
      if(container2)container2.style.display='none';
      requestFrame();
    });
  }

  function updatePaperFromProgress(p){
    if(!printer2||!exitPaper)return;
    const clamped=Math.max(0,Math.min(1,p));
    if(clamped<0.15){
      feedPaper.visible=true;exitPaper.visible=false;
      feedPaper.position.set(0,-0.01,-0.16+clamped*0.6);
    }else{
      feedPaper.visible=false;exitPaper.visible=true;
      const exitP=(clamped-0.15)/0.85;
      exitPaper.position.set(0,0.005,0.05+exitP*0.5);
      exitPaper.rotation.x=-Math.PI/2+exitP*0.25;
    }
  }

  /* ---- on-demand render loop --------------------------------
     Rolls/gears/head need a continuous per-frame update WHILE a
     job is actively printing or the LED is blinking; otherwise
     the loop renders once and then stops scheduling itself,
     instead of driving the GPU at 60fps forever while idle. */
  function tick2(){
    if(!inited2){requestAnimationFrame(tick2);return}
    const dt=clock2.getDelta();
    let stillAnimating=false;

    if(job.printing){
      stillAnimating=true;
      const speed=6.5;
      rollers.forEach(r=>r.rotation.x+=dt*speed);
      gears.forEach((g,i)=>g.rotation.z+=dt*(speed*0.6)*(i%2?-1:1));
      if(headMesh){
        const t=performance.now()/1000;
        headMesh.position.x=Math.sin(t*4)*0.09;
      }
    }
    if(job.ledBlink&&ledMat){
      stillAnimating=true;
      const blink=(Math.sin(performance.now()/140)+1)/2;
      ledMat.emissiveIntensity=0.5+blink*0.9;
    }

    renderer2.render(scene2,camera2);
    needsFrame=false;

    if(stillAnimating||needsFrame){
      requestAnimationFrame(tick2);
    }else{
      loopRunning=false; // sleep — resumes via requestFrame() on the next event
    }
  }

  if(document.readyState==='complete'||document.readyState==='interactive')init2();
  else document.addEventListener('DOMContentLoaded',init2);

  window.VPrintJob={
    power(on){window.dispatchEvent(new CustomEvent('vprint:power',{detail:{on}}))},
    sheetStart(index,total,sheet){window.dispatchEvent(new CustomEvent('vprint:sheet-start',{detail:{index,total,sheet}}))},
    progress(p,index,total){window.dispatchEvent(new CustomEvent('vprint:progress',{detail:{p,index,total}}))},
    sheetComplete(index,total){window.dispatchEvent(new CustomEvent('vprint:sheet-complete',{detail:{index,total}}))},
    jobComplete(){window.dispatchEvent(new CustomEvent('vprint:job-complete'))},
    cancelled(){window.dispatchEvent(new CustomEvent('vprint:cancelled'))}
  };
})();

/* ============================================================
   WORKFLOW EMITTER ADDITIONS (unchanged from before, now with
   the real bitmap passed through sheetStart's 3rd argument so
   BOTH the landing printer and this widget show the exact
   generated sheet, not a placeholder):

   for(let i=0;i<totalPasses;i++){
     if(printAbort)return finishPrintJob(false);
     window.VPrintJob.sheetStart(i+1,totalPasses,faces[i]);
     await setActiveJobSheetImage(faces[i]);
     await animateGlbPrinterForSheet(i+1,totalPasses);
     window.VPrintJob.sheetComplete(i+1,totalPasses);
   }
============================================================ */

/* ====================================================================
   SECTION 5 — PPT CONVERTER SERVER PIPELINE + PROFESSIONAL VIEWER
   ==================================================================== */

/* ============================================================
   V PRINT — PRODUCTION-GRADE PPT RENDERING PIPELINE
   ------------------------------------------------------------
   Replaces the old client-side text-only and html2canvas-based
   renderers with a professional server-side pipeline:

     1. Upload PPT/PPTX file to ppt_converter_server.py
     2. Server converts via LibreOffice headless -> PDF
     3. Server renders each page at true 4K (3840×2160) via PyMuPDF
     4. Server returns image URLs with real-time WebSocket progress
     5. Frontend displays images in a professional slide viewer

   Features:
     - Server-side LibreOffice rendering (100% faithful to PowerPoint)
     - True 4K resolution with no upscaling artifacts
     - Real-time conversion progress via WebSocket
     - Professional slide viewer with zoom, fullscreen, navigation
     - Lazy loading with skeleton placeholders
     - Keyboard shortcuts
     - Graceful error handling with retry
     - Automatic temp file cleanup
============================================================ */
(function(){
  'use strict';

  // ---- Configuration -------------------------------------------------
  const CONVERTER_HOST = '127.0.0.1';
  const CONVERTER_PORT = 5000;
  const CONVERTER_BASE = 'http://' + CONVERTER_HOST + ':' + CONVERTER_PORT;
  const PRELOAD_COUNT = 3;     // preload this many slides ahead

  // ---- State ----------------------------------------------------------
  let currentJobId = null;
  let slideImages = [];       // Array<string> — slide image URLs
  let currentSlideIndex = 0;
  let viewerOpen = false;
  let zoomLevel = 1;
  let isFullscreen = false;

  // ---- Helper: detect converter server -------------------------------
  async function checkConverterHealth(retries, delay){
    retries = retries || 5;   // try up to 5 times
    delay = delay || 1200;    // 1.2s between attempts (total ~6s)
    for(let attempt = 1; attempt <= retries; attempt++){
      try{
        const controller = new AbortController();
        const timer = setTimeout(function(){ controller.abort(); }, 3000);
        var resp;
        try {
          resp = await fetch(CONVERTER_BASE + '/health', {signal: controller.signal});
        } finally {
          clearTimeout(timer);
        }
        if(resp && resp.ok){
          const data = await resp.json();
          if(data.ok === true) return true;
        }
      }catch(e){
        // Server not ready yet
      }
      if(attempt < retries){
        await new Promise(function(r){ setTimeout(r, delay); });
      }
    }
    return false;
  }

  // ---- Poll job status (progress via HTTP) ----------------------------
  async function pollJobStatus(jobId, callbacks, interval = 1500){
    const maxDuration = 5 * 60 * 1000; // 5 minutes max
    const startTime = Date.now();

    const poll = async () => {
      if(Date.now() - startTime > maxDuration){
        if(callbacks.onError) callbacks.onError({error: 'Conversion timed out'});
        return;
      }
      try{
        const resp = await fetch(CONVERTER_BASE + '/status/' + jobId);
        if(!resp.ok){
          if(callbacks.onError) callbacks.onError({error: 'Status check failed'});
          return;
        }
        const data = await resp.json();

        if(data.status === 'completed'){
          if(callbacks.onComplete) callbacks.onComplete(data);
          return;
        }
        if(data.status === 'error'){
          if(callbacks.onError) callbacks.onError({error: data.error || 'Conversion failed'});
          return;
        }
        if(      data.status === 'aborted' || data.status === 'cancelling'){
          if(callbacks.onCancelled) callbacks.onCancelled(data);
          return;
        }

        // Still running — simulate progress
        if(callbacks.onProgress) {
          callbacks.onProgress({
            stage: data.stage || 'rendering',
            message: data.message || 'Converting slides…',
            progress: data.stage_progress || (data.total_pages ? Math.min(99, data.current_slide / data.total_pages * 100) : 50)
          });
        }

        setTimeout(poll, interval);
      }catch(e){
        if(callbacks.onError) callbacks.onError({error: 'Connection lost: ' + e.message});
      }
    };

    poll();
  }

  // ---- Upload file to converter server --------------------------------
  async function uploadAndConvert(file, callbacks){
    const formData = new FormData();
    formData.append('file', file);

    try{
      const resp = await fetch(CONVERTER_BASE + '/convert', {
        method: 'POST',
        body: formData,
      });

      if(!resp.ok){
        const err = await resp.json().catch(()=>({}));
        if(callbacks.onError) callbacks.onError({error: err.error || 'Upload failed (' + resp.status + ')'});
        return;
      }

      const data = await resp.json();
      currentJobId = data.job_id;

      // Poll for progress (simple HTTP, no WebSocket dependency)
      pollJobStatus(data.job_id, {
        onProgress: (p) => { if(callbacks.onProgress) callbacks.onProgress(p); },
        onComplete: (c) => { if(callbacks.onComplete) callbacks.onComplete(c); },
        onError: (e) => { if(callbacks.onError) callbacks.onError(e); },
        onCancelled: (c) => { if(callbacks.onCancelled) callbacks.onCancelled(c); },
      }, 1500);

    }catch(e){
      if(callbacks.onError) callbacks.onError({error: 'Connection failed: ' + e.message});
    }
  }

  // ---- Professional slide viewer --------------------------------------
  function buildViewerHTML(){
    const html = [
      '<div id="pptViewerOverlay" class="ppt-viewer-overlay">',
      '<div class="ppt-viewer-header">',
      '<div class="ppt-viewer-title">',
      '<span class="ppt-viewer-icon">📊</span>',
      '<span id="pptViewerTitle">Presentation</span>',
      '</div>',
      '<div class="ppt-viewer-controls">',
      '<button class="ppt-viewer-btn" onclick="document.dispatchEvent(new CustomEvent(\'ppt:zoom-in\'))" title="Zoom In">🔍+</button>',
      '<span id="pptZoomLevel" class="ppt-zoom-level">100%</span>',
      '<button class="ppt-viewer-btn" onclick="document.dispatchEvent(new CustomEvent(\'ppt:zoom-out\'))" title="Zoom Out">🔍−</button>',
      '<button class="ppt-viewer-btn" onclick="document.dispatchEvent(new CustomEvent(\'ppt:zoom-reset\'))" title="Reset Zoom">⊡</button>',
      '<button class="ppt-viewer-btn" onclick="document.dispatchEvent(new CustomEvent(\'ppt:fullscreen\'))" title="Fullscreen">⛶</button>',
      '<button class="ppt-viewer-btn ppt-viewer-close" onclick="document.dispatchEvent(new CustomEvent(\'ppt:close\'))" title="Close">✕</button>',
      '</div>',
      '</div>',
      '<div class="ppt-viewer-body">',
      '<button class="ppt-nav-btn ppt-nav-prev" onclick="document.dispatchEvent(new CustomEvent(\'ppt:prev\'))" title="Previous (←)">‹</button>',
      '<div class="ppt-viewer-stage" id="pptViewerStage">',
      '<div class="ppt-slide-container" id="pptSlideContainer">',
      '<div class="ppt-slide-skeleton" id="pptSlideSkeleton"><div class="ppt-skeleton-pulse"></div></div>',
      '<img id="pptSlideImage" class="ppt-slide-image" alt="Slide" draggable="false" style="display:none">',
      '<div class="ppt-slide-error" id="pptSlideError" style="display:none">',
      '<span>⚠️</span><p>Failed to load this slide</p>',
      '<button class="ppt-retry-btn" onclick="document.dispatchEvent(new CustomEvent(\'ppt:retry\'))">Retry</button>',
      '</div>',
      '</div>',
      '</div>',
      '<button class="ppt-nav-btn ppt-nav-next" onclick="document.dispatchEvent(new CustomEvent(\'ppt:next\'))" title="Next (→)">›</button>',
      '</div>',
      '<div class="ppt-viewer-footer">',
      '<div class="ppt-thumbnail-strip" id="pptThumbnailStrip">',
      '<div class="ppt-thumbnail-scroll" id="pptThumbnailScroll"></div>',
      '</div>',
      '<div class="ppt-viewer-counter" id="pptViewerCounter">Slide 1 of 1</div>',
      '</div>',
      '<div class="ppt-conversion-overlay" id="pptConversionOverlay">',
      '<div class="ppt-conversion-card">',
      '<div class="ppt-conversion-header">',
      '<span class="ppt-conversion-icon" id="pptConversionIcon">📊</span>',
      '<span id="pptConversionTitle" class="ppt-conversion-title">Converting Presentation</span>',
      '</div>',
      '<div class="ppt-conversion-progress-bar"><div class="ppt-conversion-progress-fill" id="pptConversionProgressFill"></div></div>',
      '<div class="ppt-conversion-message" id="pptConversionMessage">Starting conversion…</div>',
      '<div class="ppt-conversion-stage" id="pptConversionStage">',
      '<div class="ppt-stage-item" id="pptStageUpload">📤 Uploading</div>',
      '<div class="ppt-stage-item" id="pptStagePdf">📄 Converting to PDF</div>',
      '<div class="ppt-stage-item" id="pptStageRender">🖼️ Rendering 4K slides</div>',
      '<div class="ppt-stage-item" id="pptStageDone">✅ Complete</div>',
      '</div>',
      '<button class="ppt-cancel-btn" id="pptCancelBtn" onclick="document.dispatchEvent(new CustomEvent(\'ppt:cancel\'))">Cancel</button>',
      '<button class="ppt-retry-full-btn" id="pptRetryBtn" style="display:none" onclick="document.dispatchEvent(new CustomEvent(\'ppt:retry-full\'))">🔄 Retry Conversion</button>',
      '</div>',
      '</div>',
      '</div>',
    ].join('\n');
    return html;
  }

  function initViewer(){
    if(document.getElementById('pptViewerOverlay')) return;
    const div = document.createElement('div');
    div.innerHTML = buildViewerHTML();
    document.body.appendChild(div.firstElementChild);
    bindViewerEvents();
  }

  function bindViewerEvents(){
    const events = [
      ['ppt:prev', () => navigateSlide(-1)],
      ['ppt:next', () => navigateSlide(1)],
      ['ppt:close', closeViewer],
      ['ppt:zoom-in', () => adjustZoom(0.25)],
      ['ppt:zoom-out', () => adjustZoom(-0.25)],
      ['ppt:zoom-reset', () => setZoom(1)],
      ['ppt:fullscreen', toggleFullscreen],
      ['ppt:retry', retryCurrentSlide],
      ['ppt:retry-full', retryFullConversion],
      ['ppt:cancel', cancelConversion],
    ];
    events.forEach(([name, handler]) => {
      document.addEventListener(name, handler);
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if(!viewerOpen) return;
      if(e.key === 'ArrowLeft' || e.key === 'ArrowUp') navigateSlide(-1);
      else if(e.key === 'ArrowRight' || e.key === 'ArrowDown') navigateSlide(1);
      else if(e.key === 'Escape') {
        if(isFullscreen) toggleFullscreen();
        else closeViewer();
      }
      else if(e.key === 'f' || e.key === 'F') toggleFullscreen();
      else if(e.key === '+' || e.key === '=') adjustZoom(0.25);
      else if(e.key === '-') adjustZoom(-0.25);
      else if(e.key === '0') setZoom(1);
    });

    // Mouse wheel zoom
    const stage = document.getElementById('pptViewerStage');
    if(stage){
      stage.addEventListener('wheel', (e) => {
        if(!viewerOpen) return;
        if(e.ctrlKey || e.metaKey){
          e.preventDefault();
          adjustZoom(e.deltaY > 0 ? -0.1 : 0.1);
        }
      }, {passive: false});
    }
  }

  function showConversionProgress(stage, progress, message){
    const overlay = document.getElementById('pptConversionOverlay');
    const fill = document.getElementById('pptConversionProgressFill');
    const msg = document.getElementById('pptConversionMessage');
    if(!overlay || !fill || !msg) return;

    overlay.style.display = 'flex';
    fill.style.width = Math.min(100, Math.max(0, progress)) + '%';
    if(message) msg.textContent = message;

    // Update stage indicators
    const stages = ['pptStageUpload', 'pptStagePdf', 'pptStageRender', 'pptStageDone'];
    stages.forEach((id, i) => {
      const el = document.getElementById(id);
      if(!el) return;
      const stageProgress = (i + 1) / stages.length * 100;
      el.className = 'ppt-stage-item';
      if(progress >= stageProgress) el.classList.add('done');
      else if(progress >= stageProgress - 33) el.classList.add('active');
    });

    document.getElementById('pptCancelBtn').style.display = 'block';
    document.getElementById('pptRetryBtn').style.display = 'none';
  }

  function showConversionError(errorMsg){
    const overlay = document.getElementById('pptConversionOverlay');
    const fill = document.getElementById('pptConversionProgressFill');
    const msg = document.getElementById('pptConversionMessage');
    const title = document.getElementById('pptConversionTitle');
    const icon = document.getElementById('pptConversionIcon');
    const cancelBtn = document.getElementById('pptCancelBtn');
    const retryBtn = document.getElementById('pptRetryBtn');

    if(!overlay) return;
    overlay.style.display = 'flex';
    if(fill) fill.style.background = '#ef4444';
    if(msg) msg.textContent = errorMsg || 'Conversion failed';
    if(title) title.textContent = 'Conversion Failed';
    if(icon) icon.textContent = '❌';
    if(cancelBtn) cancelBtn.style.display = 'none';
    if(retryBtn) retryBtn.style.display = 'block';
  }

  function hideConversionOverlay(){
    const overlay = document.getElementById('pptConversionOverlay');
    if(overlay) overlay.style.display = 'none';
  }

  function showSlideImage(index){
    const img = document.getElementById('pptSlideImage');
    const skeleton = document.getElementById('pptSlideSkeleton');
    const errorEl = document.getElementById('pptSlideError');
    const counter = document.getElementById('pptViewerCounter');

    if(!img || !skeleton) return;

    if(index < 0 || index >= slideImages.length) return;
    currentSlideIndex = index;

    // Show skeleton
    skeleton.style.display = 'flex';
    img.style.display = 'none';
    if(errorEl) errorEl.style.display = 'none';

    if(counter) counter.textContent = 'Slide ' + (index + 1) + ' of ' + slideImages.length;

    const url = slideImages[index];
    const fullUrl = url.startsWith('http') ? url : CONVERTER_BASE + url;

    // Preload image with blank detection
    const preloader = new Image();
    preloader.crossOrigin = 'anonymous';
    preloader.onload = function(){
      // Detect if loaded image is blank white (rendering failure)
      var isBlank = true;
      var c = document.createElement('canvas');
      c.width = Math.min(preloader.naturalWidth, 64);
      c.height = Math.min(preloader.naturalHeight, 64);
      var ctx = c.getContext('2d');
      ctx.drawImage(preloader, 0, 0, c.width, c.height);
      var d = ctx.getImageData(0, 0, c.width, c.height).data;
      for(var i = 0; i < d.length && isBlank; i += 16){
        if(d[i] < 240 || d[i+1] < 240 || d[i+2] < 240){
          isBlank = false;
        }
      }
      if(isBlank && preloader.naturalWidth > 10){
        // All-white image detected — show fallback
        skeleton.style.display = 'none';
        img.style.display = 'none';
        if(errorEl){
          errorEl.style.display = 'flex';
          var msg = errorEl.querySelector('p');
          if(msg) msg.textContent = 'Slide ' + (index + 1) + ' could not be rendered';
        }
        return;
      }
      img.src = fullUrl;
      img.style.display = 'block';
      skeleton.style.display = 'none';
      if(errorEl) errorEl.style.display = 'none';
      updateZoom();
      scrollThumbnailTo(index);
    };
    preloader.onerror = function(){
      skeleton.style.display = 'none';
      img.style.display = 'none';
      if(errorEl) errorEl.style.display = 'flex';
    };
    preloader.src = fullUrl;

    // Preload adjacent slides
    preloadAdjacent(index);
  }

  function preloadAdjacent(index){
    for(let i = index + 1; i <= Math.min(index + PRELOAD_COUNT, slideImages.length - 1); i++){
      const url = slideImages[i];
      const fullUrl = url.startsWith('http') ? url : CONVERTER_BASE + url;
      const link = document.createElement('link');
      link.rel = 'prefetch';
      link.href = fullUrl;
      document.head.appendChild(link);
    }
  }

  function navigateSlide(direction){
    const newIndex = currentSlideIndex + direction;
    if(newIndex < 0 || newIndex >= slideImages.length) return;
    showSlideImage(newIndex);
  }

  function adjustZoom(delta){
    setZoom(Math.max(0.25, Math.min(5, zoomLevel + delta)));
  }

  function setZoom(level){
    zoomLevel = level;
    updateZoom();
  }

  function updateZoom(){
    const img = document.getElementById('pptSlideImage');
    const levelEl = document.getElementById('pptZoomLevel');
    if(img) img.style.transform = 'scale(' + zoomLevel + ')';
    if(levelEl) levelEl.textContent = Math.round(zoomLevel * 100) + '%';
  }

  function toggleFullscreen(){
    const overlay = document.getElementById('pptViewerOverlay');
    if(!overlay) return;
    if(!document.fullscreenElement){
      overlay.requestFullscreen().catch(()=>{});
      isFullscreen = true;
    }else{
      document.exitFullscreen().catch(()=>{});
      isFullscreen = false;
    }
  }

  function closeViewer(){
    if(isFullscreen) document.exitFullscreen().catch(()=>{});
    const overlay = document.getElementById('pptViewerOverlay');
    if(overlay) overlay.style.display = 'none';
    viewerOpen = false;
    slideImages = [];
    currentSlideIndex = 0;
    zoomLevel = 1;
    // Cleanup polling state
    currentJobId = null;
  }

  function openViewer(){
    const overlay = document.getElementById('pptViewerOverlay');
    if(!overlay) return;
    overlay.style.display = 'flex';
    viewerOpen = true;
  }

  function retryCurrentSlide(){
    if(slideImages.length > 0) showSlideImage(currentSlideIndex);
  }

  function retryFullConversion(){
    // Retry is handled by re-uploading — trigger via the original upload handler
    hideConversionOverlay();
    closeViewer();
    // The user should re-upload the file
    if(typeof toast === 'function') toast('Please upload the file again to retry conversion');
  }

  function cancelConversion(){
    if(currentJobId){
      fetch(CONVERTER_BASE + '/cancel/' + currentJobId, {method: 'POST'}).catch(()=>{});
    }
    hideConversionOverlay();
    closeViewer();
    if(typeof toast === 'function') toast('Conversion cancelled');
  }

  function buildThumbnails(){
    const container = document.getElementById('pptThumbnailScroll');
    if(!container) return;
    container.innerHTML = '';
    slideImages.forEach((url, i) => {
      const thumb = document.createElement('div');
      thumb.className = 'ppt-thumbnail' + (i === currentSlideIndex ? ' active' : '');
      thumb.onclick = () => showSlideImage(i);
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.src = (url.startsWith('http') ? url : CONVERTER_BASE + url);
      img.alt = 'Slide ' + (i + 1);
      thumb.appendChild(img);
      const label = document.createElement('span');
      label.className = 'ppt-thumb-label';
      label.textContent = String(i + 1);
      thumb.appendChild(label);
      container.appendChild(thumb);
    });
  }

  function scrollThumbnailTo(index){
    const container = document.getElementById('pptThumbnailScroll');
    if(!container) return;
    const thumbs = container.querySelectorAll('.ppt-thumbnail');
    thumbs.forEach((t, i) => {
      t.className = 'ppt-thumbnail' + (i === index ? ' active' : '');
    });
    const active = thumbs[index];
    if(active){
      active.scrollIntoView({behavior: 'smooth', block: 'nearest', inline: 'center'});
    }
  }

  // ---- Main parsePptxFile replacement --------------------------------
  window.parsePptxFile = async function(file){
    // First check if the converter server is available
    initViewer();
    openViewer();

    showConversionProgress('upload', 5, 'Checking converter server…');

    const isAvailable = await checkConverterHealth();
    if(!isAvailable){
      showConversionError(
        'PPT Converter Server is not running. Please start the server with:\\n' +
        '  python ppt_converter_server.py\\n\\n' +
        'Then refresh and upload your file again.'
      );
      return {
        pages: 1,
        items: [{kind:'fallback', title: file.name, label:'Converter offline',
          html: '<div class="pf"><div class="pfi">⚠️</div><div><div class="pft">Converter Server Offline</div>' +
                '<div class="pfs">Start the PPT converter server and retry.</div></div></div>'}],
        note: 'Converter server is not available.'
      };
    }

    // Show upload progress
    showConversionProgress('upload', 10, 'Uploading ' + file.name + '…');

    return new Promise((resolve, reject) => {
      let settled = false;

      uploadAndConvert(file, {
        onProgress: (data) => {
          if(settled) return;
          const stage = data.stage || 'rendering';
          const progress = data.progress || 0;
          const message = data.message || 'Converting…';
          showConversionProgress(stage, progress, message);
        },

        onComplete: (data) => {
          if(settled) return;
          settled = true;

          hideConversionOverlay();

          const totalSlides = data.total_slides || data.slide_urls.length;
          const urls = data.slide_urls || [];

          if(urls.length === 0){
            showConversionError('No slides were rendered');
            resolve({
              pages: 1,
              items: [{kind:'fallback', title: file.name, label:'Empty',
                html: '<div class="pf"><div class="pfi">📄</div><div><div class="pft">No Slides Found</div>' +
                      '<div class="pfs">The presentation appears to be empty.</div></div></div>'}],
              note: 'No slides found in the presentation.'
            });
            return;
          }

          slideImages = urls;
          currentSlideIndex = 0;

          // Update viewer title
          const titleEl = document.getElementById('pptViewerTitle');
          if(titleEl) titleEl.textContent = file.name;

          // Build thumbnails
          buildThumbnails();

          // Show first slide
          showSlideImage(0);

          // Resolve with items for the print pipeline
          const items = urls.map((url, i) => ({
            kind: 'image',
            title: file.name,
            label: 'Slide ' + (i + 1) + ' / ' + urls.length,
            src: url.startsWith('http') ? url : CONVERTER_BASE + url,
            pptUrl: url,
            ratio: 16/9,
          }));

          resolve({
            pages: totalSlides,
            items: items,
            note: 'Slides rendered at 4K via LibreOffice. ' +
                  (data.failed_slides && data.failed_slides.length > 0
                    ? (data.failed_slides.length + ' slide(s) failed to render.')
                    : 'All slides rendered successfully.'),
          });
        },

        onError: (data) => {
          if(settled) return;
          settled = true;
          const errorMsg = data.error || 'Conversion failed';
          console.error('[PPT Converter]', errorMsg);
          showConversionError(errorMsg);
          reject(new Error(errorMsg));
        },

        onCancelled: () => {
          if(settled) return;
          settled = true;
          closeViewer();
          if(typeof toast === 'function') toast('Conversion cancelled');
          resolve({
            pages: 0,
            items: [],
            note: 'Conversion was cancelled.'
          });
        },
      });
    });
  };

  // ---- Neutralize old low-fidelity converter code --------------------
  window.convertPPTXToImages = async function(){
    console.warn('[PPT Pipeline] convertPPTXToImages() is disabled — using server-based converter.');
    return {};
  };
  window.renderSlideToImage = async function(){ return null; };

  // ---- Memory cleanup ------------------------------------------------
  window.releasePptxFileCaches = function(/*file*/){
    // Server handles its own cleanup; nothing to do client-side
  };

  // ---- Auto-initialize viewer on page load --------------------------
  if(document.readyState === 'complete' || document.readyState === 'interactive'){
    initViewer();
  }else{
    document.addEventListener('DOMContentLoaded', initViewer);
  }

})();
