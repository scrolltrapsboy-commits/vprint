$ErrorActionPreference = "Stop"
$p = "C:\Users\vinay\OneDrive\Desktop\printer\index.html"
$c = Get-Content $p -Raw

$c = $c.Replace("2026-04-14-permanent-fix-1", "2026-04-14-ui-lock-3")

$c = [regex]::Replace(
  $c,
  '(?s)<div class="selected-strip" id="selectedStrip">.*?<div class="selected-files" id="selectedFilesStrip"></div>\s*</div>',
  '<div class="selected-strip" id="selectedStrip">`r`n            <div class="selected-head">`r`n              <span>Selected Files</span>`r`n              <div class="selected-actions">`r`n                <span id="selectedFilesCount">0</span>`r`n                <button class="selected-btn" id="selectedAddBtn" type="button">Select</button>`r`n              </div>`r`n            </div>`r`n            <div class="selected-top-actions" id="selectedTopActions">`r`n              <button class="selected-select-all" id="selectedSelectAllBtn" type="button">Select All</button>`r`n            </div>`r`n            <div class="selected-files" id="selectedFilesStrip"></div>`r`n            <div class="selected-delete-bar" id="selectedDeleteBar">`r`n              <span id="selectedDeleteText">0 files selected</span>`r`n              <button class="selected-delete-btn" id="selectedDeleteBtn" type="button">Delete Selected</button>`r`n            </div>`r`n          </div>',
  1
)

$c = [regex]::Replace(
  $c,
  '(?s)<nav class="mobile-nav" id="mobileNav">.*?</nav>',
  '<nav class="mobile-nav" id="mobileNav">`r`n    <button class="mobile-nav-item" type="button" data-target="topbar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"></path><path d="M6.5 9.5V21h11V9.5"></path></svg><small>HOME</small></button>`r`n    <button class="mobile-nav-item active" type="button" data-target="uploadCard"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"></path></svg><small>UPLOAD</small></button>`r`n    <button class="mobile-nav-item" type="button" data-target="summaryCard"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="14" height="16" rx="2"></rect><path d="M8 8h8M8 12h8M8 16h5"></path></svg><small>ORDERS</small></button>`r`n    <button class="mobile-nav-item" type="button" data-target="settingsCard"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"></circle><path d="M4.5 20a7.5 7.5 0 0 1 15 0"></path></svg><small>ACCOUNT</small></button>`r`n  </nav>',
  1
)

$c = [regex]::Replace(
  $c,
  '(?s)<div class="thumb-lightbox" id="thumbLightbox".*?</div>\s*<div class="edit-sheet-bg"',
  '<div class="thumb-lightbox" id="thumbLightbox" onclick="if(event.target===this)closeThumbLightbox()">`r`n  <div class="thumb-lightbox-stage">`r`n    <div class="thumb-lightbox-label" id="thumbLightboxLabel">Preview</div>`r`n    <div class="thumb-lightbox-media" id="thumbLightboxMedia"></div>`r`n    <div class="thumb-lightbox-row">`r`n      <button class="thumb-lightbox-nav prev" type="button" onclick="stepThumbLightbox(-1)">‹</button>`r`n      <div class="thumb-lightbox-count" id="thumbLightboxCount">1/1</div>`r`n      <button class="thumb-lightbox-nav next" type="button" onclick="stepThumbLightbox(1)">›</button>`r`n      <button class="thumb-lightbox-close" type="button" onclick="closeThumbLightbox()">×</button>`r`n    </div>`r`n  </div>`r`n</div>`r`n`r`n<div class="edit-sheet-bg"',
  1
)

if ($c -notmatch 'UI_LOCK_FINAL_FIRST_IMAGE') {
  $css = @'
/* UI_LOCK_FINAL_FIRST_IMAGE */
body{background:#0D0F1A!important;color:#fff!important}
#app{background:#0D0F1A!important}
.dashboard-shell{max-width:420px!important;margin:0 auto!important;padding:0 16px 88px!important}
.sidebar,.topbar-menu,.topbar-grid,.smart-editor-card,.legacy-editor-card,.price-card,.settings-extras{display:none!important}
.wrap{display:block!important;padding:0!important}
.lcol,.rcol{gap:14px!important}
.card{background:#131628!important;border:1px solid #1E2240!important;border-radius:20px!important;box-shadow:none!important}
.topbar{padding:16px 20px!important;background:#0D0F1A!important;border:none!important}
.topbar-brand-title{font-size:18px!important;font-weight:800!important;color:#6C63FF!important;letter-spacing:-.3px!important}
.auth-pill{color:#aaa!important;background:none!important;border:none!important;font-size:14px!important}
.auth-pill.signup{background:linear-gradient(135deg,#7C6FE5,#5368F5)!important;color:#fff!important;font-size:13px!important;border-radius:20px!important;padding:8px 18px!important}
.topbar-avatar{width:36px!important;height:36px!important;border-radius:50%!important;background:#1E2035!important;border:1px solid #2A2D45!important}
.welcome-card{padding:24px 20px 20px!important;margin:0!important;background:transparent!important;border:none!important}
.welcome-title{font-size:36px!important;font-weight:900!important;line-height:1.15!important;letter-spacing:-1px!important}
.welcome-title .accent{color:#6C63FF!important}
.welcome-sub{font-size:13px!important;line-height:1.6!important;color:#5A5F7A!important;margin-top:10px!important}
.welcome-service{background:#131628!important;border:1px solid #1E2240!important;border-radius:12px!important;padding:12px 14px!important;margin-top:14px!important}
#uploadCard{background:transparent!important;border:none!important;padding:0!important}
#uploadCard .ch{padding:0 0 14px!important}
#uploadCard .cb{padding:0!important}
.uz{background:#131628!important;border:1px solid #1E2240!important;border-radius:20px!important;padding:16px!important;display:flex!important;flex-direction:column!important}
.uz-btn{display:flex!important;background:linear-gradient(135deg,#7C6FE5,#5368F5)!important;border:none!important;border-radius:14px!important;padding:14px 18px!important;color:#fff!important;align-items:center!important;gap:10px!important}
.uz-t{font-size:14px!important;font-weight:700!important;color:#fff!important}
.uz-s{font-size:11px!important;color:rgba(255,255,255,.6)!important}
.dpi-label{display:block!important;color:#6C63FF!important;font-size:10px!important;letter-spacing:1px!important;font-weight:700!important;margin:12px 0 7px!important}
.tcs{display:flex!important;gap:5px!important;flex-wrap:wrap!important}
.tc{background:#1E1E1E!important;color:#666!important;border:1px solid #2A2A2A!important;border-radius:20px!important;font-size:10px!important;padding:3px 8px!important}
.selected-strip{display:none!important}
body.has-file .selected-strip{display:flex!important;flex-direction:column!important}
.selected-files{display:flex!important;gap:14px!important;overflow-x:auto!important;padding:8px 4px 12px!important;scroll-snap-type:x mandatory!important;scrollbar-width:none!important}
.selected-files::-webkit-scrollbar{display:none!important}
.selected-file-card{width:150px!important;min-width:150px!important;background:#131628!important;border:1px solid #1E2240!important;border-radius:16px!important;overflow:visible!important}
.selected-file-thumb{height:140px!important;border-radius:16px 16px 0 0!important;overflow:hidden!important}
.selected-file-thumb img{width:100%!important;height:100%!important;object-fit:cover!important}
#settingsCard{margin:0!important}
#settingsCard .ch{padding:16px 16px 0!important}
#settingsCard .cb{padding:14px 16px 16px!important}
#settingsCard .ol{color:#444!important;font-size:10px!important;letter-spacing:1.3px!important}
#settingsCard .or{display:flex!important;gap:8px!important}
#settingsCard .ob{flex:1!important;height:46px!important;background:#1A1A1A!important;border:1px solid #2A2A2A!important;border-radius:12px!important;color:#888!important;font-size:13px!important;font-weight:600!important}
#settingsCard .ob.on{background:linear-gradient(135deg,#7C6FE5,#5368F5)!important;color:#fff!important;border-color:transparent!important}
#settingsCard .ctr{background:#1A1A1A!important;border:1px solid #2A2A2A!important;border-radius:14px!important;padding:5px!important;display:flex!important;justify-content:space-between!important;align-items:center!important}
#settingsCard .cb2{width:44px!important;height:44px!important;border-radius:50%!important;background:#111!important;border:1px solid #2A2A2A!important;color:#6C63FF!important}
#settingsCard .cv{font-size:32px!important;color:#fff!important;font-weight:800!important;line-height:44px!important}
#summaryCard{background:#131628!important;border:1px solid #1E2240!important;border-radius:20px!important;padding:0!important;margin:0!important}
#summaryCard .ch{display:flex!important;padding:16px 16px 0!important}
#summaryCard .cb{padding:10px 18px 6px!important}
#summaryCard .sr{display:flex!important;justify-content:space-between!important;padding:10px 0!important;border-bottom:1px solid #1E1E1E!important}
#summaryCard .sk{color:#777!important;font-size:12px!important}
#summaryCard .sv{color:#ccc!important;font-size:12px!important;font-weight:500!important}
#summaryCard .stot{border-top:1px solid #2A2A2A!important;padding:14px 18px!important;margin-top:12px!important}
#summaryCard .stv{color:#6C63FF!important;font-size:42px!important;font-weight:800!important}
#paymentCard{background:#131628!important;border:1px solid #1E2240!important;border-radius:20px!important;margin:0!important}
#paymentCard .ch{padding:16px 16px 0!important}
#paymentCard .ct{color:#fff!important;font-size:15px!important;font-weight:700!important;letter-spacing:0!important;text-transform:none!important}
#paymentCard .cs{display:block!important;color:#555!important;font-size:11px!important}
#paymentCard .pr{display:flex!important;gap:8px!important;overflow-x:auto!important;scrollbar-width:none!important;margin:0 16px 14px!important;padding:0!important}
#paymentCard .pr::-webkit-scrollbar{display:none!important}
#paymentCard .po{display:flex!important;align-items:center!important;padding:10px 14px!important;background:#1A1A1A!important;border:1px solid #2A2A2A!important;border-radius:14px!important;flex-shrink:0!important}
#paymentCard .po.on{border:1.5px solid #6C63FF!important}
#paymentCard .pi{display:none!important}
#paymentCard .pn{font-size:12px!important;color:#ccc!important;font-weight:600!important}
.pbtn{width:calc(100% - 32px)!important;height:54px!important;margin:0 16px 16px!important;border:none!important;border-radius:16px!important;background:linear-gradient(135deg,#7C6FE5,#5368F5)!important;color:#fff!important;box-shadow:0 8px 24px rgba(108,99,255,.35)!important}
.mobile-nav{height:68px!important;position:sticky!important;bottom:0!important;background:#0D0F1A!important;border-top:1px solid #1A1D30!important;display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr))!important}
.mobile-nav-item{color:#3A3F5A!important;background:transparent!important}
.mobile-nav-item.active{color:#6C63FF!important}
.mobile-nav-item svg{width:22px!important;height:22px!important;stroke:currentColor!important;fill:none!important;stroke-width:2!important}
.mobile-nav-item small{font-size:10px!important;font-weight:600!important;letter-spacing:.3px!important}
.thumb-lightbox{position:fixed!important;inset:0!important;background:rgba(0,0,0,.95)!important;display:flex!important;align-items:center!important;justify-content:center!important;padding:24px!important}
.thumb-lightbox-media{width:min(300px,82vw)!important;height:min(300px,82vw)!important;border-radius:20px!important;border:2px solid #6C63FF!important;box-shadow:0 0 50px rgba(108,99,255,.3)!important}
.thumb-lightbox-media img{width:100%!important;height:100%!important;object-fit:cover!important}
.edit-sheet{max-width:420px!important;background:#131628!important;border-top:1px solid #1E2240!important;border-radius:24px 24px 0 0!important}
'@
  $c = $c -replace '</style>', ($css + "`r`n</style>")
}

Set-Content -Path $p -Value $c -Encoding UTF8
Write-Output "UI_LOCKED_DISK"
