# 做安裝包：把 installer\ 的檔案和最新的 worker.py 放進 dist\派車worker安裝包\，再壓成 zip
# 用法（在專案資料夾）：powershell -ExecutionPolicy Bypass -File .\tools\make_package.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$name = '派車worker安裝包'
$out  = Join-Path $root "dist\$name"
$zip  = Join-Path $root "dist\$name.zip"

if (Test-Path $out) { Remove-Item $out -Recurse -Force }
if (Test-Path $zip) { Remove-Item $zip -Force }
New-Item -ItemType Directory -Force $out | Out-Null

Copy-Item (Join-Path $root 'installer\*') $out
Copy-Item (Join-Path $root 'worker.py') $out
Copy-Item (Join-Path $root 'launcher.py') $out
foreach ($f in 'worker_key.txt', 'worker_config.json', 'worker.log') {   # 保險：金鑰和紀錄絕對不能進安裝包
    if (Test-Path (Join-Path $out $f)) { Remove-Item (Join-Path $out $f) }
}
Compress-Archive -Path $out -DestinationPath $zip
Write-Host "安裝包：$zip" -ForegroundColor Green
Get-ChildItem $out | Select-Object Name, Length | Format-Table -AutoSize
