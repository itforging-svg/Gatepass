# Exercise local account handling on Windows PowerShell without modifying Windows.
$ErrorActionPreference='Stop'
$file=Join-Path $PSScriptRoot '..\deploy\Install-Gatepass.ps1'
$err=$null
$tokens=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$err)
if($err){throw $err[0]}
foreach($fun in $ast.FindAll({param($a) $a -is [Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -in 'Get-GatepassLocalAccount','New-GatepassLocalAccount'},$true)){
    . ([scriptblock]::Create($fun.Extent.Text))
}
$principal=[pscustomobject]@{User=@{Value='S-1-5-21-1-1-1-1000'}}
$mock=@{users=@(); admin=@(); standard=@(); creates=0;adds=0}
function Get-LocalUser { $mock.users }
function Get-LocalGroupMember([string]$SID){
    if($SID -eq 'S-1-5-32-544'){return $mock.admin}
    if($SID -eq 'S-1-5-32-545'){return $mock.standard}
    throw 'Unexpected group'
}
function Read-Host([string]$Prompt,[switch]$AsSecureString){
    if(!$AsSecureString){throw 'Expected a protected prompt'}
    $secret=New-Object Security.SecureString
    $secret.AppendChar('x')
    $secret
}
function New-LocalUser([string]$Name,[securestring]$Password,[string]$Description){
    $mock.creates++
    $mock.users=@([pscustomobject]@{Name=$Name;SID=[pscustomobject]@{Value='S-1-5-21-1-1-1-1010'};Enabled=$true})
    $mock.users
}
function Add-LocalGroupMember([string]$SID,$Member){
    if($SID -ne 'S-1-5-32-545'){throw 'Not the standard Users group'}
    $mock.adds++
    $mock.standard=@($Member)
}
$account="$env:COMPUTERNAME\svc_gatepass"
if(Get-GatepassLocalAccount $account){throw 'Missing account incorrectly accepted'}
$cred=New-GatepassLocalAccount $account
if($cred.UserName -ne $account -or $mock.creates -ne 1 -or $mock.adds -ne 1){throw 'Provisioning failed'}
if((Get-GatepassLocalAccount $account).SID.Value -ne 'S-1-5-21-1-1-1-1010'){throw 'Local SID lookup failed'}
$mock.users[0].Enabled=$false
try{Get-GatepassLocalAccount $account; throw 'Expected rejection'}catch{if($_.Exception.Message -notmatch 'is disabled'){throw}}
$mock.users[0].Enabled=$true
$mock.admin=$mock.users
try{Get-GatepassLocalAccount $account; throw 'Expected rejection'}catch{if($_.Exception.Message -notmatch 'is an administrator'){throw}}
if($mock.creates -ne 1){throw 'An existing account was recreated'}
Write-Output 'Mocked Windows account tests passed'
