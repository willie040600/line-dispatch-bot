# 換金鑰：WEBHOOK_KEY、WORKER_KEY、LINE Channel secret（每一項都可以選擇要不要換）
# 新金鑰只會放進剪貼簿、Apps Script 指令碼屬性（你自己貼）、Cloudflare 祕密和 worker_key.txt，不會顯示在畫面上。
# 用法（在專案資料夾）：powershell -ExecutionPolicy Bypass -File .\tools\rotate_keys.ps1

$ErrorActionPreference = 'Stop'
$root  = Split-Path $PSScriptRoot -Parent
$relay = Join-Path $root 'relay'
$gas   = 'https://script.google.com/macros/s/AKfycbxvr8swlgLjkxmUJIVd6dDCzcRp0U8hMeRK-bqRPQNBXoZydhuLtHyPHI2PHOSdWZJvvQ/exec'

function New-Key {
    $bytes = New-Object byte[] 24
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

function Set-RelaySecret($name, $value) {
    Push-Location $relay
    try {
        $value | npx.cmd wrangler secret put $name | Out-Null
        if ($LASTEXITCODE) { throw "中繼站設定 $name 失敗" }
    } finally { Pop-Location }
    Write-Host "  中繼站的 $name 已更新" -ForegroundColor Green
}

function Wait-Done($msg) {
    Write-Host ''
    Write-Host $msg -ForegroundColor Yellow
    [void](Read-Host '做好了按 Enter')
}

function Ask($msg) { (Read-Host "$msg (y/n)") -eq 'y' }

# ---------- 1. WEBHOOK_KEY ----------
if (Ask '1. 要換 WEBHOOK_KEY（中繼站 → Apps Script 用的）嗎？') {
    $webhook = New-Key
    Set-Clipboard $webhook
    Wait-Done "新的 WEBHOOK_KEY 已複製到剪貼簿。`n到 Apps Script → 左邊齒輪「專案設定」→ 指令碼屬性 → 編輯，`n把 WEBHOOK_KEY 的值整個換成剪貼簿內容（Ctrl+V），按「儲存指令碼屬性」。"
    Set-RelaySecret 'GAS_URL' "$gas`?key=$webhook"
    try {
        $r = Invoke-WebRequest "$gas`?key=$webhook" -Method Post -Body '{"events":[]}' -ContentType 'application/json' -UseBasicParsing -TimeoutSec 60
        if ($r.Content.Trim() -eq 'OK') { Write-Host '  測試：Apps Script 認得新的 WEBHOOK_KEY' -ForegroundColor Green }
        else { Write-Host "  測試：Apps Script 回 $($r.Content.Trim())，可能還沒儲存成功，請檢查指令碼屬性" -ForegroundColor Red }
    } catch { Write-Host '  測試：連不到 Apps Script（Google 偶爾會這樣），等一下用 LINE 實測即可' -ForegroundColor Red }
}

# ---------- 2. WORKER_KEY ----------
if (Ask '2. 要換 WORKER_KEY（筆電 worker → Apps Script 用的）嗎？') {
    $worker = New-Key
    Set-Clipboard $worker
    Wait-Done "新的 WORKER_KEY 已複製到剪貼簿。`n在同一個指令碼屬性頁面，把 WORKER_KEY 的值換成剪貼簿內容，按「儲存指令碼屬性」。"
    [IO.File]::WriteAllText((Join-Path $root 'worker_key.txt'), $worker)
    Write-Host '  worker_key.txt 已更新（worker 每次連線都會重讀，不用重開）' -ForegroundColor Green
}

# ---------- 3. LINE Channel secret ----------
if (Ask '3. 要重新產生 LINE Channel secret 嗎？') {
    Wait-Done "到 LINE Developers → 機器人的 channel → Basic settings → Channel secret，`n按「Issue」產生新的，再按旁邊的複製圖示。`n（按 Issue 之後到這一步完成前，LINE 訊息會被中繼站擋掉，請盡快回來按 Enter）"
    $secret = (Get-Clipboard | Out-String).Trim()
    if ($secret -notmatch '^[0-9a-fA-F]{32}$') {
        throw '剪貼簿裡的不像 Channel secret（應該是 32 個英數字）。請重新複製，再跑一次這個程式，第 1、2 項回答 n。'
    }
    Set-RelaySecret 'CHANNEL_SECRET' $secret
}

Set-Clipboard ' '
Write-Host ''
Write-Host '完成，剪貼簿已清空。可以回去跟 Claude 說「換好了」。' -ForegroundColor Green
