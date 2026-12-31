$p='C:\Users\vinay\OneDrive\Desktop\printer\index.html'
$c=Get-Content $p -Raw

$c=$c.Replace('<div class="welcome-tag">PREMIUM</div>','<div class="welcome-tag">✦ PREMIUM PRINTING</div>')
$c=$c.Replace('High-fidelity cloud printing delivered with ethereal precision.','Upload files, set print preferences, and place premium print orders in seconds.')
$c=$c.Replace('<div class="uz-t">Upload your documents</div>','<div class="uz-t">Choose Files to Print</div>')
$c=$c.Replace('<div class="uz-s">Tap to browse or drag files here</div>','<div class="uz-s">Tap to browse or drag files here</div>`r`n            <button class="upload-pill" type="button">Upload File</button>')

$old=@'
          <div class="selected-strip" id="selectedStrip">
            <div class="selected-head">
              <span>SELECTED FILES</span>
              <span id="selectedFilesCount">0 ITEMS</span>
            </div>
            <div class="selected-files" id="selectedFilesStrip"></div>
          </div>
'@
$new=@'
          <div class="selected-strip" id="selectedStrip">
            <div class="selected-head">
              <span>Selected Files</span>
              <div class="selected-actions">
                <span id="selectedFilesCount">0</span>
                <button class="selected-btn" id="selectedAddBtn" type="button">Select</button>
                <button class="selected-btn" id="selectedDeleteAllBtn" type="button">Select All</button>
              </div>
            </div>
            <div class="selected-top-actions" id="selectedTopActions">
              <button class="selected-select-all" id="selectedSelectAllBtn" type="button">Select All</button>
            </div>
            <div class="selected-files" id="selectedFilesStrip"></div>
            <div class="selected-delete-bar" id="selectedDeleteBar">
              <span id="selectedDeleteText">0 files selected</span>
              <button class="selected-delete-btn" id="selectedDeleteBtn" type="button">Delete Selected</button>
            </div>
          </div>
'@
$c=$c.Replace($old,$new)

Set-Content $p $c -Encoding UTF8
Write-Output 'UI_BLOCKS_UPDATED'
