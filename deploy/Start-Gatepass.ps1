[CmdletBinding()]
param([switch]$EnableScheduler)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$env:GATEPASS_POLICY=Join-Path $env:ProgramData 'GatePass\policy.json'
$env:GATEPASS_SCHEDULER=if($EnableScheduler){'1'}else{'0'}
$secretPath=Join-Path $env:LOCALAPPDATA 'GatePass\entra.dpapi'
$node=Join-Path $env:ProgramFiles 'nodejs\node.exe'
if (-not (Test-Path -LiteralPath $env:GATEPASS_POLICY)) { throw 'Install the protected GatePass policy before startup.' }
if (-not (Test-Path -LiteralPath "$env:LOCALAPPDATA\GatePass\gatepass_user.dpapi")) { throw 'Save the SQL credential as the service identity.' }
$policy = Get-Content -Raw -LiteralPath $env:GATEPASS_POLICY | ConvertFrom-Json
if (-not $policy.superadmin -and -not (Test-Path -LiteralPath $secretPath)) { throw 'Configure administrator sign-in first.' }
if (-not (Test-Path -LiteralPath $node)) { throw 'Install Node.js 24 in Program Files.' }
$secret=$null
try {
    if (Test-Path -LiteralPath $secretPath) {
        $secret=Get-Content -LiteralPath $secretPath | ConvertTo-SecureString
        $env:GATEPASS_ENTRA_SECRET=[Net.NetworkCredential]::new('',$secret).Password
    }
    & $node .\scripts\intranet.mjs
    $code=$LASTEXITCODE
} finally {
    Remove-Item -LiteralPath Env:GATEPASS_ENTRA_SECRET -ErrorAction SilentlyContinue
    if ($secret) { $secret.Dispose() }
}
exit $code
