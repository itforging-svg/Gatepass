# GatePass

GatePass tracks employee gate passes across multiple plants, from the initial request through approval, exit and return. Staff, department heads, gate teams and administrators use the same web application. SQL Server holds the shared records.

## How a pass moves through the plant

1. An employee submits a request, or an authorized coordinator submits it on someone’s behalf.
2. The head of department (HOD) reviews the request. A separate authorizer reviews it when the configured route requires a second decision.
3. The approved pass can be printed with a QR code. Gate staff record the exit and return for their plant.
4. Authorized users review movement history in the register. Administrators can investigate exceptions and audit corrections.

| Who | Where to start |
| --- | --- |
| Employees, coordinators and approvers | `/login` for requests and approvals |
| Gate staff | `/login` for the plant gate desk and movement register |
| Administrators | `/admin` for staff, plants, routing, access and reports |
| Superadmin | `/admin?section=gate-logins` to manage plant gate accounts |

## Run a local preview

Use Node.js 24 and npm from the repository root.

```powershell
npm ci --ignore-scripts
node scripts/build.mjs
node --test
node scripts/local.mjs
```

Open [the preview](http://127.0.0.1:8174/login). It uses an in-memory SQLite database with the plant list, and discards changes on restart. HRMS is disabled. Use synthetic records for testing.

For administrator access in the Windows preview, stop the preview with **Ctrl+C** and run the following once. Choose two different test passwords of 6 to 128 characters. The script stores password hashes outside the repository.

```powershell
$folder = Join-Path $env:LOCALAPPDATA 'GatePass'
$policy = Join-Path $folder 'preview-access.json'
if (Test-Path -LiteralPath $policy) { throw 'Preview access is already configured.' }
New-Item -ItemType Directory -Force -Path $folder | Out-Null
$admin = Read-Host 'Preview administrator password' -AsSecureString
$staff = Read-Host 'Preview staff starter password' -AsSecureString
try {
    $OutputEncoding = [Text.UTF8Encoding]::new($false)
    @([Net.NetworkCredential]::new('', $admin).Password
      [Net.NetworkCredential]::new('', $staff).Password) | node scripts/set-access.mjs $policy
    if ($LASTEXITCODE) { throw 'Could not configure preview access.' }
} finally {
    $admin.Dispose()
    $staff.Dispose()
}
node scripts/local.mjs
```

Sign in at [the preview admin page](http://127.0.0.1:8174/admin) as `cslsuperadmin`. **`Start-Gatepass-SQL.cmd` connects to the live database** and can trigger pass expiry. Use `scripts/local.mjs` for development.

## Direct Windows deployment

The [direct hosting kit](deploy/DIRECT-SETUP.txt) runs Node.js on TCP 8080. Windows Task Scheduler starts `GatepassDirect` at boot under Local Service. The app and Windows Firewall both restrict client access to approved plant networks. This deployment uses local sign-in, the existing Gatepass SQL database and no scheduled HRMS sync.

> **Network security**
>
> Direct hosting uses HTTP. Passwords, session cookies and employee data can be intercepted on the network. Use isolated, protected plant links or an encrypted VPN. Keep port 8080 off the public internet. For trusted HTTPS, follow the [IIS deployment guide](deploy/DEPLOY.md).

### Build the kit

1. On a Windows build machine, copy [deploy/lan.example.json](deploy/lan.example.json) to `deploy/lan.local.json` if the local file does not already exist. Set `appIP` and `sqlIP` to the two private IPv4 addresses for your site. Keep credentials out of this file. Git ignores it.
2. Run the following from the repository root. Pick a new output path outside the repository for each build.

```powershell
.\scripts\package-intranet.ps1 -Direct -Destination D:\Releases\GatepassDirect
```

The build runs the tests, restores production dependencies, audits them and simulates installation. It produces `GatepassDirect.zip` and `GatepassDirect.sha256.txt`. Without a local settings file, the package uses example addresses. Keep site-specific packages private.

### Install and verify

Use the [full installation and recovery guide](deploy/DIRECT-SETUP.txt) included in the ZIP with your site addresses. Confirm SQL access, back up the database and stop the previous application and sync tasks before cutover. Startup runs normal pass-expiry maintenance.

Verify the checksum and extract the outer ZIP to `C:\GatepassDirectKit` on the Windows application server. Leave `app.zip` intact. Use elevated 64-bit Windows PowerShell 5.1 with Node.js 24 x64 installed.

```powershell
Set-Location C:\GatepassDirectKit
.\Setup-Direct.ps1 -Mode Check
.\Setup-Direct.ps1 -Mode Install
.\Setup-Direct.ps1 -Mode Verify
```

Enter the approved source networks as IPv4 CIDRs and provide passwords only at the protected prompts. SQL certificate validation is enabled by default. **For an existing installation, use `Verify` and skip `Install`.**

- Test `http://<appIP>:8080/login` from each plant. Confirm an unapproved workstation cannot connect.
- Check approvals, QR printing, exit and return with an authorized test record. Repeat `Verify` after a planned reboot.
- Use `-Mode Stop` and `-Mode Start` for maintenance. Use `-Mode UpdateSql` while stopped to update the protected SQL credential after rotation.

## Guides and source

| Resource | Purpose |
| --- | --- |
| [Staff import](STAFF-IMPORT.md) | Excel and CSV formats, validation and activation |
| [HRMS integration](docs/HRMS.md) | Read-only employee source, mapping and sync review |
| [Intranet deployment](deploy/DEPLOY.md) | IIS, HTTPS, sign-in policy and database prerequisites |
| [Product roadmap](docs/Gatepass-Product-Roadmap.pdf) | Planned features and rollout checklist |
| [Application source](src/) | Browser interface, pass workflow and access checks |
| [Runtime and build scripts](scripts/) | Server, database adapters, authentication and packaging |
| [Tests](tests/) | Isolated workflow, access, browser and installer checks |

After editing the application source, run `node scripts/build.mjs` and `node --test`. The optional browser workflow test uses Playwright and Chrome. Run `node tests/authorization-browser.mjs --lan-http` to exercise the HTTP flow against a local fixture.
