# Gatepass HRMS integration

[Open HRMS integration](http://127.0.0.1:8174/admin?section=hrms) and sign in as the administrator.
This connector runs on the local Windows Gatepass server. The application writes to the separate
`Gatepass` database on `VM-CSLHR.CSL.COM`. The HRMS database supplies read-only employee data.

## All active employees across plants

Test the connection, choose **HRMS.All active employees (all plants)** and load columns.
This option runs [a fixed SELECT](../scripts/hrms-active.sql) with read access to the listed tables.
It uses the employee master branch and department and latest effective Direct manager.
It includes every company with Emp_Left N and no past or current leaving date.
Match each company/branch to a plant, preview and review warnings before confirming.
New branches need mapping. Duplicate active codes block the sync. Missing departments
retain the existing department or use Unassigned. Review missing managers and disabled plants.
This source omits leavers. Review missing accounts and disable departures separately.

## Alternative employee view

Ask the DBA for a dedicated view with one row per employee and a login with SELECT
access to that view only. See [the example SQL](HRMS-view-template.sql). Source names
are examples. The application cannot create or change objects in HRMS through this screen.
Use a DNS host name that matches the trusted SQL Server certificate, the TCP port and database.
For named instances use the host and the instance's actual TCP port.

| Required field | Meaning |
| --- | --- |
| Employee code | Stable unique ID across plants, up to 40 letters, digits, hyphens or underscores |
| Employee full name | Staff name, up to 120 characters |
| Branch | Plant name or CH code. Alternate names can be mapped to an existing plant. |
| Department | Department name, up to 80 characters |
| Manager employee code | Direct supervisor's employee code. Leave the value empty for a top-level manager. |
| Employment status | Choose distinct active and inactive values in the mapping screen. |

Designation, joining date, enrolment number, grade and leaving date are optional.
Keep identifiers as text to preserve zeros. Use typed SQL dates, ISO dates or DD-MM-YYYY.
An empty optional mapping preserves the existing local value. A mapped blank clears it.
Include inactive employees in the view. A missing row alone never disables an account.
Limit the view to 25,000 rows and keep each selected value under 1,025 characters.

## Configure and operate

Keep **Trust server certificate** off for normal use. Turning it on retains encryption
but skips server identity checks. Use it only for temporary testing. Changing this
setting requires re-entering the SQL password. Save & sync persists the choice for
manual and scheduled runs. To restore verification, edit the connection, clear the
checkbox, test, preview and save again.

1. Select Windows authentication to use the Windows account running the local Node process.
   For SQL authentication enter the dedicated login and password in the admin form.
   The app protects saved SQL passwords with Windows DPAPI for the current Windows account.
   If the server or account changes, enter the password again. Never send it in chat.
2. Select **Test connection**, choose the employee view and select **Load columns**.
   The application checks the selected view and its columns before reading mapped data.
3. Review all suggested mappings, status values and branch aliases. **Preview sync** shows
   counts, up to 100 changed employees and up to 500 entries per issue list. Correct any
   blocking errors first. A preview expires after ten minutes.
4. **Save & sync** applies the preview and saves the connection in one transaction.
   New accounts use Gatepass's current temporary password and first-login password change.
   Protect access to the local app during enrolment. A shared initial password lets anyone
   who knows an unused ID claim that account. Use individual onboarding credentials before wider rollout.
5. **Sync now** applies a fresh read immediately. To schedule ongoing syncs, turn on
   **Automatic sync**, choose the interval and save. Automatic sync starts off. The default
   interval is 15 minutes. The server checks for due work every 30 seconds while running
   and resumes overdue work on startup. Review the last ten runs in **Sync history**.
   Large first imports may take several minutes to prepare individual credentials.

## Rules

- Employee code matches existing staff or worker records. Worker-only records stay login-free.
  Existing passwords, roles, coordinator flags, manual approvals and pass records are retained.
- Personal approval order takes priority over configured department order, then the HRMS
  manager. An explicitly empty department order means admin only. Without a valid manager,
  a linked employee defaults to admin approval. Managers can approve assigned passes across plants.
  Gate staff and roster-only workers cannot act as reporting managers.
- A mapped inactive value or leaving date on or before today in IST disables access.
  Previously disabled accounts remain disabled on rehire until the admin reactivates them.
  Missing rows remain unchanged and appear in review notes. Profiles at paused plants are
  skipped, but inactive statuses still disable existing accounts.
- Read errors, duplicate codes, unrecognised statuses, stale previews and failed writes leave the
  last committed roster intact. Review failures before retrying. No HRMS password is sent to the browser
  by the server. Admin configuration and the audit history reside in the Gatepass SQL Server database.

## Maintenance

Run from the project directory using Node 24 and Windows PowerShell under the Windows
account that saved the credentials. Run `npm ci` for a fresh checkout. The server reads
`%LOCALAPPDATA%\GatePass\gatepass_user.dpapi` for the application SQL login.
After a DBA rotates that password, run `./scripts/save-gatepass-password.ps1` under
the same account and restart Gatepass. That script checks the login before saving.

```powershell
node scripts/build.mjs
node --test tests/hrms.test.mjs
node scripts/local.mjs
```

The current server has an untrusted certificate. The temporary exception used during
cutover is `$env:GATEPASS_TRUST_CERTIFICATE='1'` in the startup shell before running Node,
or `-TrustServerCertificate` on the credential script. This skips server certificate
verification. Remove the exception once Windows trusts the SQL Server certificate.

Back up the Gatepass SQL database before upgrades. The old local SQLite file only
contains data up to cutover. The SQLite rollback scripts do not apply to SQL Server.
`scripts/migrate-gatepass.mjs` is for one-time import into an empty database with
the previous app stopped. By default it checks the copy and runs transaction tests
before rolling back. Passing `--commit` copies and verifies the records permanently.
Never rerun this import as a startup step.