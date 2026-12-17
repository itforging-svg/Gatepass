[CmdletBinding()]
param([string]$PolicyPath=(Join-Path $env:ProgramData 'GatePass\policy.json'))
$ErrorActionPreference='Stop'
$admin=Read-Host 'New password for cslsuperadmin' -AsSecureString
$starter=Read-Host 'Staff starter password' -AsSecureString
try {
    $OutputEncoding=[System.Text.UTF8Encoding]::new($false)
    @([Net.NetworkCredential]::new('',$admin).Password
      [Net.NetworkCredential]::new('',$starter).Password) | & node (Join-Path $PSScriptRoot 'scripts\set-access.mjs') $PolicyPath
    if ($LASTEXITCODE) { throw 'Access configuration failed.' }
} finally {
    $admin.Dispose()
    $starter.Dispose()
}
