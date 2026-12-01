# 派車 worker 解除安裝：停止 worker、移除開機自動執行、刪除安裝資料夾
# Ollama 和 AI 模型不會自動刪（可能有別的用途），最後會告訴你怎麼手動移除。
param([switch]$Unattended)

$ErrorActionPreference = 'Stop'
$TaskName   = 'DispatchWorker'
$InstallDir = Join-Path $env:LOCALAPPDATA 'DispatchWorker'

function Say($msg, $color = 'White') { Write-Host $msg -ForegroundColor $color }

Say '==================== 派車 worker 解除安裝 ====================' Cyan
if (-not $Unattended -and (Read-Host '確定要移除派車 worker 嗎？(y/n)') -ne 'y') { Say '已取消'; exit 0 }

if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $TaskName
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Say '  [OK] 已移除開機自動執行' Green
}
Get-CimInstance Win32_Process -Filter "Name='pythonw.exe' OR Name='python.exe'" |
    Where-Object { $_.CommandLine -match 'DispatchWorker\\(worker|launcher)\.py' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Say '  [OK] worker 已停止' Green

if (Test-Path $InstallDir) {
    Remove-Item $InstallDir -Recurse -Force
    Say "  [OK] 已刪除 $InstallDir（含程式、設定、金鑰和執行紀錄）" Green
}

Write-Host ''
Say '解除安裝完成。' Green
Say 'Ollama 和 AI 模型沒有刪除。不需要的話：'
Say '  ・到 Windows「設定 → 應用程式」找 Ollama 解除安裝'
Say "  ・刪除 $env:USERPROFILE\.ollama 資料夾（AI 模型，約 3.3 GB）"
