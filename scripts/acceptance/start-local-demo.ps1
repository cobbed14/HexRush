param(
    [int]$HttpPort = 18080,
    [int]$GatewayPort = 19443,
    [string]$JarPath = "",
    [string]$DataDir = ""
)
$ErrorActionPreference = "Stop"

function Test-LocalPortFree([int]$Port) {
    try {
        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
        $listener.Start()
        $listener.Stop()
        return $true
    } catch { return $false }
}

if (-not $JarPath) {
    $candidate1 = Join-Path $PSScriptRoot "snowrush-backend-0.1.0.jar"
    $candidate2 = Join-Path $PSScriptRoot "..\..\backend\target\snowrush-backend-0.1.0.jar"
    $candidate3 = Join-Path $PSScriptRoot "..\..\snowrush-backend-0.1.0.jar"
    if (Test-Path $candidate1) { $JarPath = (Resolve-Path $candidate1).Path }
    elseif (Test-Path $candidate2) { $JarPath = (Resolve-Path $candidate2).Path }
    elseif (Test-Path $candidate3) { $JarPath = (Resolve-Path $candidate3).Path }
}
if (-not $JarPath -or -not (Test-Path $JarPath)) { throw "Backend jar not found. Pass -JarPath." }
$JarPath = (Resolve-Path $JarPath).Path
if (-not $DataDir) { $DataDir = Join-Path (Get-Location).Path "runtime-data\local-demo" }
New-Item -ItemType Directory -Force -Path $DataDir, (Join-Path $DataDir "logs"), (Join-Path $DataDir "h2") | Out-Null
$DataDir = (Resolve-Path $DataDir).Path

$pidFile = Join-Path $DataDir "demo.pid"
if (Test-Path $pidFile) {
    $oldPid = [int](Get-Content $pidFile -Raw)
    if (Get-Process -Id $oldPid -ErrorAction SilentlyContinue) { throw "Demo already running with PID $oldPid" }
    Remove-Item $pidFile -Force
}
if (-not (Test-LocalPortFree $HttpPort)) { throw "HTTP port $HttpPort is busy" }
if (-not (Test-LocalPortFree $GatewayPort)) { throw "Gateway port $GatewayPort is busy" }

$java = if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME "bin\java.exe"))) { Join-Path $env:JAVA_HOME "bin\java.exe" } else { "java" }
$secretFile = Join-Path $DataDir "jwt.secret"
if (-not (Test-Path $secretFile)) {
    $bytes = New-Object byte[] 48
    $rng = [System.Security.Cryptography.RNGCryptoServiceProvider]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    [Convert]::ToBase64String($bytes) | Set-Content -Path $secretFile -Encoding ascii -NoNewline
}
$dbBase = ((Join-Path $DataDir "h2\snowrush") -replace '\\','/')
$env:SERVER_PORT = "$HttpPort"
$env:SSL_ENABLED = "false"
$env:GATEWAY_PORT = "$GatewayPort"
$env:GATEWAY_SSL_ENABLED = "false"
$env:LAN_SETUP_PORT = "0"
$env:LAN_HTTP_PORT = "0"
$env:LAN_WS_PORT = "0"
# WRITE_DELAY=0 flushes committed H2 transactions synchronously so a local backup stop
# cannot lose the last sub-second commit window.
$env:DB_URL = "jdbc:h2:file:$dbBase;MODE=MySQL;DB_CLOSE_DELAY=-1;WRITE_DELAY=0"
$env:DB_USER = "sa"
$env:DB_PASSWORD = ""
$env:DB_DRIVER = "org.h2.Driver"
$env:JWT_SECRET = (Get-Content $secretFile -Raw).Trim()

$args = @("-Xms128m", "-Xmx512m", "-Dfile.encoding=UTF-8", "-jar", $JarPath,
    "--spring.profiles.active=h2", "--server.port=$HttpPort", "--server.ssl.enabled=false",
    "--snowrush.gateway.port=$GatewayPort", "--snowrush.gateway.ssl-enabled=false",
    "--snowrush.onboarding.port=0", "--spring.main.banner-mode=off")
$outLog = Join-Path $DataDir "logs\backend.out.log"
$errLog = Join-Path $DataDir "logs\backend.err.log"
$p = Start-Process -FilePath $java -ArgumentList $args -WorkingDirectory $DataDir -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru
$p.Id | Set-Content -Path $pidFile -Encoding ascii
@{ httpPort = $HttpPort; gatewayPort = $GatewayPort; dataDir = $DataDir; jarPath = $JarPath } | ConvertTo-Json | Set-Content (Join-Path $DataDir "demo-config.json") -Encoding utf8

$ready = $false
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 500
    if ($p.HasExited) { break }
    try {
        $r = Invoke-WebRequest -Uri "http://127.0.0.1:$HttpPort/api/game/info" -UseBasicParsing -TimeoutSec 2
        if ($r.StatusCode -eq 200) { $ready = $true; break }
    } catch {}
}
if (-not $ready) { throw "Backend failed readiness check. See $outLog and $errLog" }
Write-Output "READY pid=$($p.Id) http=http://127.0.0.1:$HttpPort admin=http://127.0.0.1:$HttpPort/admin/login ops=http://127.0.0.1:$HttpPort/ops cashier=http://127.0.0.1:$HttpPort/pay/cashier.html account=http://127.0.0.1:$HttpPort/account.html log=$outLog"
