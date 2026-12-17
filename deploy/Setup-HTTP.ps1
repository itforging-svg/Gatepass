#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet('Prepare','Check','Install','Verify')][string]$Mode='Check',
    [string[]]$PlantNetworks,
    [string]$ServiceAccount='svc_gatepass',
    [switch]$CreateServiceAccount,
    [switch]$VerifySqlCertificate
)
$ErrorActionPreference='Stop'
$options=@{Mode=$Mode;LanIP='10.42.30.10';AllowLanHttp=$true;TrustGatepassCertificate=(!$VerifySqlCertificate)}
if($Mode -in 'Check','Install'){$options.ServiceAccount=$ServiceAccount}
if($CreateServiceAccount){$options.CreateServiceAccount=$true}
if($Mode -eq 'Install'){
    if(!$PlantNetworks){$PlantNetworks=(Read-Host 'Approved plant IPv4 CIDRs separated by commas') -split ','}
    $options.PlantNetworks=$PlantNetworks
}
& (Join-Path $PSScriptRoot 'Install-Gatepass.ps1') @options
