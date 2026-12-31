$p='C:\Users\vinay\OneDrive\Desktop\printer\index.html'
$c=Get-Content $p -Raw

$c=$c.Replace('Fast premium document printing from your phone.','High-fidelity cloud printing delivered with ethereal precision.')
$c=$c.Replace('Choose Files to Print','Upload your documents')

$oldNav1=@'
<button class="mobile-nav-item" type="button" data-target="topbar"><span>â</span><small>Home</small></button>
'@
$newNav1=@'
<button class="mobile-nav-item" type="button" data-target="topbar"><span>*</span><small>HOME</small></button>
'@
$c=$c.Replace($oldNav1.Trim(),$newNav1.Trim())

$oldNav2=@'
<button class="mobile-nav-item active" type="button" data-target="uploadCard"><span>â</span><small>Upload</small></button>
'@
$newNav2=@'
<button class="mobile-nav-item active" type="button" data-target="uploadCard"><span>*</span><small>UPLOAD</small></button>
'@
$c=$c.Replace($oldNav2.Trim(),$newNav2.Trim())

$oldNav3=@'
<button class="mobile-nav-item" type="button" data-target="summaryCard"><span>â¡</span><small>Orders</small></button>
'@
$newNav3=@'
<button class="mobile-nav-item" type="button" data-target="summaryCard"><span>=</span><small>ORDERS</small></button>
'@
$c=$c.Replace($oldNav3.Trim(),$newNav3.Trim())

$oldNav4=@'
<button class="mobile-nav-item" type="button" data-target="settingsCard"><span>â</span><small>Settings</small></button>
'@
$newNav4=@'
<button class="mobile-nav-item" type="button" data-target="settingsCard"><span>O</span><small>ACCOUNT</small></button>
'@
$c=$c.Replace($oldNav4.Trim(),$newNav4.Trim())

$oldSheet=@'
<div class="edit-sheet-grab"></div>
	<button class="edit-sheet-btn" type="button" onclick="editSheetRename()">Rename</button>
	<button class="edit-sheet-btn" type="button" onclick="editSheetOpen('crop')">Crop</button>
	<button class="edit-sheet-btn" type="button" onclick="editSheetOpen('rotate')">Rotate</button>
	<button class="edit-sheet-btn danger" type="button" onclick="editSheetRemove()">Remove</button>
'@
$newSheet=@'
<div class="edit-sheet-grab"></div>
	<div class="edit-sheet-title" id="editSheetTitle">Selected file</div>
	<div class="edit-sheet-grid">
		<button class="edit-sheet-btn" type="button" onclick="editSheetRename()">Rename</button>
		<button class="edit-sheet-btn" type="button" onclick="editSheetOpen('crop')">Crop</button>
		<button class="edit-sheet-btn" type="button" onclick="editSheetOpen('rotate')">Rotate</button>
		<button class="edit-sheet-btn danger" type="button" onclick="editSheetRemove()">Remove</button>
	</div>
	<button class="edit-sheet-cancel" type="button" onclick="closeEditSheet()">Cancel</button>
'@
$c=$c.Replace($oldSheet.Trim(),$newSheet.Trim())

$c=$c.Replace('.edit-sheet-grab{width:46px;height:4px;border-radius:999px;background:#2b3153;margin:4px auto 12px}','.edit-sheet-grab{width:36px;height:4px;border-radius:2px;background:#2A2D45;margin:0 auto 18px}')
$c=$c.Replace('.edit-sheet-btn{width:100%;height:44px;border:none;border-radius:12px;background:#1A1D30;color:#d8dbeb;font-size:13px;font-weight:700;margin-bottom:8px;text-align:left;padding:0 14px}','.edit-sheet-btn{width:100%;height:52px;border:1px solid #2A2D45;border-radius:14px;background:#1A1D30;color:#ccc;font-size:13px;font-weight:600;margin:0;display:flex;align-items:center;justify-content:center;gap:8px;text-align:center;padding:0;cursor:pointer}')
$c=$c.Replace('.edit-sheet-btn.danger{color:#ff8b8b}','.edit-sheet-btn:hover{border-color:#6C63FF;color:#6C63FF}`r`n.edit-sheet-btn.danger{color:#ff6b6b;border-color:#3a1a1a}`r`n.edit-sheet-title{color:#fff;font-size:16px;font-weight:700;margin-bottom:16px;text-align:left}`r`n.edit-sheet-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}`r`n.edit-sheet-cancel{width:100%;height:48px;background:#1A1D30;border:1px solid #2A2D45;border-radius:14px;color:#5A5F7A;font-size:14px;font-weight:600;margin-top:10px;cursor:pointer}')

$c=$c.Replace('position:fixed;left:0;right:0;bottom:0;height:68px','position:sticky;left:0;right:0;bottom:0;height:68px')

Set-Content $p $c -Encoding UTF8
Write-Output 'UI_DISK_FIXED'
