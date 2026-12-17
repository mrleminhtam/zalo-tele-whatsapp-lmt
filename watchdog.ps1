$ErrorActionPreference = 'SilentlyContinue'
$projectDir = $PSScriptRoot.TrimEnd('\', '/')
$folderName = Split-Path $projectDir -Leaf
$envFile = Join-Path $projectDir '.env'

$port = 3801
if (Test-Path $envFile) {
  $m = Select-String -Path $envFile -Pattern '^\s*WEB_UI_PORT\s*=\s*(\d+)' | Select-Object -First 1
  if ($m) { $port = [int]$m.Matches[0].Groups[1].Value }
}

$mutexName = "Global\ZaloTgWatchdog_$port"
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, $mutexName, [ref]$createdNew)
if (-not $createdNew) { exit 0 }

try {
  # 1. Kiem tra xem Web Manager co dang song tren cong $port khong
  try {
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 3 -ErrorAction Stop
    if ($resp -and $resp.ok) { exit 0 }
  } catch {}

  # Match exact project folder path
  $escapedDirWithSep = [regex]::Escape($projectDir) + '[\\/]'
  $legacyBatPattern = if ($folderName -match '-(\d+)$') { "Zalo_to_Telegram_$($Matches[1])\.bat" } else { "Zalo_to_Telegram\.bat" }

  $allProcs = Get-CimInstance Win32_Process
  $procById = @{}
  foreach ($pr in $allProcs) { $procById[$pr.ProcessId] = $pr }

  # Neu van con cua so cmd cu chay truc tiep dist/index.js (chua dong) thi doi nguoi dung dong truoc
  foreach ($p in $allProcs) {
    if ($p.Name -eq 'node.exe' -and $p.CommandLine -match 'dist/index\.js' -and $p.CommandLine -notmatch 'web/main\.js') {
      $cur = $p
      for ($depth = 0; $depth -lt 5 -and $cur; $depth++) {
        if ($cur.CommandLine -match $escapedDirWithSep -or $cur.CommandLine -match $legacyBatPattern) {
          exit 0
        }
        $cur = $procById[$cur.ParentProcessId]
      }
    }
  }

  # 2. Don tien trinh web/main.js bi treo (neu co) cua DUNG thu muc nay
  foreach ($p in $allProcs) {
    if ($p.Name -eq 'node.exe' -and $p.CommandLine -match 'dist[\\/]web[\\/]main\.js' -and $p.CommandLine -match $escapedDirWithSep) {
      Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    }
  }

  # 3. Khoi chay ngam Web Manager + Cloudflare Quick Tunnel + Bot
  $nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $nodeExe) { $nodeExe = 'C:\Program Files\nodejs\node.exe' }
  $mainJs = Join-Path $projectDir 'dist\web\main.js'
  if (Test-Path $mainJs) {
    Start-Process -FilePath $nodeExe -ArgumentList "--disable-warning=DEP0205 `"$mainJs`"" -WorkingDirectory $projectDir -WindowStyle Hidden
  }
} finally {
  try { $mutex.ReleaseMutex() } catch {}
  $mutex.Dispose()
}
