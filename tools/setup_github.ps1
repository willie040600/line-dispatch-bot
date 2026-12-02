# 第一次把專案放上 GitHub 私人庫：裝 GitHub CLI（免安裝）→ 登入 → 建私人庫 → 上傳
# 之後就用一般的 git pull／git push。
# 用法（在專案資料夾）：powershell -ExecutionPolicy Bypass -File .\tools\setup_github.ps1
param([string]$RepoName = 'line-dispatch-bot')

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = Split-Path $PSScriptRoot -Parent

$GhVersion = '2.104.0'
$GhUrl     = "https://github.com/cli/cli/releases/download/v$GhVersion/gh_${GhVersion}_windows_amd64.zip"
$GhSha256  = '08c06d10482f12c478018cd259f64acbd5f625712cadf331aad19ba973c879e5'   # GitHub 公布的校驗碼
$GhDir     = Join-Path $env:LOCALAPPDATA 'Programs\gh'

function Add-UserPath($dir) {
    $p = [Environment]::GetEnvironmentVariable('Path', 'User')
    if ($p -notlike "*$dir*") { [Environment]::SetEnvironmentVariable('Path', ($p.TrimEnd(';') + ';' + $dir), 'User') }
    if ($env:Path -notlike "*$dir*") { $env:Path += ";$dir" }
}

# 1. git（沒有的話用 MinGit 的路徑）
$minGit = Join-Path $env:LOCALAPPDATA 'Programs\MinGit\cmd'
if (-not (Get-Command git -ErrorAction SilentlyContinue) -and (Test-Path $minGit)) { Add-UserPath $minGit }
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw '找不到 git，請先安裝 Git（見 README「安裝開發環境」）' }

# 2. GitHub CLI
$gh = Join-Path $GhDir 'bin\gh.exe'
if (-not (Test-Path $gh)) {
    Write-Host "下載 GitHub CLI $GhVersion（約 15 MB）..." -ForegroundColor Cyan
    $zip = Join-Path $env:TEMP "gh_$GhVersion.zip"
    Invoke-WebRequest $GhUrl -OutFile $zip -UseBasicParsing
    if ((Get-FileHash $zip -Algorithm SHA256).Hash.ToLower() -ne $GhSha256) { Remove-Item $zip; throw 'GitHub CLI 校驗碼不符，已停止' }
    Expand-Archive $zip $GhDir -Force
    Remove-Item $zip
}
Add-UserPath (Join-Path $GhDir 'bin')
Write-Host "[OK] GitHub CLI：$(& $gh --version | Select-Object -First 1)" -ForegroundColor Green

# 3. 登入（在瀏覽器輸入畫面上的一次性代碼、按授權）
function Invoke-Quiet([scriptblock]$cmd) {   # 跑外部指令、丟掉輸出（5.1 的 2>$null 遇到 Stop 會變成錯誤中斷）
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { & $cmd *> $null } finally { $ErrorActionPreference = $old }
    return $LASTEXITCODE
}
if (Invoke-Quiet { & $gh auth status }) {
    Write-Host ''
    Write-Host '接下來會顯示一組一次性代碼，按 Enter 開瀏覽器，登入 GitHub 後貼上代碼、按 Authorize。' -ForegroundColor Yellow
    & $gh auth login --hostname github.com --git-protocol https --web
    if ($LASTEXITCODE) { throw 'GitHub 登入沒有完成' }
}
& $gh auth setup-git                      # 讓 git push 用 gh 的登入，不用另外輸入密碼
Write-Host "[OK] 已登入 GitHub：$(& $gh api user -q .login)" -ForegroundColor Green

# 4. 建私人庫並上傳
Push-Location $root
try {
    if ((git remote) -contains 'origin') {
        Write-Host '已經有 origin，直接上傳' -ForegroundColor Cyan
        git push -u origin main
    } else {
        & $gh repo create $RepoName --private --source . --remote origin --push --description 'LINE 派車機器人：Apps Script＋Cloudflare 中繼站＋本機 AI worker'
    }
    if ($LASTEXITCODE) {
        throw '上傳失敗。如果訊息有 GH007（email 隱私），到 GitHub → Settings → Emails 取消勾選「Block command line pushes that expose my email」，或告訴 Claude'
    }
    $url = & $gh repo view --json url -q .url
} finally { Pop-Location }

Write-Host ''
Write-Host "完成：$url（私人庫）" -ForegroundColor Green
Write-Host '邀請組員：在網頁打開這個庫 → Settings → Collaborators → Add people。'
