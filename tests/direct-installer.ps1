# Windows PowerShell 5.1. Test the packaged app with no SQL or LAN access and no OS changes.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Kit)
$ErrorActionPreference='Stop'
$file=Join-Path $Kit 'Setup-Direct.ps1'
$errors=$tokens=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$errors)
if($errors){throw $errors[0]}
# Bind test doubles by name before module auto-loading can replace a same-named function.
$source=$ast.Extent.Text -replace '\b((?:Get|Register|Unregister|Enable|Disable|Start|Stop)-ScheduledTask|[a-z]+-NetFirewallRule)\b','Mock-$1'
$setup=$source.Substring($source.IndexOf('$ip='),$source.IndexOf('if($PSVersionTable')-$source.IndexOf('$ip='))
$setup=$setup.Replace('$PSScriptRoot','$Kit').Replace('$env:ProgramFiles','$sandbox')
$run=[scriptblock]::Create($source.Substring($source.IndexOf('if($Mode -ne')).Replace('$env:ProgramFiles','$sandbox'))
$sandbox=Join-Path ([IO.Path]::GetTempPath()) ('gp-'+[guid]::NewGuid().ToString('N').Substring(0,12))
[void](New-Item -ItemType Directory -Path $sandbox)
try{
    . ([scriptblock]::Create($setup))
    $node=(Get-Command node.exe).Source
    $sid=Get-GatepassTaskSid
    $acl=Get-GatepassAcl $sid
    $rules=$acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
    $grant=$rules | Where-Object {$_.IdentityReference.Value -eq $sid}
    if(!$acl.AreAccessRulesProtected -or $rules.Count -ne 3 -or !$grant -or ($grant.FileSystemRights -band [Security.AccessControl.FileSystemRights]::WriteData)){
        throw 'Unexpected permissions for the scheduled task.'
    }
    $mock=@{job=$null;firewall=$false;started=$false;bad=$false;checks=0}
    function Write-Host {}
    function Write-Warning {}
    function Test-GatepassHost {}
    function New-GatepassDirectory($Path,$TaskSid){[void](New-Item -Path $Path -ItemType Directory)}
    function Mock-Get-ScheduledTask {$mock.job}
    function Mock-Get-NetFirewallRule {if($mock.firewall){[pscustomobject]@{Enabled='True'}}}
    function Mock-New-NetFirewallRule($Name,$Enabled,$RemoteAddress,$LocalAddress,$LocalPort,$Program,$Profile,$Direction,$Action){
        if($Name -ne $rule -or $Enabled -ne 'False' -or $LocalAddress -ne $ip -or $LocalPort -ne 8080 -or
            $Program -ne $node -or ($RemoteAddress -join ',') -ne '10.42.0.0/24,172.16.1.3/32' -or $Profile -contains 'Public'){throw 'Incorrect firewall scope.'}
    }
    function Mock-Register-ScheduledTask($TaskName,$TaskPath,$Action,$Principal,$Settings,$Trigger){
        if($TaskName -ne $task -or $TaskPath -ne '\' -or $Principal.ProcessTokenSidType -ne 'Unrestricted' -or
           $Principal.LogonType -ne 'ServiceAccount' -or $Settings.Enabled -or $Action.Execute -ne $node -or
           $Action.Arguments -ne $launch -or $Action.WorkingDirectory -ne $app -or $Trigger.CimClass.CimClassName -ne 'MSFT_TaskBootTrigger'){
            throw 'Incorrect task settings.'
        }
        $mock.job=[pscustomobject]@{State='Disabled';Actions=@($Action)}
    }
    function Mock-Remove-NetFirewallRule {$mock.firewall=$false}
    function Mock-Unregister-ScheduledTask {$mock.job=$null}
    function Mock-Enable-ScheduledTask {$mock.job.State='Ready'}
    function Mock-Disable-ScheduledTask {$mock.job.State='Disabled'}
    function Mock-Start-ScheduledTask {$mock.job.State='Running';$mock.started=$true}
    function Mock-Stop-ScheduledTask {$mock.started=$false}
    function Start-Sleep {}
    function Test-GatepassHealth {$mock.started}
    function Mock-Enable-NetFirewallRule {if(!$mock.started){throw 'Premature firewall change.'};$mock.firewall=$true}
    function Mock-Disable-NetFirewallRule {$mock.firewall=$false}
    function Read-Host($Prompt,[switch]$AsSecureString){
        if(!$AsSecureString){throw 'Unexpected unprotected prompt.'}
        $value=if($Prompt -like 'SQL*'){if($mock.bad){'invalid-fixture'}else{'fixture-sql-123'}}else{'fixture-'+$Prompt}
        ConvertTo-SecureString -String $value -AsPlainText -Force
    }
    $validate=${function:Invoke-GatepassCheck}
    function Invoke-GatepassCheck($Folder,$Operation='check'){
        & $validate $Folder 'validate'
        if($Operation -eq 'validate'){return}
        $mock.checks++
        Push-Location -LiteralPath $Folder
        try{
            & $node --input-type=module -e "import {readSqlPassword} from './scripts/direct.mjs'; if(readSqlPassword(process.cwd())!=='fixture-sql-123')process.exit(1)"
            if($LASTEXITCODE){throw 'Test SQL password rejected.'}
        }finally{Pop-Location}
    }
    $Mode='Check'
    & $run
    if($mock.job -or $mock.checks -or (Test-Path $app)){throw 'Check modified the host.'}
    $Mode='Install'
    $TrustGatepassCertificate=$true
    $PlantNetworks=@('172.16.1.3/32, 10.42.0.0/24')
    & $run
    if(!$mock.firewall -or !$mock.started -or $mock.checks -ne 1){throw 'Startup simulation failed.'}
    $policy=Get-Content -Raw -LiteralPath (Join-Path $app 'policy.json') | ConvertFrom-Json
    if(!$policy.trustGatepassCertificate -or $policy.plantNetworks.Count -ne 2 -or $policy.superadmin.Length -ne 193 -or $policy.starter.Length -ne 193){throw 'Incorrect access settings.'}
    $TrustGatepassCertificate=$false
    $PlantNetworks=$null
    $Mode='Verify'
    & $run
    $Mode='Stop'
    & $run
    if($mock.firewall -or $mock.started){throw 'Stop failed.'}
    $Mode='UpdateSql'
    $mock.bad=$true
    try{& $run;throw 'Expected a failed password check.'}catch{if($_.Exception.Message -ne 'Test SQL password rejected.'){throw}}
    $mock.bad=$false
    $Mode='Start'
    & $run
    if(!$mock.started -or !$mock.firewall -or $mock.checks -ne 4){throw 'Credential rollback or restart failed.'}
    Write-Output 'Direct installer simulation and Windows DPAPI tests passed.'
}finally{
    $dir=Get-Item -LiteralPath $sandbox -Force
    if($dir.Parent.FullName -eq [IO.Path]::GetTempPath().TrimEnd('\') -and $dir.Name -match '^gp-[a-f0-9]{12}$' -and !($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){
        Remove-Item -LiteralPath $dir.FullName -Recurse -Force
    }
}
