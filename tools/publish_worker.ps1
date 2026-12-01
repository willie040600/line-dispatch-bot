# 發布新版 worker：把 worker.py 寫進 Apps Script（worker_code.js），上傳並部署。
# 各台電腦上的 worker 一小時內會自己下載新版、檢查校驗碼和語法後換掉，再由 launcher.py 重開。
# 用法（在專案資料夾）：powershell -ExecutionPolicy Bypass -File .\tools\publish_worker.ps1 -Note "這次改了什麼"
param([Parameter(Mandatory = $true)][string]$Note)

$ErrorActionPreference = 'Stop'
$root   = Split-Path $PSScriptRoot -Parent
$gasDir = Join-Path $root 'apps-script'
$deploymentId = 'AKfycbxvr8swlgLjkxmUJIVd6dDCzcRp0U8hMeRK-bqRPQNBXoZydhuLtHyPHI2PHOSdWZJvvQ'   # 換到台崧的 Apps Script 時要改

$py = Join-Path $root 'worker.py'
& py -I -c "import ast,sys; ast.parse(open(sys.argv[1],encoding='utf-8').read())" $py
if ($LASTEXITCODE) { throw 'worker.py 有語法錯誤，不發布' }

$bytes = [IO.File]::ReadAllBytes($py)
$sha = (Get-FileHash $py -Algorithm SHA256).Hash.ToLower()
$b64 = [Convert]::ToBase64String($bytes)
$js = "// 這個檔案由 tools/publish_worker.ps1 產生，不要手改。內容是 worker.py（base64）。`n" +
      "// 發布時間：$(Get-Date -Format 'yyyy/MM/dd HH:mm')　說明：$Note`n" +
      "const WORKER_PY_SHA = '$sha';`n" +
      "const WORKER_PY_B64 = '$b64';`n"
[IO.File]::WriteAllText((Join-Path $gasDir 'worker_code.js'), $js, (New-Object Text.UTF8Encoding $false))
Write-Host "worker.py 版本 $($sha.Substring(0, 8))（$($bytes.Length) bytes）" -ForegroundColor Cyan

Push-Location $gasDir
try {
    clasp.cmd push
    if ($LASTEXITCODE) { throw 'clasp push 失敗' }
    clasp.cmd deploy -i $deploymentId -d "worker $($sha.Substring(0, 8))：$Note"
    if ($LASTEXITCODE) { throw 'clasp deploy 失敗' }
} finally { Pop-Location }
Write-Host '發布完成。worker 一小時內會自動更新；私訊機器人「狀態」可以看目前版本。' -ForegroundColor Green
