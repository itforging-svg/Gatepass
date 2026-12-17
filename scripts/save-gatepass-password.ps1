# Update the local credential after the DBA changes the SQL login password.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$policyFile=Join-Path $env:ProgramData 'GatePass\policy.json'
$trust=$false
$sqlHost='VM-CSLHR.CSL.COM'
if(Test-Path -LiteralPath $policyFile){
    $config=Get-Content -Raw -LiteralPath $policyFile | ConvertFrom-Json
    if($config.lanIP){$sqlHost='10.42.0.20'}
    $setting=$config.trustGatepassCertificate
    $trust=($setting -is [bool] -and $setting)
}
if($trust){Write-Warning 'TLS is encrypted but the SQL identity of VM-CSLHR.CSL.COM will not be verified.'}
$folder=Join-Path $env:LOCALAPPDATA 'GatePass'
[void][IO.Directory]::CreateDirectory($folder)
$path=Join-Path $folder 'gatepass_user.dpapi'
$password=Read-Host 'Current Gatepass SQL password for gatepass_user' -AsSecureString
$password.MakeReadOnly()
$connection=[System.Data.SqlClient.SqlConnection]::new("Server=tcp:$sqlHost,1433;Database=Gatepass;Encrypt=True;TrustServerCertificate=$trust;Pooling=False;Connect Timeout=8")
try {
    $connection.Credential=[System.Data.SqlClient.SqlCredential]::new('gatepass_user',$password)
    $connection.Open()
    $password | ConvertFrom-SecureString | Set-Content -LiteralPath $path -Encoding ascii
    Write-Host 'Password verified and protected for this Windows account. Restart Gatepass.'
} finally {
    $connection.Dispose()
    $password.Dispose()
}
