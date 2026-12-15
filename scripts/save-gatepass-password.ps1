# Update the local credential after the DBA changes the SQL login password.
[CmdletBinding()]
param([switch]$TrustServerCertificate)
$ErrorActionPreference='Stop'
$folder=Join-Path $env:LOCALAPPDATA 'GatePass'
[void][IO.Directory]::CreateDirectory($folder)
$path=Join-Path $folder 'gatepass_user.dpapi'
$password=Read-Host 'Current Gatepass SQL password for gatepass_user' -AsSecureString
$password.MakeReadOnly()
$connection=[System.Data.SqlClient.SqlConnection]::new("Server=tcp:VM-CSLHR.CSL.COM,1433;Database=Gatepass;Encrypt=True;TrustServerCertificate=$($TrustServerCertificate.IsPresent);Pooling=False;Connect Timeout=8")
try {
    $connection.Credential=[System.Data.SqlClient.SqlCredential]::new('gatepass_user',$password)
    $connection.Open()
    $password | ConvertFrom-SecureString | Set-Content -LiteralPath $path -Encoding ascii
    Write-Host 'Password verified and protected for this Windows account. Restart Gatepass.'
} finally {
    $connection.Dispose()
    $password.Dispose()
}