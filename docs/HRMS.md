# Gatepass HRMS integration

[Open HRMS integration](http://127.0.0.1:8174/admin?section=hrms) and sign in as the administrator.
This connector runs on the local Windows Gatepass server. It uses the existing SQLite
database for Gatepass and the company SQL Server as a read-only employee source.

## Prepare the SQL Server view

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
  by the server. Admin configuration and the audit history reside in the local SQLite database.

## Maintenance

Run `node scripts/build.mjs`, `node --test tests/hrms.test.mjs` and `node scripts/local.mjs`
from the project root. Use Windows PowerShell 5.1 with the local script permitted and
the built-in .NET SQL client available. Back up SQLite before upgrades.
The local migration is `drizzle/0009_hrms.sql`. For a rollback, stop the app, restore the
pre-upgrade backup and previous code together. The alternative local down script
`docs/rollback-hrms.sql` drops HRMS settings, links and logs but retains employee and pass data.
It is for a DBA reverting to the previous code after taking a fresh backup.