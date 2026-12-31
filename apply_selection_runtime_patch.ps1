$p='C:\Users\vinay\OneDrive\Desktop\printer\index.html'
$c=Get-Content $p -Raw

if($c -notmatch '\.selected-file-check\{'){
$css=@'

/* Selection mode runtime styles */
.selected-file-check{position:absolute;top:8px;left:8px;width:20px;height:20px;border-radius:50%;border:2px solid #4A4F6A;background:transparent;display:none;align-items:center;justify-content:center;z-index:6;color:#fff;font-size:12px;font-weight:800}
.selected-strip.selection-mode .selected-file-check{display:flex}
.selected-file-card.sel .selected-file-check{border-color:#6C63FF;background:linear-gradient(135deg,#7C6FE5,#5368F5)}
.selected-top-actions{display:none;justify-content:flex-end}
.selected-strip.selection-mode .selected-top-actions{display:flex}
.selected-delete-bar{display:none}
.selected-strip.selection-mode.has-selected .selected-delete-bar{display:flex}
.selected-strip.selection-mode #selectedAddBtn{color:#6C63FF;border-color:#6C63FF}
'@
$c=$c.Replace('</style>',"$css`r`n</style>")
}

if($c -notmatch 'vprintSelectionRuntimePatch'){
$js=@'
<script>
(function vprintSelectionRuntimePatch(){
  var selectedMode=false;
  var selectedIndexes=new Set();

  function el(id){ return document.getElementById(id); }
  function cards(){ return Array.from(document.querySelectorAll('#selectedFilesStrip .selected-file-card')); }

  function ensureChecks(){
    cards().forEach(function(card){
      if(!card.querySelector('.selected-file-check')){
        var btn=document.createElement('button');
        btn.type='button';
        btn.className='selected-file-check';
        btn.setAttribute('data-action','check');
        btn.textContent='✓';
        card.insertBefore(btn, card.firstChild);
      }
    });
  }

  function renderSelectionUI(){
    ensureChecks();
    var strip=el('selectedStrip');
    var count=el('selectedFilesCount');
    var text=el('selectedDeleteText');
    var toggle=el('selectedAddBtn');
    if(!strip) return;

    strip.classList.toggle('selection-mode',selectedMode);
    strip.classList.toggle('has-selected',selectedIndexes.size>0);
    if(count) count.textContent=String(cards().length);
    if(text) text.textContent=selectedIndexes.size+' file'+(selectedIndexes.size===1?'':'s')+' selected';
    if(toggle) toggle.textContent=selectedMode?'Done':'Select';

    cards().forEach(function(card,i){
      card.classList.toggle('sel',selectedIndexes.has(i));
    });
  }

  function clearSelection(){ selectedIndexes.clear(); renderSelectionUI(); }

  document.addEventListener('click', function(e){
    var t=e.target;
    if(!t) return;

    if(t.id==='selectedAddBtn'){
      selectedMode=!selectedMode;
      selectedIndexes.clear();
      renderSelectionUI();
      e.preventDefault();
      return;
    }

    if(t.id==='selectedDeleteAllBtn' || t.id==='selectedSelectAllBtn'){
      if(!selectedMode) return;
      selectedIndexes.clear();
      cards().forEach(function(_,i){ selectedIndexes.add(i); });
      renderSelectionUI();
      e.preventDefault();
      return;
    }

    if(t.id==='selectedDeleteBtn'){
      if(!selectedMode || !selectedIndexes.size) return;
      var idxs=Array.from(selectedIndexes).sort(function(a,b){ return b-a; });
      idxs.forEach(function(i){
        var card=cards()[i];
        if(card){
          var x=card.querySelector('.selected-file-x');
          if(x) x.click();
        }
      });
      selectedIndexes.clear();
      setTimeout(renderSelectionUI,350);
      e.preventDefault();
      return;
    }

    var card=t.closest('#selectedFilesStrip .selected-file-card');
    if(!card) return;

    if(selectedMode){
      if(t.closest('.selected-file-x') || t.closest('.selected-file-edit')) return;
      var all=cards();
      var idx=all.indexOf(card);
      if(idx>=0){
        if(selectedIndexes.has(idx)) selectedIndexes.delete(idx);
        else selectedIndexes.add(idx);
      }
      renderSelectionUI();
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  var stripEl=el('selectedFilesStrip');
  if(stripEl){
    var mo=new MutationObserver(function(){
      selectedIndexes.forEach(function(i){ if(i>=cards().length) selectedIndexes.delete(i); });
      renderSelectionUI();
    });
    mo.observe(stripEl,{childList:true,subtree:false});
  }

  renderSelectionUI();
})();
</script>
'@
$c=$c.Replace('</body>',"$js`r`n</body>")
}

Set-Content $p $c -Encoding UTF8
Write-Output 'SELECTION_RUNTIME_PATCHED'
