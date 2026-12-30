param(
    [Parameter(Mandatory = $true)][string]$BackupZip,
    [string]$DataDir = ""
)
$ErrorActionPreference = "Stop"
if (-not $DataDir) { $DataDir = Join-Path (Get-Location).Path "runtime-data\local-demo" }
if (-not (Test-Path $BackupZip)) { throw "Backup zip not found: $BackupZip" }
$shaFile = "$BackupZip.sha256"
if (Test-Path $shaFile) {
    $expected = (Get-Content $shaFile -Raw).Trim().Split()[0]
    $actual = (Get-FileHash $BackupZip -Algorithm SHA256).Hash
    if ($expected -ne $actual) { throw "SHA256 mismatch for backup zip" }
}
$cfgFile = Join-Path $DataDir "demo-config.json"
if (-not (Test-Path $cfgFile)) { throw "demo-config.json missing in DataDir" }
$cfg = Get-Content $cfgFile -Raw | ConvertFrom-Json
$scriptDir = $PSScriptRoot
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"

# Keep a rollback copy of current data before restore; never delete user data implicitly.
# backup-db.ps1 restarts a previously running demo when it finishes, so stop that
# restarted instance again before replacing the H2 files it would still lock.
& (Join-Path $scriptDir "backup-db.ps1") -Mode H2 -DataDir $DataDir -BackupRoot (Join-Path $DataDir "pre-restore-backups") | Out-Null
& (Join-Path $scriptDir "stop-local-demo.ps1") -DataDir $DataDir | Out-Null
$stage = Join-Path $DataDir "restore-stage-$stamp"
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Expand-Archive -Path $BackupZip -DestinationPath $stage -Force
$restoredH2 = Join-Path $stage "h2"
if (-not (Test-Path (Join-Path $restoredH2 "snowrush.mv.db"))) { throw "Archive does not contain h2/snowrush.mv.db" }

$targetH2 = Join-Path $DataDir "h2"
$savedOld = Join-Path $DataDir "h2.before-restore-$stamp"
if (Test-Path $targetH2) { Move-Item $targetH2 $savedOld }
Move-Item $restoredH2 $targetH2

& (Join-Path $scriptDir "start-local-demo.ps1") -HttpPort $cfg.httpPort -GatewayPort $cfg.gatewayPort -JarPath $cfg.jarPath -DataDir $cfg.dataDir | Out-Null
Write-Output "RESTORE_OK source=$BackupZip previousDataKeptAt=$savedOld"
