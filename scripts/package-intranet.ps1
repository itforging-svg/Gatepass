# Assemble a clean, reviewable intranet release without copying local credentials.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Destination,[switch]$Direct)
$ErrorActionPreference='Stop'
# Replace only the two example addresses in deployment files. Never package the local JSON.
function Expand-GatepassSite([string]$Text){
    return $Text.Replace($example.appIP,'__APP_IP__').Replace($example.sqlIP,'__SQL_IP__').Replace('__APP_IP__',$site.appIP).Replace('__SQL_IP__',$site.sqlIP)
}
function Copy-GatepassTemplate([string]$Source,[string]$Target){
    $text=[IO.File]::ReadAllText((Resolve-Path -LiteralPath $Source).Path)
    [IO.File]::WriteAllText($Target,(Expand-GatepassSite $text),[Text.UTF8Encoding]::new($false))
}
$dst=[IO.Path]::GetFullPath($Destination)
$archive=$dst+'.zip'
$runtime=if($Direct){$dst+'-runtime'}else{$dst}
if($Direct -and (Test-Path -LiteralPath $runtime)){throw 'Choose an unused runtime directory.'}
if ((Test-Path -LiteralPath $dst) -or (Test-Path -LiteralPath $archive) -or (Test-Path -LiteralPath ($dst+'.sha256.txt'))) {
    throw 'Choose a new output directory. Existing releases are preserved.'
}
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    $example=Get-Content -Raw -LiteralPath 'deploy/lan.example.json' | ConvertFrom-Json
    $site=$example
    if(Test-Path -LiteralPath 'deploy/lan.local.json'){
        $site=Get-Content -Raw -LiteralPath 'deploy/lan.local.json' | ConvertFrom-Json
    }elseif($Direct){
        Write-Warning 'Building with example addresses. Set deploy/lan.local.json before deploying.'
    }
    foreach($value in @($site.appIP,$site.sqlIP)){
        $addr=$null
        if($value -isnot [string] -or ![ipaddress]::TryParse($value,[ref]$addr) -or $addr.ToString() -cne $value -or
            $value -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)'){
            throw 'Use private IPv4 addresses for appIP and sqlIP in deploy/lan.local.json.'
        }
    }
    if($site.appIP -eq $site.sqlIP){throw 'Use separate application and SQL hosts.'}
    & node scripts/build.mjs
    if ($LASTEXITCODE) { throw 'Build failed.' }
    & node --test --test-reporter=spec
    if ($LASTEXITCODE) { throw 'Release tests failed.' }
    [void][IO.Directory]::CreateDirectory($runtime)
    $deployment=@('Set-Access.ps1')
    $files=@('package.json','package-lock.json','dist/server/index.js','scripts/identity.mjs','scripts/server.mjs',
        'scripts/set-access.mjs','scripts/gatepass-db.mjs','scripts/hrms-active.sql','scripts/hrms-sql.ps1','scripts/hrms.mjs')
    if($Direct){
        $files+='scripts/direct.mjs'
    }else{
        $deployment+=@('DEPLOY.md','policy.example.json','Save-EntraSecret.ps1','Start-Gatepass.ps1','iis/web.config')
        $files+=@('scripts/intranet.mjs','scripts/security-upgrade.sql','scripts/authorization-upgrade.sql',
            'scripts/gate-access-upgrade.sql','scripts/save-gatepass-password.ps1')
    }
    foreach ($name in $deployment) {
        $target=Join-Path $runtime $name
        [void][IO.Directory]::CreateDirectory((Split-Path -Parent $target))
        if($name -eq 'DEPLOY.md'){Copy-GatepassTemplate (Join-Path 'deploy' $name) $target}
        else{Copy-Item -LiteralPath (Join-Path 'deploy' $name) -Destination $target}
    }
    foreach ($name in $files) {
        $target=Join-Path $runtime $name
        [void][IO.Directory]::CreateDirectory((Split-Path -Parent $target))
        if($name -in 'scripts/direct.mjs','scripts/gatepass-db.mjs','scripts/save-gatepass-password.ps1'){
            Copy-GatepassTemplate $name $target
        }else{Copy-Item -LiteralPath $name -Destination $target}
    }
    Push-Location -LiteralPath $runtime
    try {
        & npm ci --omit=dev --ignore-scripts --no-fund --no-audit
        if ($LASTEXITCODE) { throw 'Dependency restore failed.' }
        & npm audit --omit=dev --ignore-scripts --audit-level=moderate
        if ($LASTEXITCODE) { throw 'Review dependency audit before packaging.' }
        & node --input-type=module -e "import './scripts/server.mjs'"
        if ($LASTEXITCODE) { throw 'Release module verification failed.' }
    } finally { Pop-Location }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if($Direct){
        [void][IO.Directory]::CreateDirectory($dst)
        $payload=Join-Path $dst 'app.zip'
        [IO.Compression.ZipFile]::CreateFromDirectory($runtime,$payload)
        $hash=(Get-FileHash -LiteralPath $payload -Algorithm SHA256).Hash
        (Expand-GatepassSite (Get-Content -Raw -LiteralPath 'deploy/Setup-Direct.ps1')).Replace('__APP_SHA256__',$hash) |
            Set-Content -LiteralPath (Join-Path $dst 'Setup-Direct.ps1') -Encoding UTF8
        Copy-GatepassTemplate 'deploy/DIRECT-SETUP.txt' (Join-Path $dst 'DIRECT-SETUP.txt')
        & powershell.exe -NoProfile -NonInteractive -File .\tests\direct-installer.ps1 -Kit $dst
        if($LASTEXITCODE){throw 'Direct installer checks failed.'}
    }
    [IO.Compression.ZipFile]::CreateFromDirectory($dst,$archive)
    (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash | Set-Content -LiteralPath ($dst+'.sha256.txt') -Encoding ascii
    Write-Output $archive
} finally { Pop-Location }
