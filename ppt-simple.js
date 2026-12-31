/* ============================================================
   PPT SIMPLE — Clean server-based converter, no viewer overlay
   ------------------------------------------------------------
   Overrides window.parsePptxFile with a simple version that:
     1. Uploads PPT to converter server
     2. Polls for completion
     3. Returns items with image URLs

   Load after vprint-complete.js:
     <script src="vprint-complete.js"></script>
     <script src="ppt-simple.js"></script>
============================================================ */
(function(){
  'use strict';

  var CONVERTER_HOST = '127.0.0.1';
  var CONVERTER_PORT = 5000;
  var CONVERTER_BASE = 'http://' + CONVERTER_HOST + ':' + CONVERTER_PORT;

  function toast(msg){
    try{ if(window.toast) window.toast(msg); }catch(e){}
  }

  async function checkConverterHealth(){
    for(var attempt = 1; attempt <= 5; attempt++){
      try{
        var ctrl = new AbortController();
        var timer = setTimeout(function(){ ctrl.abort(); }, 3000);
        try {
          var resp = await fetch(CONVERTER_BASE + '/health', {signal: ctrl.signal});
        } finally {
          clearTimeout(timer);
        }
        if(resp && resp.ok){
          var data = await resp.json();
          if(data.ok === true) return true;
        }
      }catch(e){}
      if(attempt < 5) await new Promise(function(r){ setTimeout(r, 1200); });
    }
    return false;
  }

  async function pollJobStatus(jobId, callbacks){
    var maxDuration = 5 * 60 * 1000;
    var startTime = Date.now();
    var poll = async function(){
      if(Date.now() - startTime > maxDuration){
        callbacks.onError({error: 'Conversion timed out'});
        return;
      }
      try{
        var resp = await fetch(CONVERTER_BASE + '/status/' + jobId);
        if(!resp.ok){ callbacks.onError({error: 'Status check failed'}); return; }
        var data = await resp.json();
        if(data.status === 'completed'){ callbacks.onComplete(data); return; }
        if(data.status === 'error'){ callbacks.onError({error: data.error || 'Conversion failed'}); return; }
        if(data.status === 'aborted' || data.status === 'cancelling'){ callbacks.onCancelled(data); return; }
        callbacks.onProgress({
          message: data.message || 'Converting slides\u2026',
          progress: data.stage_progress || 50
        });
        setTimeout(poll, 1500);
      }catch(e){
        callbacks.onError({error: 'Connection lost: ' + e.message});
      }
    };
    poll();
  }

  window.parsePptxFile = async function(file){
    console.log('[PPT] Uploading', file.name, 'to converter server\u2026');

    var isAvailable = await checkConverterHealth();
    if(!isAvailable){
      console.warn('[PPT] Converter server not available');
      if(window.toast) window.toast('PPT converter server is offline. Start the server and retry.');
      return {
        pages: 1,
        items: [{
          kind: 'fallback',
          title: file.name,
          label: 'Converter offline',
          html: '<div class="pf"><div class="pfi">\u26A0\uFE0F</div><div><div class="pft">Converter Server Offline</div><div class="pfs">Start the PPT converter server on port 5000 and upload again.</div></div></div>'
        }],
        note: 'Converter server is not available.'
      };
    }

    var formData = new FormData();
    formData.append('file', file);

    try{
      var resp = await fetch(CONVERTER_BASE + '/convert', {method: 'POST', body: formData});
      if(!resp.ok){
        var errData = await resp.json().catch(function(){ return {}; });
        throw new Error(errData.error || 'Upload failed (' + resp.status + ')');
      }
      var data = await resp.json();
      var jobId = data.job_id;
      console.log('[PPT] Uploaded, job ID:', jobId);

      return new Promise(function(resolve, reject){
        pollJobStatus(jobId, {
          onProgress: function(p){
            console.log('[PPT]', p.message || 'Converting\u2026');
          },
          onComplete: function(result){
            console.log('[PPT] Conversion complete:', result.rendered_count, 'slides');
            var urls = result.slide_urls || [];
            if(urls.length === 0){
              resolve({
                pages: 1,
                items: [{
                  kind: 'fallback',
                  title: file.name,
                  label: 'Empty',
                  html: '<div class="pf"><div class="pfi">\uD83D\uDCC4</div><div><div class="pft">No Slides</div><div class="pfs">The presentation appears to be empty.</div></div></div>'
                }],
                note: 'No slides found in the presentation.'
              });
              return;
            }
            var items = urls.map(function(url, i){
              return {
                kind: 'image',
                title: file.name,
                label: 'Slide ' + (i + 1) + ' / ' + urls.length,
                src: url.indexOf('http') === 0 ? url : CONVERTER_BASE + url,
                ratio: 4/3
              };
            });
            resolve({
              pages: result.total_slides || urls.length,
              items: items,
              note: 'Slides rendered at 4K via LibreOffice. ' +
                    (result.failed_slides && result.failed_slides.length > 0
                      ? (result.failed_slides.length + ' slide(s) failed to render.')
                      : 'All slides rendered successfully.')
            });
          },
          onError: function(err){
            console.error('[PPT] Conversion failed:', err.error);
            reject(new Error(err.error || 'Conversion failed'));
          },
          onCancelled: function(){
            console.log('[PPT] Conversion cancelled');
            resolve({
              pages: 0,
              items: [],
              note: 'Conversion was cancelled.'
            });
          }
        });
      });

    }catch(e){
      console.error('[PPT] Upload/conversion failed:', e.message);
      if(window.toast) window.toast('PPT conversion failed: ' + e.message);
      throw e;
    }
  };

  console.log('[PPT] Simple converter loaded - server-based, no viewer overlay');
})();
