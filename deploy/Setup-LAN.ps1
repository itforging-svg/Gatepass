#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet('Prepare','CreateCertificate','Check','Install','Verify')][string]$Mode='Check',
    [string[]]$PlantNetworks,
    [string]$ServiceAccount='svc_gatepass',
    [string]$Thumbprint,
    [switch]$VerifySqlCertificate
)
$ErrorActionPreference='Stop'
$options=@{Mode=$Mode;LanIP='10.42.30.10';TrustGatepassCertificate=(!$VerifySqlCertificate)}
if($Thumbprint){$options.Thumbprint=$Thumbprint}
if($Mode -eq 'Install'){
    if(!$PlantNetworks){$PlantNetworks=(Read-Host 'Approved plant IPv4 CIDRs separated by commas') -split ','}
    $options.PlantNetworks=$PlantNetworks
    $options.ServiceAccount=$ServiceAccount
}
& (Join-Path $PSScriptRoot 'Install-Gatepass.ps1') @options
