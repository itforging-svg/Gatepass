#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet('Check','Install','Verify','Start','Stop','UpdateSql')][string]$Mode='Check',
    [string[]]$PlantNetworks,
    [switch]$TrustGatepassCertificate
)
$ErrorActionPreference='Stop'
$ip='10.42.30.10'
$site="http://$($ip):8080"
$task='GatepassDirect'
$rule='GatepassDirect-HTTP'
$app=Join-Path $env:ProgramFiles 'GatepassDirect'
$node=Join-Path $env:ProgramFiles 'nodejs\node.exe'
$package=Join-Path $PSScriptRoot 'app.zip'
$checksum='__APP_SHA256__'
$launch='--use-system-ca "'+(Join-Path $app 'scripts\direct.mjs')+'" run'

function Get-GatepassTaskSid {
    $output=& "$env:SystemRoot\System32\schtasks.exe" /ShowSid /TN "\$task"
    if($LASTEXITCODE -or ($output -join ' ') -notmatch 'S-1-5-87-(?:\d+-){4}\d+'){
        throw 'Could not determine the Gatepass scheduled task SID.'
    }
    return $Matches[0]
}
function Get-GatepassAcl([string]$TaskSid){
    $acl=[Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    foreach($id in @('S-1-5-18','S-1-5-32-544',$TaskSid)){
        $sid=[Security.Principal.SecurityIdentifier]::new($id)
        $rights=if($id -eq $TaskSid){'ReadAndExecute'}else{'FullControl'}
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,$rights,'ContainerInherit,ObjectInherit','None','Allow'))
    }
    return $acl
}
function New-GatepassDirectory([string]$Path,[string]$TaskSid){
    if(Test-Path -LiteralPath $Path){throw "Existing directory preserved at $Path."}
    [void][IO.Directory]::CreateDirectory($Path,(Get-GatepassAcl $TaskSid))
}
function Invoke-GatepassCheck([string]$Folder,[string]$Operation='check'){
    & $node --use-system-ca (Join-Path $Folder 'scripts\direct.mjs') $Operation
    switch($LASTEXITCODE){
        0 {return}
        10 {throw 'Check the plant networks and sign-in policy.'}
        11 {throw 'Cannot read the protected SQL password on this computer.'}
        12 {throw 'Check the gatepass_user password, SQL network and certificate settings.'}
        13 {throw 'Check the Gatepass database, server name, schema and read permissions.'}
        default {throw "Gatepass check failed with exit code $LASTEXITCODE."}
    }
}
function Set-GatepassSql([string]$Folder){
    Add-Type -AssemblyName System.Security
    $file=Join-Path $Folder 'sql.dpapi'
    $previous=if(Test-Path -LiteralPath $file){[IO.File]::ReadAllBytes($file)}
    $password=Read-Host 'SQL password for gatepass_user on 10.42.0.20' -AsSecureString
    try{
        if(!$password.Length){throw 'SQL password required.'}
        $bytes=[Text.Encoding]::UTF8.GetBytes([Net.NetworkCredential]::new('',$password).Password)
        $encrypted=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,'LocalMachine')
        [IO.File]::WriteAllBytes($file,$encrypted)
        Invoke-GatepassCheck $Folder
    }catch{
        if($previous){[IO.File]::WriteAllBytes($file,$previous)}
        throw
    }finally{
        if($bytes){[Array]::Clear($bytes,0,$bytes.Length)}
        $password.Dispose()
    }
}
function Test-GatepassHost {
    if(!(Test-Path -LiteralPath $node)){throw 'Install Node.js 24 x64 in Program Files.'}
    & $node --use-system-ca --input-type=module -e "if(process.versions.node.split('.')[0]!=='24'||process.arch!=='x64'||!import.meta.main)process.exit(1)"
    if($LASTEXITCODE){throw 'Update to Node.js 24 x64 with --use-system-ca and import.meta.main support.'}
    $nic=Get-NetIPAddress -IPAddress $ip -AddressFamily IPv4 -AddressState Preferred -ErrorAction SilentlyContinue
    if(!$nic){throw "Run setup on the application server assigned $ip."}
    $network=Get-NetConnectionProfile -InterfaceIndex $nic.InterfaceIndex
    if($network.NetworkCategory -notin 'Private','DomainAuthenticated'){throw 'Check the trusted LAN profile. Public networks are unsupported.'}
    $profileName=if($network.NetworkCategory -eq 'Private'){'Private'}else{'Domain'}
    if((Get-NetFirewallProfile -PolicyStore ActiveStore -Name $profileName).Enabled -ne 'True'){throw 'Enable Windows Firewall on the application network.'}
    if(Get-NetTCPConnection -LocalPort 8080,8174 -State Listen -ErrorAction SilentlyContinue){
        throw 'Port 8080 or 8174 is in use. Review the previous site and application before cutover.'
    }
    $old=Get-ScheduledTask -TaskName 'Chandan Gatepass' -ErrorAction SilentlyContinue
    if($old -and $old.State -ne 'Disabled'){throw 'The prior Gatepass task is still enabled. Stop and disable it at cutover.'}
    if(!(Test-NetConnection 10.42.0.20 -Port 1433 -InformationLevel Quiet)){throw 'Cannot reach SQL Server at 10.42.0.20 on TCP 1433.'}
}
function Test-GatepassHealth {
    $client=[Net.WebClient]::new()
    $client.Proxy=$null
    try{
        $reply=$client.DownloadString("$site/api/login") | ConvertFrom-Json
        return ($reply.local -eq $true -and $reply.superadmin -eq $true -and !$reply.owner)
    }catch{return $false}finally{$client.Dispose()}
}
function Stop-GatepassDirect {
    Disable-ScheduledTask -TaskName $task -TaskPath '\' | Out-Null
    Stop-ScheduledTask -TaskName $task -TaskPath '\'
    Disable-NetFirewallRule -Name $rule | Out-Null
}
function Start-GatepassDirect {
    try{
        Enable-ScheduledTask -TaskName $task -TaskPath '\' | Out-Null
        Start-ScheduledTask -TaskName $task -TaskPath '\'
        for($attempt=0;$attempt -lt 45;$attempt++){
            Start-Sleep -Seconds 2
            if(Test-GatepassHealth){
                Enable-NetFirewallRule -Name $rule | Out-Null
                Write-Host "Gatepass started. Check $site/login and $site/admin from the approved plants."
                return
            }
        }
        $result=(Get-ScheduledTaskInfo -TaskName $task -TaskPath '\').LastTaskResult
        throw "Startup failed. Task result $result. See DIRECT-SETUP.txt."
    }catch{
        Stop-GatepassDirect
        Write-Warning 'Configuration retained. Fix the problem and use -Mode Start.'
        throw
    }
}
function Register-GatepassDirect([string]$Stage,[string[]]$Ranges){
    $identity=New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount -ProcessTokenSidType Unrestricted -RunLevel Limited
    $action=New-ScheduledTaskAction -Execute $node -Argument $launch -WorkingDirectory $app
    $settings=New-ScheduledTaskSettingsSet -Compatibility Win8 -Disable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    $createdRule=$false
    $createdTask=$false
    try{
        New-NetFirewallRule -Name $rule -DisplayName 'Gatepass Direct from approved plants' -Enabled False -Direction Inbound -Action Allow -Profile Private,Domain -Program $node -Protocol TCP -LocalAddress $ip -LocalPort 8080 -RemoteAddress $Ranges | Out-Null
        $createdRule=$true
        Register-ScheduledTask -TaskName $task -TaskPath '\' -Action $action -Principal $identity -Settings $settings -Trigger (New-ScheduledTaskTrigger -AtStartup) | Out-Null
        $createdTask=$true
        Rename-Item -LiteralPath $Stage -NewName 'GatepassDirect' -ErrorAction Stop
    }catch{
        if($createdTask){Unregister-ScheduledTask -TaskName $task -TaskPath '\' -Confirm:$false}
        if($createdRule){Remove-NetFirewallRule -Name $rule}
        throw
    }
}

if($PSVersionTable.PSEdition -ne 'Desktop' -or ![Environment]::Is64BitProcess){throw 'Use 64-bit Windows PowerShell 5.1.'}
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if(!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Open Windows PowerShell as Administrator.'}
if($Mode -ne 'Install' -and ($TrustGatepassCertificate -or $PlantNetworks)){throw 'Network and certificate options apply to Install only.'}
Write-Warning 'This kit uses HTTP. Passwords, sessions and employee information can be intercepted. Use only on protected LAN or VPN links.'
if($Mode -in 'Stop','Start','Verify','UpdateSql'){
    $job=Get-ScheduledTask -TaskName $task -TaskPath '\'
    if($job.Actions.Count -ne 1 -or $job.Actions.Execute -ne $node -or $job.Actions.Arguments -ne $launch){
        throw 'Unexpected task configuration. Review GatepassDirect manually.'
    }
    if($Mode -eq 'Stop'){Stop-GatepassDirect; return}
    if($Mode -eq 'Verify'){
        if($job.State -ne 'Running' -or !(Test-GatepassHealth)){throw 'GatepassDirect is not responding. Check Task Scheduler.'}
        if((Get-NetFirewallRule -Name $rule -PolicyStore ActiveStore).Enabled -ne 'True'){throw 'The Gatepass firewall rule is not active.'}
        Invoke-GatepassCheck $app
        Write-Host "Local SQL and login checks passed. Test $site/login from each plant."
        return
    }
    if($job.State -ne 'Disabled'){throw 'Run -Mode Stop before Start or UpdateSql.'}
    Test-GatepassHost
    if($Mode -eq 'UpdateSql'){Set-GatepassSql $app; Write-Host 'Credential checked. Use -Mode Start.'; return}
    Invoke-GatepassCheck $app
    Start-GatepassDirect
    return
}

if(!(Test-Path -LiteralPath $package -PathType Leaf) -or (Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne $checksum){
    throw 'Missing or changed app.zip. Extract the complete Direct kit and leave app.zip intact.'
}
if((Test-Path -LiteralPath $app) -or (Get-ScheduledTask -TaskName $task -TaskPath '\' -ErrorAction SilentlyContinue) -or (Get-NetFirewallRule -Name $rule -ErrorAction SilentlyContinue)){
    throw 'Existing Direct installation preserved. Review it or use -Mode Verify.'
}
Test-GatepassHost
$taskSid=Get-GatepassTaskSid
Write-Host 'Host checks passed. SQL credentials and database schema are checked during Install.'
if($Mode -eq 'Check'){return}
if($TrustGatepassCertificate){Write-Warning 'SQL encryption is on, but SQL server identity will not be verified.'}
if(!$PlantNetworks){$PlantNetworks=Read-Host 'Approved plant IPv4 CIDRs, separated by commas'}
$ranges=@($PlantNetworks -split ',' | ForEach-Object {$_.Trim()} | Sort-Object -Unique)
$stage=Join-Path $env:ProgramFiles ('GatepassDirect-setup-'+[guid]::NewGuid().ToString('N'))
New-GatepassDirectory $stage $taskSid
try{
    $copy=Join-Path $stage 'app.zip'
    Copy-Item -LiteralPath $package -Destination $copy
    if((Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash -ne $checksum){throw 'Application checksum mismatch.'}
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($copy,$stage)
    Remove-Item -LiteralPath $copy
    $policyFile=Join-Path $stage 'policy.json'
    @{lanIP=$ip;allowLanHttp=$true;plantNetworks=$ranges;trustGatepassCertificate=[bool]$TrustGatepassCertificate} |
        ConvertTo-Json | Set-Content -LiteralPath $policyFile -Encoding ASCII
    Invoke-GatepassCheck $stage 'validate'
    $oldPath=$env:Path
    try{
        $env:Path=(Split-Path $node)+';'+$oldPath
        & (Join-Path $stage 'Set-Access.ps1') -PolicyPath $policyFile
    }finally{$env:Path=$oldPath}
    Set-GatepassSql $stage
    Register-GatepassDirect $stage $ranges
}finally{
    if(Test-Path -LiteralPath $stage){
        $dir=Get-Item -LiteralPath $stage -Force
        if($dir.Parent.FullName -eq $env:ProgramFiles -and $dir.Name -match '^GatepassDirect-setup-[a-f0-9]{32}$' -and !($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){
            Remove-Item -LiteralPath $dir.FullName -Recurse -Force
        }
    }
}
Start-GatepassDirect
