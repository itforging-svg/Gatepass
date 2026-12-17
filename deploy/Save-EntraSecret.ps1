[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$folder=Join-Path $env:LOCALAPPDATA 'GatePass'
[void][IO.Directory]::CreateDirectory($folder)
$secret=Read-Host 'Microsoft Entra application secret' -AsSecureString
try {
    if ($secret.Length -lt 1) { throw 'Enter the secret value.' }
    $secret | ConvertFrom-SecureString | Set-Content -LiteralPath (Join-Path $folder 'entra.dpapi') -Encoding ascii
} finally {
    $secret.Dispose()
}
