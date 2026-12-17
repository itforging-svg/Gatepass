# Assemble a clean, reviewable intranet release without copying local credentials.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference='Stop'
$dst=[IO.Path]::GetFullPath($Destination)
$archive=$dst+'.zip'
if ((Test-Path -LiteralPath $dst) -or (Test-Path -LiteralPath $archive) -or (Test-Path -LiteralPath ($dst+'.sha256.txt'))) {
    throw 'Choose a new output directory. Existing releases are preserved.'
}
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    & node scripts/build.mjs
    if ($LASTEXITCODE) { throw 'Build failed.' }
    & node --test --test-reporter=spec
    if ($LASTEXITCODE) { throw 'Release tests failed.' }
    [void][IO.Directory]::CreateDirectory($dst)
    foreach ($name in @('DEPLOY.md','policy.example.json','Set-Access.ps1','Save-EntraSecret.ps1','Start-Gatepass.ps1','iis/web.config')) {
        $target=Join-Path $dst $name
        [void][IO.Directory]::CreateDirectory((Split-Path -Parent $target))
        Copy-Item -LiteralPath (Join-Path 'deploy' $name) -Destination $target
    }
    foreach ($name in @('package.json','package-lock.json','dist/server/index.js','scripts/identity.mjs','scripts/server.mjs',
        'scripts/set-access.mjs','scripts/intranet.mjs','scripts/gatepass-db.mjs','scripts/security-upgrade.sql','scripts/authorization-upgrade.sql','scripts/gate-access-upgrade.sql','scripts/hrms-active.sql',
        'scripts/hrms-sql.ps1','scripts/hrms.mjs','scripts/save-gatepass-password.ps1')) {
        $target=Join-Path $dst $name
        [void][IO.Directory]::CreateDirectory((Split-Path -Parent $target))
        Copy-Item -LiteralPath $name -Destination $target
    }
    Push-Location -LiteralPath $dst
    try {
        & npm ci --omit=dev --ignore-scripts --no-fund --no-audit
        if ($LASTEXITCODE) { throw 'Dependency restore failed.' }
        & npm audit --omit=dev --ignore-scripts --audit-level=moderate
        if ($LASTEXITCODE) { throw 'Review dependency audit before packaging.' }
        & node --input-type=module -e "import './scripts/server.mjs'"
        if ($LASTEXITCODE) { throw 'Release module verification failed.' }
    } finally { Pop-Location }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory($dst,$archive)
    (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash | Set-Content -LiteralPath ($dst+'.sha256.txt') -Encoding ascii
    Write-Output $archive
} finally { Pop-Location }
