param(
    [ValidateSet("H2", "MySQL")][string]$Mode = "H2",
    [string]$DataDir = "",
    [string]$BackupRoot = ""
)
$ErrorActionPreference = "Stop"
if (-not $DataDir) { $DataDir = Join-Path (Get-Location).Path "runtime-data\local-demo" }
if (-not $BackupRoot) { $BackupRoot = Join-Path (Get-Location).Path "backups" }
New-Item -ItemType Directory -Force -Path $BackupRoot | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"

if ($Mode -eq "MySQL") {
    if (-not $env:DB_PASSWORD) { throw "DB_PASSWORD environment variable is required for MySQL backup" }
    $dbHost = if ($env:DB_HOST) { $env:DB_HOST } else { "127.0.0.1" }
    $dbPort = if ($env:DB_PORT) { $env:DB_PORT } else { "3306" }
    $dbUser = if ($env:DB_USER) { $env:DB_USER } else { "snowrush" }
    $dbName = if ($env:DB_NAME) { $env:DB_NAME } else { "snowrush" }
    $outSql = Join-Path $BackupRoot "mysql-$dbName-$stamp.sql"
    $env:MYSQL_PWD = $env:DB_PASSWORD
    $errSql = "$outSql.err.log"
    $mp = Start-Process -FilePath "mysqldump" -ArgumentList @("--host=$dbHost", "--port=$dbPort", "--user=$dbUser", "--single-transaction", "--routines", "--triggers", "--default-character-set=utf8mb4", $dbName) -NoNewWindow -Wait -PassThru -RedirectStandardOutput $outSql -RedirectStandardError $errSql
    Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
    if ($mp.ExitCode -ne 0) { throw "mysqldump failed with exit $($mp.ExitCode); see $errSql" }
    $hash = (Get-FileHash $outSql -Algorithm SHA256).Hash
    "$hash  $([IO.Path]::GetFileName($outSql))" | Set-Content "$outSql.sha256" -Encoding ascii
    Write-Output "BACKUP_OK mode=MySQL file=$outSql sha256=$hash"
    exit 0
}

$cfgFile = Join-Path $DataDir "demo-config.json"
$pidFile = Join-Path $DataDir "demo.pid"
$wasRunning = $false
if (Test-Path $pidFile) { $wasRunning = [bool](Get-Process -Id ([int](Get-Content $pidFile -Raw)) -ErrorAction SilentlyContinue) }
$scriptDir = $PSScriptRoot
if ($wasRunning) { & (Join-Path $scriptDir "stop-local-demo.ps1") -DataDir $DataDir | Out-Null }
$h2Dir = Join-Path $DataDir "h2"
if (-not (Test-Path $h2Dir)) { throw "H2 data directory not found: $h2Dir" }
$zipPath = Join-Path $BackupRoot "h2-backup-$stamp.zip"
Compress-Archive -Path $h2Dir -DestinationPath $zipPath -CompressionLevel Optimal -Force
$hash = (Get-FileHash $zipPath -Algorithm SHA256).Hash
"$hash  $([IO.Path]::GetFileName($zipPath))" | Set-Content "$zipPath.sha256" -Encoding ascii
if ($wasRunning -and (Test-Path $cfgFile)) {
    $cfg = Get-Content $cfgFile -Raw | ConvertFrom-Json
    & (Join-Path $scriptDir "start-local-demo.ps1") -HttpPort $cfg.httpPort -GatewayPort $cfg.gatewayPort -JarPath $cfg.jarPath -DataDir $cfg.dataDir | Out-Null
}
Write-Output "BACKUP_OK mode=H2 file=$zipPath sha256=$hash restarted=$wasRunning"
