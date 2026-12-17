#requires -Version 5.1
# Dedicated Windows Server, fresh installation. Run from elevated Windows PowerShell.
[CmdletBinding()]
param(
    [ValidateSet('Check','Prepare','Install','Verify','CreateCertificate')][string]$Mode='Check',
    [string]$LanIP,
    [switch]$AllowLanHttp,
    [string]$ServiceAccount,
    [switch]$CreateServiceAccount,
    [string]$Thumbprint,
    [string[]]$PlantNetworks,
    [switch]$TrustGatepassCertificate,
    [string]$Package=(Join-Path $PSScriptRoot 'Gatepass-Intranet-f7b1fbf-http1.zip')
)
$ErrorActionPreference='Stop'
$site='Gatepass'
$dnsName=if($LanIP){$LanIP}else{'gatepass.csl.com'}
$sqlServer=if($LanIP){'10.42.0.20'}else{'VM-CSLHR.CSL.COM'}
$release='f7b1fbf'
$sha='CFE71C4CF36B806BAEB0D94B774C458F32FDD31CD4F45E7689EF0A754AADEBE6'
$program=Join-Path $env:ProgramFiles 'ChandanGatepass'
$app=Join-Path $program $release
$policy=Join-Path $env:ProgramData 'GatePass'
$node=Join-Path $env:ProgramFiles 'nodejs\node.exe'
$ps=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$task='Chandan Gatepass'
$fw='ChandanGatepass-HTTPS'
$protocol='https'
$webPort=443
$siteUrl="https://$dnsName"
if($AllowLanHttp){
    if(!$LanIP -or $Mode -eq 'CreateCertificate'){throw 'LAN HTTP needs a private IP and does not use certificates.'}
    $protocol='http'
    $webPort=8080
    $siteUrl="http://$($LanIP):8080"
    $fw='ChandanGatepass-HTTP'
    Write-Warning 'LAN HTTP enabled. Anyone intercepting browser traffic can read passwords, session cookies and pass data.'
}
function ConvertTo-PlantRange([string]$Text) {
    $s=$Text.Trim()
    if($s -notmatch '^(\d{1,3}(?:\.\d{1,3}){3})/([0-9]{1,2})$'){throw "Use IPv4 CIDR, received $s"}
    $ip=[ipaddress]::Parse($Matches[1])
    $bits=[int]$Matches[2]
    $oct=$ip.GetAddressBytes()
    $private=($oct[0] -eq 10 -and $bits -ge 8) -or
        ($oct[0] -eq 172 -and $oct[1] -ge 16 -and $oct[1] -le 31 -and $bits -ge 12) -or
        ($oct[0] -eq 192 -and $oct[1] -eq 168 -and $bits -ge 16)
    if(!$private -or $bits -gt 32 -or $s -ne "$($ip.IPAddressToString)/$bits"){throw "Expected a private IPv4 network, received $s"}
    $mask=foreach($i in 0..3) {
        $n=[Math]::Max(0,[Math]::Min(8,$bits-8*$i))
        $v=256-[int][Math]::Pow(2,8-$n)
        if(($oct[$i] -band $v) -ne $oct[$i]){throw "Use the network address for $s"}
        $v
    }
    [pscustomobject]@{IP=$ip.IPAddressToString; Mask=$mask -join '.'; CIDR=$s}
}
function Set-LanHostRule([string]$File,[string]$Address,[switch]$HttpOnly) {
    $valid=ConvertTo-PlantRange "$Address/32"
    [xml]$xml=Get-Content -LiteralPath $File -Raw
    $rule=$xml.SelectSingleNode('//conditions/add[@input="{HTTP_HOST}"]')
    if(!$rule){throw 'Missing IIS Host rule.'}
    $rule.SetAttribute('pattern','^'+[regex]::Escape($valid.IP)+'(:443)?$')
    if($HttpOnly){
        $rule.SetAttribute('pattern','^'+[regex]::Escape($valid.IP)+':8080$')
        $xml.SelectSingleNode('//conditions/add[@input="{HTTPS}"]').SetAttribute('pattern','^OFF$')
        $xml.SelectSingleNode('//rule[@name="Gatepass HTTPS"]').SetAttribute('name','Gatepass LAN HTTP')
        $xml.SelectSingleNode('//action[@type="CustomResponse"]').SetAttribute('statusDescription','Use the configured Gatepass LAN address')
    }
    $xml.Save($File)
}
function Test-LanCertificate($Certificate,[string]$Address) {
    $san=$Certificate.Extensions | Where-Object {$_.Oid.Value -eq '2.5.29.17'}
    if(!$san){return $false}
    $bytes=[BitConverter]::ToString(([ipaddress]$Address).GetAddressBytes())
    return [BitConverter]::ToString($san.RawData).Contains("87-04-$bytes")
}
function Get-GatepassLocalAccount([string]$Account) {
    $parts=$Account.Split('\')
    if($parts.Count -ne 2 -or $parts[0] -ne $env:COMPUTERNAME -or !$parts[1]){
        throw 'Use a local account name such as svc_gatepass.'
    }
    $name=$parts[1]
    $user=Get-LocalUser -ErrorAction Stop | Where-Object {$_.Name -eq $name}
    if(!$user){return}
    if(!$user.Enabled){throw "Local account $Account is disabled. Review it in Local Users and Groups or specify another -ServiceAccount."}
    if($user.SID.Value -eq $principal.User.Value -or $user.SID.Value -match '-(500|501|503|504)$'){
        throw 'Choose a separate standard Windows user for Gatepass.'
    }
    if(Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction Stop | Where-Object {$_.SID.Value -eq $user.SID.Value}){
        throw "$Account is an administrator. Choose a separate standard Windows user."
    }
    return $user
}
function New-GatepassLocalAccount([string]$Account) {
    $name=$Account.Split('\')[1]
    if($name -notmatch '^[a-zA-Z0-9_-]{1,20}$'){throw 'Choose a simple Windows username of up to 20 letters, numbers, underscores or hyphens.'}
    $password=Read-Host "New Windows password for $Account (retain it for task maintenance)" -AsSecureString
    if(!$password.Length){throw 'A nonempty Windows password is required.'}
    $newUser=New-LocalUser -Name $name -Password $password -Description 'Gatepass application startup' -ErrorAction Stop
    $members=Get-LocalGroupMember -SID 'S-1-5-32-545' -ErrorAction Stop
    if($newUser.SID.Value -notin $members.SID.Value){
        Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $newUser -ErrorAction Stop
    }
    Write-Host "Created local standard user $Account."
    return [pscredential]::new($Account,$password)
}
function Test-GatepassBackend {
    try {
        $v=Invoke-RestMethod -Uri 'http://127.0.0.1:8174/api/login' -TimeoutSec 4
        return ($v.local -eq $true -and $v.superadmin -eq $true)
    }catch{return $false}
}
function Test-GatepassSite {
    if(!(Test-GatepassBackend)){throw 'Backend unavailable. Check the startup task, SQL certificate and credentials.'}
    $curl=Join-Path $env:SystemRoot 'System32\curl.exe'
    # Keep hostname and TLS verification while testing the new IIS site before DNS cutover.
    $resolve=@()
    if(!$LanIP){$resolve=@('--resolve',"$($dnsName):443:127.0.0.1")}
    $json=& $curl --fail --silent --show-error --noproxy '*' --max-time 15 @resolve "$siteUrl/api/login"
    if($LASTEXITCODE -or !($json | ConvertFrom-Json).superadmin){throw "Site check failed. Check IIS, ARR and the binding for $siteUrl."}
    Write-Host "Local check passed. Test $siteUrl/login from each plant."
}
function Set-GatepassFolder([string]$Path,[string]$Sid) {
    if(Test-Path -LiteralPath $Path){throw "Existing directory preserved. Review $Path before installing."}
    New-Item -ItemType Directory -Path $Path -ErrorAction Stop | Out-Null
    & icacls.exe $Path /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*$($Sid):(OI)(CI)RX" | Out-Null
    if($LASTEXITCODE){throw "Failed to secure $Path"}
}
function Add-GatepassIisSite {
    Add-Type -Path "$env:SystemRoot\System32\inetsrv\Microsoft.Web.Administration.dll"
    $mgr=New-Object Microsoft.Web.Administration.ServerManager
    try {
        $cfg=$mgr.GetApplicationHostConfiguration()
        $proxy=$cfg.GetSection('system.webServer/proxy')
        $proxy['enabled']=$true
        $pool=$mgr.ApplicationPools.Add($site)
        $pool.ManagedRuntimeVersion=''
        $pool.ProcessModel.IdentityType='ApplicationPoolIdentity'
        $binding=if($LanIP){"$($LanIP):$($webPort):"}else{"*:443:$dnsName"}
        $web=$mgr.Sites.Add($site,$protocol,$binding,(Join-Path $app 'iis'))
        $web.Applications['/'].ApplicationPoolName=$site
        if(!$AllowLanHttp){
            $bind=$web.Bindings[0]
            if(!$LanIP){$bind.SslFlags=[Microsoft.Web.Administration.SslFlags]::Sni}
            $bind.CertificateStoreName='My'
            $bind.CertificateHash=$cert.GetCertHash()
        }
        $filter=$cfg.GetSection('system.webServer/security/ipSecurity',$site)
        $rules=$filter.GetCollection()
        if($rules.Count){throw 'Inherited IP rules detected. Review the IIS IP policy before setup.'}
        $entries=@([pscustomobject]@{IP='127.0.0.1';Mask='255.255.255.255'})+$ranges
        if($LanIP -and $LanIP -notin $ranges.IP){$entries+=ConvertTo-PlantRange "$LanIP/32"}
        foreach($entry in $entries){
            $allow=$rules.CreateElement('add')
            $allow['ipAddress']=$entry.IP
            $allow['subnetMask']=$entry.Mask
            $allow['allowed']=$true
            $rules.Add($allow)
        }
        $filter['allowUnlisted']=$false
        $mgr.CommitChanges()
    }finally{$mgr.Dispose()}
}
if($PSVersionTable.PSEdition -ne 'Desktop' -or ![Environment]::Is64BitProcess){throw 'Use 64-bit Windows PowerShell 5.1.'}
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if(!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Open Windows PowerShell as Administrator.'}
if((Get-CimInstance Win32_OperatingSystem).ProductType -ne 3){throw 'Use a dedicated Windows Server. Workgroup servers are supported.'}
if($CreateServiceAccount -and (!$LanIP -or $Mode -ne 'Install')){throw 'Use -CreateServiceAccount only with LAN Install mode.'}
if($LanIP){
    $null=ConvertTo-PlantRange "$LanIP/32"
    $nic=Get-NetIPAddress -AddressFamily IPv4 -IPAddress $LanIP -AddressState Preferred -ErrorAction SilentlyContinue
    if(!$nic -or $LanIP -eq $sqlServer){throw 'Specify the private IP assigned to this application server, distinct from SQL Server.'}
    if($Mode -in 'Install','Check' -and !(Get-NetConnectionProfile -InterfaceIndex $nic.InterfaceIndex | Where-Object {$_.NetworkCategory -in 'Private','DomainAuthenticated'})){
        throw 'Review the network profile. Gatepass requires a trusted private LAN.'
    }
    if($ServiceAccount){
        $ServiceAccount=$ServiceAccount.Trim() -replace '^\.\\',''
        if(!$ServiceAccount.Contains('\')){$ServiceAccount="$env:COMPUTERNAME\$ServiceAccount"}
    }
    if($ServiceAccount -and $ServiceAccount.Split('\')[0] -ne $env:COMPUTERNAME){throw 'Use a dedicated local Windows username in LAN mode.'}
}
if($Mode -eq 'CreateCertificate'){
    if(!$LanIP){throw 'Supply -LanIP to create a certificate for this server.'}
    $file=Join-Path $PSScriptRoot "Gatepass-$LanIP.cer"
    if(Test-Path -LiteralPath $file){throw 'Existing public certificate preserved.'}
    $newCert=New-SelfSignedCertificate -Subject "CN=$LanIP" -Type Custom -TextExtension @("2.5.29.17={text}IPAddress=$LanIP","2.5.29.37={text}1.3.6.1.5.5.7.3.1","2.5.29.19={critical}{hex}3000") -KeyUsage DigitalSignature,KeyEncipherment -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 -KeyExportPolicy NonExportable -CertStoreLocation Cert:\LocalMachine\My -NotAfter (Get-Date).AddDays(365)
    if(!(Test-LanCertificate $newCert $LanIP)){throw 'IP certificate creation failed.'}
    Export-Certificate -Cert $newCert -FilePath $file -Type CERT | Out-Null
    Write-Host "Public certificate $file. Verify this SHA256 before trusting it on the server and each client."
    Write-Host (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
    return
}
if($Mode -eq 'Verify'){Test-GatepassSite; return}
$features='Web-Server','Web-Mgmt-Console','Web-IP-Security','Web-Http-Errors','Web-Filtering'
if($Mode -eq 'Prepare'){
    Install-WindowsFeature -Name $features -IncludeManagementTools
    Write-Host 'Restart if required. Install Node.js 24 x64, IIS URL Rewrite 2.1 and ARR 3.0, then run Check.'
    return
}
$missing=@(Get-WindowsFeature -Name $features | Where-Object {!$_.Installed})
$issues=@()
if($missing){$issues+='Run Prepare to install required IIS components.'}
if(!(Test-Path $node) -or (& $node --version) -notmatch '^v24\.'){
    $issues+='Install Node.js 24 x64 in Program Files.'
}else{
    & $node --use-system-ca --version | Out-Null
    if($LASTEXITCODE){$issues+='Update Node.js 24 to a build supporting --use-system-ca.'}
}
if(!(Test-Path $Package -PathType Leaf) -or (Get-FileHash -LiteralPath $Package -Algorithm SHA256).Hash -ne $sha){$issues+='Missing package or checksum mismatch.'}
if(!(Test-NetConnection $sqlServer -Port 1433 -InformationLevel Quiet)){$issues+='SQL Server TCP 1433 is unreachable.'}
if(Get-NetTCPConnection -LocalPort 8174 -State Listen -ErrorAction SilentlyContinue){$issues+='Port 8174 already in use.'}
if(!(Test-Path "$env:SystemRoot\System32\curl.exe")){$issues+='Windows curl.exe is required for HTTPS verification.'}
if(!$missing){
    Import-Module WebAdministration
    $modules=@(Get-WebGlobalModule | Select-Object -ExpandProperty Name)
    if('RewriteModule' -notin $modules){$issues+='Install IIS URL Rewrite 2.1.'}
    if(!($modules -match '^ApplicationRequestRouting')){$issues+='Install IIS Application Request Routing 3.0.'}
    if((Test-Path "IIS:\Sites\$site") -or (Test-Path "IIS:\AppPools\$site") -or (Get-WebBinding -Port $webPort) -or ($AllowLanHttp -and (Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue))){
        $issues+="Existing Gatepass site, pool or port $webPort binding. Review IIS manually."
    }
}
if((Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) -or (Get-NetFirewallRule -Name $fw -ErrorAction SilentlyContinue)){$issues+='Existing Gatepass task or firewall rule. Use Verify for an installed server.'}
if(!$AllowLanHttp){
$certFilter=@{}
if(!$LanIP){$certFilter.DnsName=$dnsName}
$certs=@(Get-ChildItem Cert:\LocalMachine\My -SSLServerAuthentication @certFilter | Where-Object {$_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) -and $_.NotBefore -lt (Get-Date) -and (!$LanIP -or (Test-LanCertificate $_ $LanIP))})
if($Thumbprint){$certs=@($certs | Where-Object Thumbprint -eq ($Thumbprint -replace '\s',''))}
if($certs.Count -ne 1){
    $certs | Format-Table Subject,Thumbprint,NotAfter
    $issues+="Install a matching $dnsName certificate with private key in Local Computer\Personal, or specify -Thumbprint."
}else{
    $cert=$certs[0]
    if(!$cert.Verify()){$issues+='Website certificate trust or revocation check failed.'}
}
}
if($PlantNetworks){$ranges=@($PlantNetworks -split ',' | ForEach-Object {ConvertTo-PlantRange $_} | Sort-Object CIDR -Unique)}
if($LanIP -and $ServiceAccount -and $Mode -in 'Check','Install'){
    $localUser=Get-GatepassLocalAccount $ServiceAccount
    if($localUser){Write-Host "Found enabled local service account $ServiceAccount."}
    elseif($Mode -eq 'Check'){
        Write-Warning "$ServiceAccount does not exist. Run Install with -CreateServiceAccount or supply an existing standard user with -ServiceAccount."
    }elseif(!$CreateServiceAccount){
        $issues+="Missing local user $ServiceAccount. Add -CreateServiceAccount to the Install command or use -ServiceAccount with an existing standard user."
    }
}
if($issues.Count){$issues | ForEach-Object {Write-Warning $_}; throw 'Preflight incomplete. Resolve the items above.'}
if($TrustGatepassCertificate){
    Write-Warning 'Gatepass SQL traffic stays encrypted, but the identity of VM-CSLHR.CSL.COM will not be verified. Use only as a temporary exception.'
}
Write-Host 'Prerequisites present. SQL authentication and the selected TLS settings are tested during installation.'
if($Mode -eq 'Check'){return}
if(!$ranges -or $ServiceAccount -notmatch '^[^\\]+\\[^\\]+$'){throw 'Specify -PlantNetworks and a valid -ServiceAccount.'}
if((Test-Path $program) -or (Test-Path $policy)){throw "Fresh install only. Existing folders are preserved. Review $program and $policy."}
$cred=$null
if($LanIP){
    if(!$localUser -and $CreateServiceAccount){
        $cred=New-GatepassLocalAccount $ServiceAccount
        $localUser=Get-GatepassLocalAccount $ServiceAccount
        if(!$localUser){throw "Windows could not read the new account $ServiceAccount."}
    }
    $sid=$localUser.SID.Value
}else{
    try{$sid=([Security.Principal.NTAccount]$ServiceAccount).Translate([Security.Principal.SecurityIdentifier]).Value}
    catch [Security.Principal.IdentityNotMappedException]{throw "Windows could not find $ServiceAccount. Check the Windows username and domain."}
}
if($sid -eq $principal.User.Value -or $sid -notlike 'S-1-5-21-*'){throw 'Use a separate non-administrator Windows user.'}
if(!$cred){$cred=Get-Credential -UserName $ServiceAccount -Message 'Enter the existing Windows service account password'}
if(!$cred -or $cred.UserName -ne $ServiceAccount){throw 'Account mismatch or cancelled.'}
$createdTask=$false
$createdSite=$false
try {
    # Verify the Windows password and profile before creating installation folders.
    $probe=Start-Process -FilePath $ps -ArgumentList '-NoProfile -NonInteractive -Command "if (!$env:LOCALAPPDATA) {exit 1}"' -Credential $cred -WorkingDirectory "$env:SystemRoot\System32" -LoadUserProfile -WindowStyle Hidden -Wait -PassThru
    if($probe.ExitCode -ne 0){throw "Check logon permissions and the Windows profile for $ServiceAccount."}
    Set-GatepassFolder $program $sid
    # Verify the protected copy before extracting anything.
    $bundle=Join-Path $program 'release.zip'
    Copy-Item -LiteralPath $Package -Destination $bundle
    if((Get-FileHash $bundle -Algorithm SHA256).Hash -ne $sha){throw 'Release checksum mismatch.'}
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($bundle,$app)
    $env:Path=(Split-Path $node)+';'+$env:Path
    $iis=Join-Path $app 'iis'
    if($LanIP){Set-LanHostRule (Join-Path $iis 'web.config') $LanIP -HttpOnly:$AllowLanHttp}
    & icacls.exe $iis /grant '*S-1-5-32-568:(OI)(CI)RX' '*S-1-5-17:(OI)(CI)RX' | Out-Null
    if($LASTEXITCODE){throw 'Cannot grant IIS read access.'}
    Set-GatepassFolder $policy $sid
    $policyFile=Join-Path $policy 'policy.json'
    $options=@{trustGatepassCertificate=[bool]$TrustGatepassCertificate}
    if($LanIP){$options.lanIP=$LanIP}
    if($AllowLanHttp){$options.allowLanHttp=$true}
    $options | ConvertTo-Json | Set-Content -LiteralPath $policyFile -Encoding ASCII
    # This separate console must read the SQL secret under the exact task identity.
    $setup=Join-Path $app 'Configure-Sql.ps1'
    @'
$ErrorActionPreference='Stop'
try {
    $id=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if($id.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'The task account must not be an administrator.'}
    if(Test-Path "$env:LOCALAPPDATA\GatePass\gatepass_user.dpapi"){throw 'Existing SQL credential found. Use a new service account or review it manually.'}
    Set-Location $PSScriptRoot
    $env:GATEPASS_POLICY=Join-Path $env:ProgramData 'GatePass\policy.json'
    & .\scripts\save-gatepass-password.ps1
    $env:NODE_OPTIONS='--use-system-ca'
    & "$env:ProgramFiles\nodejs\node.exe" .\Check-Sql.mjs
    if($LASTEXITCODE){throw 'Node SQL trust or schema check failed.'}
    exit 0
}catch{
    Write-Host $_.Exception.Message -ForegroundColor Red
    [void](Read-Host 'Press Enter to close')
    exit 1
}
'@ | Set-Content $setup -Encoding UTF8
    @'
import {connect} from './scripts/gatepass-db.mjs';
import {policy} from './scripts/server.mjs';
const db=await connect({trustServerCertificate:policy().trustGatepassCertificate===true,lan:!!policy().lanIP});
try {
  await db.request().query("SELECT TOP (0) a.plant,r.enabled,g.enabled,p.auth_route FROM dbo.gate_accounts a CROSS JOIN dbo.authorization_rules r CROSS JOIN dbo.admin_access g CROSS JOIN dbo.routed_passes p CROSS JOIN dbo.security_events e");
} finally {await db.close()}
'@ | Set-Content (Join-Path $app 'Check-Sql.mjs') -Encoding UTF8
    Write-Host 'Enter the gatepass_user SQL password in the separate PowerShell window.'
    $child=Start-Process -FilePath $ps -ArgumentList ('-NoProfile -File "'+$setup+'"') -WorkingDirectory $app -Credential $cred -LoadUserProfile -WindowStyle Normal -PassThru -Wait
    if($child.ExitCode -ne 0){throw 'The Windows task identity could not configure SQL access.'}
    & (Join-Path $app 'Set-Access.ps1')
    $saved=Get-Content -LiteralPath $policyFile -Raw | ConvertFrom-Json
    if(!$saved.superadmin -or $saved.trustGatepassCertificate -isnot [bool] -or $saved.trustGatepassCertificate -ne [bool]$TrustGatepassCertificate){throw 'Access or TLS policy was not saved correctly.'}
    $launcher=Join-Path $app 'Run-Gatepass.ps1'
    @'
$ErrorActionPreference='Stop'
$env:NODE_OPTIONS='--use-system-ca'
& "$PSScriptRoot\Start-Gatepass.ps1"
exit $LASTEXITCODE
'@ | Set-Content $launcher -Encoding UTF8
    $action=New-ScheduledTaskAction -Execute $ps -Argument ('-NoProfile -NonInteractive -File "'+$launcher+'"') -WorkingDirectory $app
    $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $task -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Settings $settings -User $ServiceAccount -Password ($cred.GetNetworkCredential().Password) -RunLevel Limited | Out-Null
    $createdTask=$true
    Start-ScheduledTask -TaskName $task
    $ready=$false
    for($i=0;$i -lt 30;$i++){
        Start-Sleep -Seconds 2
        if(Test-GatepassBackend){$ready=$true;break}
    }
    if(!$ready){throw 'Gatepass startup failed. Check task history and batch logon rights.'}
    Backup-WebConfiguration -Name ('BeforeGatepass-'+(Get-Date -Format yyyyMMddHHmmss))
    Add-GatepassIisSite
    $createdSite=$true
    Start-Sleep -Seconds 3
    Test-GatepassSite
    New-NetFirewallRule -Name $fw -DisplayName "Gatepass $protocol from plant networks" -Direction Inbound -Protocol TCP -LocalPort $webPort -Profile Domain,Private -RemoteAddress $ranges.CIDR -Action Allow | Out-Null
    if($LanIP){Write-Host "LAN installation ready. Test $siteUrl/login from each plant."}
    else{Write-Host "Installed. Point internal DNS $dnsName to this server and test the login from each plant."}
} catch {
    if($createdSite){Stop-Website -Name $site -ErrorAction SilentlyContinue}
    if($createdTask){
        Disable-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue | Out-Null
        Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
    }
    Write-Warning 'Installation interrupted. Preserve the protected folders. See the recovery instructions before retrying.'
    throw
}finally{if($cred){$cred.Password.Dispose()}}
