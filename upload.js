/* Connects the file picker and drop zone to the preview and print pipeline.
   Only documents that can be drawn faithfully are accepted: a page without an
   image would otherwise print as just its file name. */
(function(){
  'use strict';
  const input=document.getElementById('fi');
  const zone=document.getElementById('uz');
  if(!input||!zone)return;
  let loading=0;

  const LIMIT=40*1024*1024;
  const extension=name=>(name.split('.').pop()||'').toLowerCase();

  function canvasFor(width,height){
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d',{alpha:false});
    if(!ctx)throw new Error('This browser could not draw the page. Try a smaller file.');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
    return {canvas,ctx};
  }

  async function pdfItems(file){
    if(!window.pdfjsLib)throw new Error('The PDF reader did not load. Refresh the page.');
    const pdf=await window.pdfjsLib.getDocument({data:await readFileBuffer(file)}).promise;
    if(pdf.numPages>100)throw new Error(file.name+' has more than 100 pages. Split it first.');
    const items=[];
    for(let n=1;n<=pdf.numPages;n++){
      const page=await pdf.getPage(n);
      const base=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:1600/Math.max(base.width,base.height)});
      const {canvas,ctx}=canvasFor(Math.round(viewport.width),Math.round(viewport.height));
      await page.render({canvasContext:ctx,viewport,intent:'print'}).promise;
      items.push({kind:'pdf',title:file.name,label:'Page '+n,src:canvas.toDataURL('image/jpeg',0.92)});
    }
    return items;
  }

  function loadImage(url){
    return new Promise((resolve,reject)=>{
      const img=new Image();
      img.onload=()=>resolve(img);
      img.onerror=()=>reject(new Error('That image could not be read.'));
      img.src=url;
    });
  }

  async function imageItems(file){
    const url=URL.createObjectURL(file);
    try{
      const img=await loadImage(url);
      const k=Math.min(1,2400/Math.max(img.naturalWidth,img.naturalHeight));
      const {canvas,ctx}=canvasFor(Math.max(1,Math.round(img.naturalWidth*k)),Math.max(1,Math.round(img.naturalHeight*k)));
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      return [{kind:'image',title:file.name,label:file.name,src:canvas.toDataURL('image/jpeg',0.92),ratio:canvas.width/canvas.height}];
    }finally{URL.revokeObjectURL(url);}
  }

  async function textItems(file){
    const W=1240,H=1754,margin=110,step=34;
    const perPage=Math.floor((H-2*margin)/step);
    const measure=canvasFor(1,1).ctx;
    measure.font='24px monospace';
    const lines=[];
    for(let line of (await file.text()).replace(/\r\n?/g,'\n').replace(/\t/g,'    ').split('\n')){
      do{
        let n=line.length;
        while(n>1&&measure.measureText(line.slice(0,n)).width>W-2*margin)n--;
        lines.push(line.slice(0,n));line=line.slice(n);
      }while(line);
    }
    if(lines.length>perPage*100)throw new Error(file.name+' is longer than 100 pages.');
    const items=[];
    for(let start=0;start<lines.length;start+=perPage){
      const {canvas,ctx}=canvasFor(W,H);
      ctx.fillStyle='#000';ctx.font='24px monospace';ctx.textBaseline='top';
      lines.slice(start,start+perPage).forEach((t,i)=>ctx.fillText(t,margin,margin+i*step));
      items.push({kind:'doc',title:file.name,label:'Page '+(items.length+1),src:canvas.toDataURL('image/jpeg',0.92)});
    }
    return items;
  }

  async function itemsFor(file){
    if(file.size>LIMIT)throw new Error(file.name+' is larger than 40 MB.');
    const ext=extension(file.name);
    if(ext==='pdf')return pdfItems(file);
    if(['jpg','jpeg','png','webp'].includes(ext))return imageItems(file);
    if(ext==='txt')return textItems(file);
    if(ext==='ppt'||ext==='pptx'){
      const result=await window.parsePptxFile(file);
      const items=(result&&result.items)||[];
      if(!items.length||items.some(item=>!item.src))throw new Error((result&&result.note)||'The presentation could not be converted. Save it as PDF and upload that.');
      return items;
    }
    throw new Error('Word and other '+ext.toUpperCase()+' files cannot be printed accurately here. Save it as PDF and upload that.');
  }

  // Settings buttons (called from onclick attributes).
  window.pick=function(button){
    const group=button.dataset.g,value=button.dataset.v;
    if(group==='sides'&&value==='double'){
      window.alert('Double-sided printing is not supported: the tablet prints one side per sheet.');
      return;
    }
    S[group]=group==='perSheet'?Number(value):value;
    button.parentElement.querySelectorAll('.ob').forEach(b=>b.classList.toggle('on',b===button));
    window.invalidateSheetCache?.();
    show();
  };
  window.chg=function(step){
    S.copies=Math.max(1,Math.min(50,S.copies+step));
    document.getElementById('cnum').textContent=S.copies;
    show();
  };

  function show(){
    const name=document.getElementById('fname');
    if(name)name.textContent=getFileLabel();
    ref();
    renderPreviewLayouts();
  }

  async function load(list){
    const files=Array.from(list||[]);
    if(!files.length)return;
    const mine=++loading;
    // Clear first, so a failed or unfinished load can never print the previous file.
    Object.assign(S,{file:null,files:[],pages:0,previewItems:[],fileType:'none',selectedIndex:0});
    window.invalidateSheetCache?.();
    show();
    window.toast?.('Preparing preview…');
    try{
      const items=[];
      for(const file of files)items.push(...await itemsFor(file));
      if(mine!==loading)return;
      const kinds=new Set(items.map(item=>item.kind==='image'?'image':'document'));
      Object.assign(S,{file:files[0],files,pages:items.length,previewItems:items,
        fileType:kinds.size>1?'mixed':kinds.has('image')?'image':'pdf'});
      window.invalidateSheetCache?.();
      show();
      window.toast?.('Ready to print: '+items.length+(items.length===1?' page':' pages'));
    }catch(error){
      if(mine!==loading)return;
      console.error('[V PRINT] Could not load the file:',error);
      window.alert(error?.name==='PasswordException'?'This PDF is password protected. Remove the password and upload it again.':(error?.message||'Could not read that file.'));
    }
  }

  input.addEventListener('change',()=>{load(input.files);input.value='';});
  ['dragenter','dragover'].forEach(type=>zone.addEventListener(type,e=>e.preventDefault()));
  zone.addEventListener('drop',e=>{e.preventDefault();load(e.dataTransfer?.files);});
})();
