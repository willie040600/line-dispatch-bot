# 檢查 worker 狀態：排程工作、正在跑的 worker、舊的開機捷徑、最後幾行紀錄
# 用法：powershell -ExecutionPolicy Bypass -File .\tools\check_worker.ps1

$dir = Join-Path $env:LOCALAPPDATA 'DispatchWorker'
Write-Host '== 排程工作 ==' -ForegroundColor Cyan
$t = Get-ScheduledTask -TaskName DispatchWorker -ErrorAction SilentlyContinue
if ($t) {
    $i = Get-ScheduledTaskInfo -TaskName DispatchWorker
    Write-Host ("狀態：{0}　上次啟動：{1}　結果：0x{2:X}" -f $t.State, $i.LastRunTime, $i.LastTaskResult)
} else { Write-Host '沒有排程工作 DispatchWorker' -ForegroundColor Red }

Write-Host '== 正在跑的 worker ==' -ForegroundColor Cyan
$p = Get-CimInstance Win32_Process -Filter "Name='pythonw.exe' OR Name='python.exe'" | Where-Object { $_.CommandLine -match 'worker\.py' }
if ($p) { $p | ForEach-Object { Write-Host "PID $($_.ProcessId)：$($_.CommandLine)" } } else { Write-Host '沒有 worker 在跑' -ForegroundColor Red }
if (@($p).Count -gt 1) { Write-Host '有不只一個 worker 在跑！' -ForegroundColor Yellow }

Write-Host '== 開機資料夾 ==' -ForegroundColor Cyan
$lnk = Get-ChildItem ([Environment]::GetFolderPath('Startup')) -Filter '*.lnk' -ErrorAction SilentlyContinue
if ($lnk) { $lnk | ForEach-Object { Write-Host $_.Name } } else { Write-Host '（沒有捷徑）' }

Write-Host '== 最後 5 行紀錄 ==' -ForegroundColor Cyan
$log = Join-Path $dir 'worker.log'
if (Test-Path $log) { Get-Content $log -Encoding UTF8 -Tail 5 } else { Write-Host '還沒有紀錄檔' }
