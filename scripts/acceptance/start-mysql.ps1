param(
    [string]$JarPath = "",
    [string]$KeystorePath = "",
    [int]$HttpsPort = 8443
)
$ErrorActionPreference = "Stop"
if (-not $env:DB_PASSWORD -or $env:DB_PASSWORD.Length -lt 12) { throw "Set a strong DB_PASSWORD (>=12 chars) environment variable first" }
if (-not $env:JWT_SECRET -or $env:JWT_SECRET.Length -lt 32) { throw "Set JWT_SECRET (>=32 chars) environment variable first" }
if (-not $KeystorePath -or -not (Test-Path $KeystorePath)) { throw "HTTPS is required for phone sensors. Pass -KeystorePath to a PKCS12 file." }
if (-not $env:SSL_KEYSTORE_PASSWORD) { throw "Set SSL_KEYSTORE_PASSWORD environment variable" }
if (-not $JarPath) {
    $localJar = Join-Path $PSScriptRoot "snowrush-backend-0.1.0.jar"
    if (Test-Path $localJar) { $JarPath = $localJar } else { $JarPath = Join-Path $PSScriptRoot "..\..\backend\target\snowrush-backend-0.1.0.jar" }
}
if (-not $env:DB_URL) { $env:DB_URL = "jdbc:mysql://127.0.0.1:3306/snowrush?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC&characterEncoding=utf8" }
if (-not $env:DB_USER) { $env:DB_USER = "snowrush" }
$env:SSL_ENABLED = "true"
$env:SERVER_PORT = "$HttpsPort"
$java = if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME "bin\java.exe"))) { Join-Path $env:JAVA_HOME "bin\java.exe" } else { "java" }
$args = @("-Dfile.encoding=UTF-8", "-jar", $JarPath, "--server.port=$HttpsPort", "--server.ssl.enabled=true", "--server.ssl.key-store=$KeystorePath", "--server.ssl.key-store-type=PKCS12")
Write-Output "Starting MySQL-backed HTTPS server on port $HttpsPort (JWT and DB passwords supplied by environment)"
& $java $args
