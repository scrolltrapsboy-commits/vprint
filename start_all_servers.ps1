# V PRINT — Start All Servers
# Starts the static dev server AND the PPT converter server side by side

Write-Host "╔══════════════════════════════════════════════════╗" -ForegroundColor Cyan
Write-Host "║        V PRINT — Starting All Servers          ║" -ForegroundColor Cyan
Write-Host "╚══════════════════════════════════════════════════╝" -ForegroundColor Cyan
Write-Host ""

# Check LibreOffice availability
$soffice = Get-Command "soffice" -ErrorAction SilentlyContinue
if (-not $soffice) {
    $paths = @(
        "C:\Program Files\LibreOffice\program\soffice.exe",
        "C:\Program Files (x86)\LibreOffice\program\soffice.exe",
        "$env:LOCALAPPDATA\Programs\LibreOffice\program\soffice.exe"
    )
    foreach ($p in $paths) {
        if (Test-Path $p) {
            $soffice = $p
            break
        }
    }
}

if (-not $soffice) {
    Write-Host "⚠  LibreOffice not found. PPT conversion will not work." -ForegroundColor Yellow
    Write-Host "   Install from: https://www.libreoffice.org/download/" -ForegroundColor Yellow
    Write-Host ""
} else {
    Write-Host "✓ LibreOffice found: $soffice" -ForegroundColor Green
}

Write-Host "Starting servers..." -ForegroundColor Cyan
Write-Host ""

# Kill any existing servers on the ports
$existing = Get-Process -Name "python" -ErrorAction SilentlyContinue | Where-Object {
    $_.CommandLine -match "dev_server" -or $_.CommandLine -match "ppt_converter"
}
if ($existing) {
    Write-Host "Stopping existing server processes..." -ForegroundColor Yellow
    $existing | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
}

# Start PPT converter server in background
Write-Host "Starting PPT Converter Server..." -ForegroundColor Cyan
$converterJob = Start-Job -ScriptBlock {
    param($scriptPath)
    Set-Location $scriptPath
    python ppt_converter_server.py --timeout 600 2>&1
} -ArgumentList (Get-Location).Path

Start-Sleep -Seconds 2

# Check if converter started
$converterOutput = Receive-Job -Job $converterJob -ErrorAction SilentlyContinue
if ($converterOutput) {
    Write-Host "$converterOutput" -ForegroundColor Gray
}

Write-Host ""
Write-Host "Starting Static Dev Server..." -ForegroundColor Cyan

# Start the static dev server in foreground
try {
    python dev_server.py --host 127.0.0.1 --port 8000
} finally {
    # Cleanup on exit
    Write-Host ""
    Write-Host "Shutting down servers..." -ForegroundColor Yellow
    Stop-Job -Job $converterJob -ErrorAction SilentlyContinue
    Remove-Job -Job $converterJob -ErrorAction SilentlyContinue
    Write-Host "All servers stopped." -ForegroundColor Green
}
