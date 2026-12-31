$ErrorActionPreference = "Stop"
$port = 8000
$dir = "C:\Users\vinay\OneDrive\Desktop\printer"

$listener = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
    Stop-Process -Id $listener.OwningProcess -Force
}

Set-Location $dir
python .\dev_server.py --host 127.0.0.1 --port $port --directory $dir
