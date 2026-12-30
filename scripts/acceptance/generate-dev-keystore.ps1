param(
    [string]$OutDir = (Join-Path (Get-Location).Path "runtime-data\certs"),
    [string]$LanIp = "127.0.0.1",
    [Parameter(Mandatory = $true)][string]$StorePassword
)
$ErrorActionPreference = "Stop"
if ($StorePassword.Length -lt 8) { throw "StorePassword must be at least 8 characters" }
$keytool = if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME "bin\keytool.exe"))) { Join-Path $env:JAVA_HOME "bin\keytool.exe" } else { "keytool" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$p12 = Join-Path $OutDir "local-https.p12"
if (Test-Path $p12) { throw "Keystore already exists: $p12 (refusing overwrite)" }
$ext = "san=dns:localhost,ip:$LanIp,ip:127.0.0.1"
& $keytool -genkeypair -alias snowrush -keyalg RSA -keysize 2048 -storetype PKCS12 -keystore $p12 -storepass $StorePassword -keypass $StorePassword -validity 365 -dname "CN=localhost, OU=HexRush Course Demo" -ext $ext
if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
Write-Output "KEYSTORE_CREATED $p12"
