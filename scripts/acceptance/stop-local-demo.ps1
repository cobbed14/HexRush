param([string]$DataDir = "")
$ErrorActionPreference = "Stop"
if (-not $DataDir) { $DataDir = Join-Path (Get-Location).Path "runtime-data\local-demo" }
$pidFile = Join-Path $DataDir "demo.pid"
if (-not (Test-Path $pidFile)) { Write-Output "NOT_RUNNING"; exit 0 }
$pidValue = [int](Get-Content $pidFile -Raw)
$proc = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
if ($proc -and $proc.ProcessName -like "*java*") {
    Stop-Process -Id $pidValue -Force
    $proc.WaitForExit(15000)
    Write-Output "STOPPED pid=$pidValue"
} else {
    Write-Output "STALE_PID pid=$pidValue"
}
Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
