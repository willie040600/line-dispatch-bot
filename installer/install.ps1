# 派車 worker 安裝程式（Windows 10／11，不需要系統管理員權限）
# 做的事：檢查電腦規格 → 複製程式 → 裝 Python（免安裝版）→ 裝 Ollama → 下載 AI 模型 → 設定 WORKER_KEY → 設開機自動執行
# 用法：雙擊「安裝.bat」。重複執行沒關係：已經裝好的步驟會跳過，worker.py 會換成這次的版本（等於更新）。
param(
    [string]$KeyFile,         # 已經有 worker_key.txt 時直接複製它，不用手動貼
    [string]$AppsScriptUrl,   # 不填就沿用設定檔裡的網址（第一次裝用預設網址）
    [switch]$Unattended       # 不問任何問題（測試用），一定要搭配 -KeyFile
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Windows PowerShell 5.1 顯示下載進度條會很慢
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$TaskName   = 'DispatchWorker'
$InstallDir = Join-Path $env:LOCALAPPDATA 'DispatchWorker'
$PyVersion  = '3.14.10'
$PyUrl      = "https://www.python.org/ftp/python/$PyVersion/python-$PyVersion-embed-amd64.zip"
$PySha256   = '90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159'   # python.org 公布的校驗碼
$DefaultUrl = 'https://script.google.com/macros/s/AKfycbxvr8swlgLjkxmUJIVd6dDCzcRp0U8hMeRK-bqRPQNBXoZydhuLtHyPHI2PHOSdWZJvvQ/exec'
$DefaultModel = 'gemma3:4b'
$Steps = 7

function Say($msg, $color = 'White') { Write-Host $msg -ForegroundColor $color }
function Step($n, $msg) { Write-Host ''; Write-Host "[$n/$Steps] $msg" -ForegroundColor Cyan }
function Ok($msg) { Say "  [OK] $msg" Green }
function Warn($msg) { Say "  [注意] $msg" Yellow }
function Ask($msg) { if ($Unattended) { return $true }; (Read-Host "$msg (y/n)") -eq 'y' }
function Write-Utf8($path, $text) { [IO.File]::WriteAllText($path, $text, (New-Object Text.UTF8Encoding $false)) }
function Test-Sha($file, $sha) { (Get-FileHash $file -Algorithm SHA256).Hash.ToLower() -eq $sha.ToLower() }

function Test-Ollama {
    try { Invoke-WebRequest 'http://localhost:11434/api/version' -UseBasicParsing -TimeoutSec 3 | Out-Null; return $true }
    catch { return $false }
}

function Find-Ollama {
    $c = Get-Command ollama -ErrorAction SilentlyContinue
    if ($c) { return $c.Source }
    $p = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
    if (Test-Path $p) { return $p }
    return $null
}

# 停掉正在跑的 worker（排程工作，以及舊版用開機捷徑啟動的）
function Stop-Worker {
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $TaskName }
    Get-CimInstance Win32_Process -Filter "Name='pythonw.exe' OR Name='python.exe'" |
        Where-Object { $_.CommandLine -match 'DispatchWorker\\(worker|launcher)\.py|line_bot\\worker\.py' -and $_.CommandLine -notmatch '--test' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force; Say "  已停止舊的 worker（PID $($_.ProcessId)）" }
}

# 用 worker 的金鑰呼叫 Apps Script：OK / NG / $null（連不到）
function Test-WorkerKey($url, $key) {
    for ($i = 1; $i -le 3; $i++) {
        try {
            $r = Invoke-WebRequest "$url`?key=$key" -Method Post -Body '{"action":"ping"}' -ContentType 'application/json' -UseBasicParsing -TimeoutSec 60
            if ($r.Content -match 'action') { return 'OK' } else { return 'NG' }   # 金鑰對會回「不認得的 action」，不會拿走任何工作
        } catch { Start-Sleep 3 }
    }
    return $null
}

function Find-Source($name) {
    @((Join-Path $PSScriptRoot $name), (Join-Path (Split-Path $PSScriptRoot -Parent) $name)) |
        Where-Object { Test-Path $_ } | Select-Object -First 1
}
$workerSrc   = Find-Source 'worker.py'
$launcherSrc = Find-Source 'launcher.py'
if (-not $workerSrc -or -not $launcherSrc) { throw '找不到 worker.py 或 launcher.py，請確認它們和 install.ps1 放在同一個資料夾' }
if ($Unattended -and -not $KeyFile) { throw '-Unattended 一定要搭配 -KeyFile' }

Say '==================== 派車 worker 安裝程式 ====================' Cyan
Say "安裝位置：$InstallDir"

# ---------- 1. 檢查電腦規格 ----------
Step 1 '檢查電腦規格'
if (-not [Environment]::Is64BitOperatingSystem) { throw '需要 64 位元的 Windows' }
$ramGB  = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
$gpus   = (Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) -join '、'
$freeGB = [math]::Round((Get-PSDrive $env:LOCALAPPDATA.Substring(0, 1)).Free / 1GB)
Say "  記憶體 $ramGB GB ｜ 顯示卡 $gpus ｜ 可用空間 $freeGB GB"
$blockers = @()
if ($ramGB -lt 8) { $blockers += '記憶體少於 8 GB，AI 可能跑不動' }
elseif ($ramGB -lt 16) { Warn '記憶體少於 16 GB，AI 會比較慢' }
if ($gpus -notmatch 'NVIDIA') { Warn '沒有 NVIDIA 顯示卡，AI 只能用 CPU 跑，一張單可能要 1 分鐘以上' }
if ($freeGB -lt 10) { $blockers += "可用空間只有 $freeGB GB，至少要 10 GB（AI 模型約 3.3 GB）" }
foreach ($b in $blockers) { Warn $b }
if ($blockers.Count -and -not (Ask '  還是要繼續安裝嗎？')) { exit 1 }
Ok '規格檢查完成'

# ---------- 2. 複製程式和設定 ----------
Step 2 '複製 worker 程式'
New-Item -ItemType Directory -Force $InstallDir | Out-Null
Stop-Worker
Copy-Item $workerSrc (Join-Path $InstallDir 'worker.py') -Force
Copy-Item $launcherSrc (Join-Path $InstallDir 'launcher.py') -Force
foreach ($f in 'worker.py.bak', 'skip_update.txt') {                 # 手動安裝 = 以這次的版本為準，清掉自動更新留下的紀錄
    $p = Join-Path $InstallDir $f; if (Test-Path $p) { Remove-Item $p }
}
$cfgPath = Join-Path $InstallDir 'worker_config.json'
if (Test-Path $cfgPath) { $cfg = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json }
else { $cfg = [pscustomobject]@{ apps_script_url = $DefaultUrl; model = $DefaultModel } }
if ($AppsScriptUrl) { $cfg.apps_script_url = $AppsScriptUrl.Trim() }
elseif (-not $Unattended) {
    Say "  目前的 Apps Script 網址：$($cfg.apps_script_url)"
    $in = Read-Host '  要換網址就貼上新的，不用換直接按 Enter'
    if ($in.Trim()) { $cfg.apps_script_url = $in.Trim() }
}
if ($cfg.apps_script_url -notmatch '^https://script\.google\.com/macros/s/[^/?]+/exec$') {
    throw "Apps Script 網址格式不對（要像 https://script.google.com/macros/s/.../exec，後面不要加 ?key=）：$($cfg.apps_script_url)"
}
Write-Utf8 $cfgPath ($cfg | ConvertTo-Json)
Ok "worker.py 和設定檔已放到 $InstallDir"

# ---------- 3. Python ----------
Step 3 "安裝 Python $PyVersion（免安裝版，只給 worker 用，不影響電腦上其他程式）"
$py = Join-Path $InstallDir 'python\pythonw.exe'
if (Test-Path $py) { Ok '已經裝過，跳過' }
else {
    $zip = Join-Path $env:TEMP "python-$PyVersion-embed-amd64.zip"
    Say '  從 python.org 下載（約 12 MB）...'
    Invoke-WebRequest $PyUrl -OutFile $zip -UseBasicParsing
    if (-not (Test-Sha $zip $PySha256)) { Remove-Item $zip; throw 'Python 檔案的校驗碼不符，可能下載不完整或被竄改，已停止安裝' }
    Expand-Archive $zip (Join-Path $InstallDir 'python') -Force
    Remove-Item $zip
    Ok "Python $PyVersion 安裝完成（已核對 python.org 公布的校驗碼）"
}

# ---------- 4. Ollama ----------
Step 4 '安裝 Ollama（在這台電腦跑 AI 的程式）'
$ollama = Find-Ollama
if ($ollama) { Ok "已經裝過：$ollama" }
else {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Say '  用 Windows 內建的 winget 安裝（約 1 GB，需要幾分鐘）...'
        winget install --id Ollama.Ollama -e --source winget --accept-package-agreements --accept-source-agreements --silent
        $ollama = Find-Ollama
    }
    if (-not $ollama) {
        Say '  改從 Ollama 官方 GitHub 下載安裝檔（約 1 GB）...'
        $rel = Invoke-RestMethod 'https://api.github.com/repos/ollama/ollama/releases/latest'
        $asset = $rel.assets | Where-Object { $_.name -eq 'OllamaSetup.exe' } | Select-Object -First 1
        if (-not $asset) { throw '找不到 Ollama 安裝檔。請到 https://ollama.com/download 手動安裝後，再執行一次安裝程式' }
        $exe = Join-Path $env:TEMP 'OllamaSetup.exe'
        Invoke-WebRequest $asset.browser_download_url -OutFile $exe -UseBasicParsing
        if ($asset.digest -and -not (Test-Sha $exe ($asset.digest -replace '^sha256:', ''))) {
            Remove-Item $exe; throw 'Ollama 安裝檔的校驗碼不符，已停止安裝'
        }
        Start-Process $exe -ArgumentList '/VERYSILENT', '/NORESTART', '/SUPPRESSMSGBOXES' -Wait
        Remove-Item $exe
        $ollama = Find-Ollama
    }
    if (-not $ollama) { throw 'Ollama 安裝失敗。請到 https://ollama.com/download 手動安裝後，再執行一次安裝程式' }
    Ok 'Ollama 安裝完成'
}
if (-not (Test-Ollama)) {
    Say '  啟動 Ollama...'
    $app = Join-Path (Split-Path $ollama) 'ollama app.exe'
    if (Test-Path $app) { Start-Process $app } else { Start-Process $ollama -ArgumentList 'serve' -WindowStyle Hidden }
    for ($i = 0; $i -lt 30 -and -not (Test-Ollama); $i++) { Start-Sleep 2 }
    if (-not (Test-Ollama)) { throw 'Ollama 啟動不了。請重新開機後再執行一次安裝程式' }
}
Ok 'Ollama 正在執行'

# ---------- 5. AI 模型 ----------
$model = $cfg.model
Step 5 "下載 AI 模型 $model（約 3.3 GB，第一次會比較久）"
$list = (& $ollama list) | Out-String
if ($list -match [regex]::Escape($model)) { Ok '已經下載過，跳過' }
else {
    & $ollama pull $model
    if ($LASTEXITCODE) { throw '模型下載失敗，請檢查網路後再執行一次安裝程式' }
    Ok '模型下載完成'
}

# ---------- 6. WORKER_KEY ----------
Step 6 '設定 WORKER_KEY（worker 連 Apps Script 用的密碼）'
$keyPath = Join-Path $InstallDir 'worker_key.txt'
if ($KeyFile) { Copy-Item $KeyFile $keyPath -Force; Ok '已從指定的檔案複製' }
elseif ((Test-Path $keyPath) -and -not (Ask '  已經設定過 WORKER_KEY，要換一把嗎？')) { Ok '沿用原本的 WORKER_KEY' }
else {
    while ($true) {
        $s = Read-Host '  請貼上 WORKER_KEY（Apps Script →「專案設定」→「指令碼屬性」裡的值；畫面不會顯示），按 Enter' -AsSecureString
        $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)).Trim()
        if ($key) { break }
        Warn '沒有收到內容，請再貼一次'
    }
    Write-Utf8 $keyPath $key
}
$check = Test-WorkerKey $cfg.apps_script_url ((Get-Content $keyPath -Raw).Trim())
if ($check -eq 'OK') { Ok 'Apps Script 認得這把金鑰' }
elseif ($check -eq 'NG') { Warn 'Apps Script 不認得這把金鑰。安裝會繼續，但 worker 拿不到工作；請確認金鑰後再執行一次安裝程式' }
else { Warn '現在連不到 Apps Script（Google 偶爾會這樣），先繼續；worker 之後會自己重試' }

# ---------- 7. 開機自動執行 ----------
Step 7 '設定開機自動執行，並啟動 worker'
$startup = [Environment]::GetFolderPath('Startup')     # 舊版用的開機捷徑，換成排程工作後拿掉，避免跑兩份
$shell = New-Object -ComObject WScript.Shell
Get-ChildItem $startup -Filter '*.lnk' | Where-Object { $shell.CreateShortcut($_.FullName).Arguments -match 'worker\.py' } |
    ForEach-Object { Remove-Item $_.FullName; Say "  已移除舊的開機捷徑：$($_.Name)" }

$user = "$env:USERDOMAIN\$env:USERNAME"
$action    = New-ScheduledTaskAction -Execute $py -Argument "`"$InstallDir\launcher.py`"" -WorkingDirectory $InstallDir
$trigger   = New-ScheduledTaskTrigger -AtLogOn -User $user
$settings  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
                -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
    -Description '派車機器人 worker：登入 Windows 後自動執行（launcher.py 負責當掉重開、自動更新後重開）' -Force | Out-Null
Ok "已設定排程工作「$TaskName」：登入 Windows 後自動執行；worker 當掉 1 分鐘後重開，有新版會自動更新"

$log = Join-Path $InstallDir 'worker.log'
$before = if (Test-Path $log) { (Get-Item $log).Length } else { 0 }
Start-ScheduledTask -TaskName $TaskName
Say '  等 worker 啟動...'
$started = $false
for ($i = 0; $i -lt 45 -and -not $started; $i++) {
    Start-Sleep 2
    if ((Test-Path $log) -and (Get-Item $log).Length -gt $before) {
        $fs = [IO.File]::Open($log, 'Open', 'Read', 'ReadWrite')
        try { $fs.Seek($before, 'Begin') | Out-Null; $new = (New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)).ReadToEnd() } finally { $fs.Close() }
        if ($new -match '開始拿工作') { $started = $true }
    }
}
if ($started) { Ok 'worker 已啟動，正在等工作' } else { Warn "90 秒內沒看到 worker 啟動的紀錄，請打開 $log 看看" }

Write-Host ''
Say '==================== 安裝完成 ====================' Green
Say "安裝位置：$InstallDir"
Say "執行紀錄：$log"
Say '提醒：'
Say '  ・這台電腦要保持開機、登入 Windows，而且不要進入睡眠，worker 才會一直運作。'
Say '  ・worker 每小時會自動檢查更新；拿到新的安裝包時，再雙擊一次「安裝.bat」也可以。'
Say '  ・要移除：雙擊「解除安裝.bat」。'
