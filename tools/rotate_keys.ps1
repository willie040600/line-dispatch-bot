# 換金鑰：WEBHOOK_KEY、WORKER_KEY、LINE Channel secret（每一項都可以選擇要不要換）
# 新金鑰只會放進剪貼簿、Apps Script 指令碼屬性（你自己貼）、Cloudflare 祕密和 worker_key.txt，不會顯示在畫面上。
# 每一項都會先確認 Apps Script 認得新金鑰，才更新中繼站／worker；沒成功可以重貼，不會中斷。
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

# 用指定的 key 呼叫 Apps Script，回傳回應文字（連不到回傳 $null）
function Invoke-Gas($key, $body) {
    for ($i = 1; $i -le 3; $i++) {
        try {
            $r = Invoke-WebRequest "$gas`?key=$key" -Method Post -Body $body -ContentType 'application/json; charset=utf-8' -UseBasicParsing -TimeoutSec 60
            return $r.Content.Trim()
        } catch { Start-Sleep 3 }
    }
    return $null
}

# 讓使用者把 key 貼進指令碼屬性，直到 Apps Script 認得為止
function Install-ScriptKey($name, $key, [scriptblock]$accepted, $body) {
    while ($true) {
        Set-Clipboard $key
        Wait-Done "新的 $name 已複製到剪貼簿。`n到 Apps Script → 左邊齒輪「專案設定」→ 指令碼屬性 →「編輯指令碼屬性」，`n把 $name 的值整個刪掉、貼上剪貼簿內容（Ctrl+V），按「儲存指令碼屬性」，看到儲存成功再回來。"
        Write-Host '  檢查 Apps Script 認不認得新的金鑰…'
        $reply = Invoke-Gas $key $body
        if ($null -eq $reply) {
            Write-Host '  連不到 Apps Script（Google 偶爾會這樣）。' -ForegroundColor Red
        } elseif (& $accepted $reply) {
            Write-Host "  Apps Script 已經認得新的 $name" -ForegroundColor Green
            return $true
        } else {
            Write-Host "  Apps Script 還不認得新的 $name（回應：$($reply.Substring(0, [Math]::Min(20, $reply.Length)))）。可能沒貼到或沒按儲存。" -ForegroundColor Red
        }
        if (-not (Ask '  再試一次？（會重新把同一把金鑰放進剪貼簿）')) { return $false }
    }
}

# ---------- 1. WEBHOOK_KEY ----------
if (Ask '1. 要換 WEBHOOK_KEY（中繼站 → Apps Script 用的）嗎？') {
    $webhook = New-Key
    if (Install-ScriptKey 'WEBHOOK_KEY' $webhook { param($r) $r -eq 'OK' } '{"events":[]}') {
        Set-RelaySecret 'GAS_URL' "$gas`?key=$webhook"
    } else {
        Write-Host '  WEBHOOK_KEY 沒換成功，中繼站沒動。' -ForegroundColor Red
    }
}

# ---------- 2. WORKER_KEY ----------
if (Ask '2. 要換 WORKER_KEY（筆電 worker → Apps Script 用的）嗎？') {
    $worker = New-Key
    # 用不存在的 action 測試：金鑰對 → 回「不認得的 action」；金鑰錯 → 回 NG。不會拿走任何工作
    if (Install-ScriptKey 'WORKER_KEY' $worker { param($r) $r -match 'action' } '{"action":"ping"}') {
        [IO.File]::WriteAllText((Join-Path $root 'worker_key.txt'), $worker)
        Write-Host '  worker_key.txt 已更新（worker 每次連線都會重讀，不用重開）' -ForegroundColor Green
    } else {
        Write-Host '  WORKER_KEY 沒換成功，worker_key.txt 沒動。' -ForegroundColor Red
    }
}

# ---------- 3. LINE Channel secret ----------
if (Ask '3. 要更新中繼站的 LINE Channel secret 嗎？') {
    Wait-Done "到 LINE Developers → 機器人的 channel → Basic settings → Channel secret，`n還沒按過「Issue」就按一次產生新的；然後按旁邊的複製圖示。`n（按 Issue 之後到這一步完成前，LINE 訊息會被中繼站擋掉，請盡快回來按 Enter）"
    $secret = (Get-Clipboard | Out-String).Trim()
    while ($secret -notmatch '^[0-9a-fA-F]{32}$') {
        Write-Host '  剪貼簿裡的不是 Channel secret。' -ForegroundColor Red
        $s = Read-Host '  請直接在這裡貼上 Channel secret（畫面不會顯示），按 Enter' -AsSecureString
        $secret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)).Trim()
        if ($secret -notmatch '^[0-9a-fA-F]{32}$' -and -not (Ask '  格式不對（應該是 32 個英數字），再試一次？')) { $secret = $null; break }
    }
    if ($secret) { Set-RelaySecret 'CHANNEL_SECRET' $secret }
    else { Write-Host '  Channel secret 沒更新。' -ForegroundColor Red }
}

Set-Clipboard ' '
Write-Host ''
Write-Host '結束，剪貼簿已清空。回去跟 Claude 說結果（綠字還是紅字）。' -ForegroundColor Green
