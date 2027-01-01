/* V PRINT browser-to-tablet print bridge. Same-origin requests only. */
(function () {
  "use strict";
  const button=document.getElementById("payBtn"),status=document.getElementById("vprintPrintStatus");
  if(!button||!status)return;
  let running=false;
  const api="/api/print-bridge",wait=ms=>new Promise(r=>setTimeout(r,ms));
  function say(message,bad){status.textContent=message;status.style.color=bad?"#ff8b8b":"#b8c3d8";}
  async function readJson(response){const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||("Server returned HTTP "+response.status));return data;}
  function loadImage(src){return new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error("Could not prepare a document page for printing."));im.src=src;});}
  async function makePdf(){
    if(!window.jspdf?.jsPDF)throw new Error("PDF engine did not load. Refresh the page.");
    if(!Array.isArray(window.pagesArray)||!window.pagesArray.length)throw new Error("Upload a document first.");
    if(window.pendingFiles>0)throw new Error("Document processing is not finished. Wait for the loading indicator.");
    const pdf=new window.jspdf.jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
    const pages=window.pagesArray.slice();
    for(let i=0;i<pages.length;i++){
      const p=pages[i];let data=p.hiRes||p.thumbnail;
      if(p.pdfDoc&&p.pageNum){const docPage=await p.pdfDoc.getPage(p.pageNum),vp=docPage.getViewport({scale:2}),canvas=document.createElement("canvas");canvas.width=Math.ceil(vp.width);canvas.height=Math.ceil(vp.height);await docPage.render({canvasContext:canvas.getContext("2d"),viewport:vp}).promise;data=canvas.toDataURL("image/jpeg",.94);}
      if(!data||!data.startsWith("data:image/"))throw new Error("Page "+(i+1)+" is not ready. Remove it and upload it again.");
      const im=await loadImage(data);if(i)pdf.addPage("a4","portrait");
      const scale=Math.min(190/im.width,277/im.height),w=im.width*scale,h=im.height*scale;
      pdf.addImage(data,data.startsWith("data:image/png")?"PNG":"JPEG",(210-w)/2,(297-h)/2,w,h,undefined,"FAST");
    }
    return pdf.output("blob");
  }
  async function run(){
    if(running)return;running=true;button.disabled=true;button.setAttribute("aria-busy","true");
    try{
      say("Checking V PRINT CONNECT…");
      const info=await readJson(await fetch(api+"/available-devices",{cache:"no-store",credentials:"same-origin"}));
      const devices=(info.devices||[]).filter(d=>d.online),device=devices.find(d=>d.printer&&d.printer.online);
      if(!devices.length)throw new Error("No tablet is online. Open V PRINT CONNECT and start the bridge.");
      if(!device)throw new Error("Tablet is online, but the printer is not ready: "+((devices[0].printer||{}).detail||"unknown status"));
      const key=window.prompt("Enter the V PRINT registration key:");
      if(!key){say("Print cancelled.");return;}
      say("Preparing print-ready PDF…");const blob=await makePdf();
      if(blob.size>50*1024*1024)throw new Error("Print PDF exceeds the 50 MB limit.");
      const form=new FormData();form.append("file",blob,"vprint-order.pdf");form.append("deviceId",device.deviceId);
      form.append("copies",String(Math.max(1,Math.min(50,Number(window.copies)||1))));form.append("paper","A4");form.append("orientation","portrait");
      say("Sending document to "+(device.name||"tablet")+"…");
      const result=await readJson(await fetch(api+"/submit",{method:"POST",headers:{"X-Registration-Key":key},body:form,credentials:"same-origin"}));
      const id=result.job&&result.job.id;if(!id)throw new Error("Server did not return a print job ID.");
      const deadline=Date.now()+10*60*1000;
      while(Date.now()<deadline){
        await wait(2500);const state=await readJson(await fetch(api+"/public/jobs/"+encodeURIComponent(id),{cache:"no-store",credentials:"same-origin"}));
        const job=state.job||{};
        if(job.status==="completed"){say("Printer reported that the job completed.");return;}
        if(["failed","unknown","cancelled"].includes(job.status))throw new Error(job.error||("Print job "+job.status+"."));
        say(job.message||(job.status==="queued"?"Waiting for tablet…":"Tablet is printing…"));
      }
      throw new Error("No final status received. Check the printer before submitting again.");
    }catch(error){console.error("[V PRINT]",error);say(error.message||"Print failed.",true);window.alert("V PRINT: "+(error.message||"Print failed."));}
    finally{running=false;button.disabled=false;button.removeAttribute("aria-busy");}
  }
  button.addEventListener("click",e=>{e.preventDefault();run();});
  button.textContent="Send to Printer";say("Upload a document, then send it to the registered tablet.");
})();