# GatePass intranet deployment

The repository uses example LAN addresses. For the direct kit, copy `deploy/lan.example.json` to `deploy/lan.local.json` once and set both addresses privately before building. Follow the [build instructions](../README.md#build-the-kit). The IIS wrapper scripts are release-specific templates. Use matching addresses, package names and checksums for your deployment.

For direct Node.js hosting on 10.42.30.10 without IIS or a named service account, see [DIRECT-SETUP.txt](DIRECT-SETUP.txt). Build that separate HTTP kit from the project root with `.\scripts\package-intranet.ps1 -Direct -Destination D:\Releases\GatepassDirect`. Use a new destination outside the source tree. Distribute the outer ZIP with its checksum. The build inserts the inner ZIP checksum into the installer. Use the packaged script on the application server.

Optional HTTP kit only. Setup-HTTP.ps1 explicitly enables browser traffic over port 8080 for the private LAN IP. Its IIS binding, Host rule, browser origin and firewall port must match. Read HTTP-SETUP.txt for this deployment instead of the HTTPS instructions below. Browser passwords, session IDs and data are exposed to interception. Keep access restricted to approved plant networks. SQL encryption is independent.

For standalone LAN setup use the hosting kit's LAN instructions. A private IPv4 lanIP in the policy selects HTTPS by IP and SQL at 10.42.0.20. The LAN installer binds IIS to this IP without SNI, uses a local task account and configures the matching Host rule. Skip the DNS, domain account and Entra steps in that mode.

This release changes sign-in, activation, approvals and the database schema. Stage it with synthetic records before scheduling cutover. Keep the existing production instance unchanged until the checks below pass. The local development launcher uses an empty, temporary SQLite database and has no live SQL or HRMS connection.

## Shared gate accounts

Sign in as cslsuperadmin and open Gate logins from the sidebar or /admin?section=gate-logins. Choose Set up gate login on each active plant and generate its password. Copy it once and distribute privately. Gate login also lets you reset the password or disable the account. Both invalidate existing sessions. Disabling a plant blocks its shared login. Each plant has a separate salted scrypt verifier.

Use the staff page with admin_ch11 for CH11, admin_ch12 for CH12 and the same pattern for other plants. Gate desk handles exits and returns. Register and print are restricted to the same plant. The timeline identifies the shared ID. Use named gate staff for individual accountability.

Revoked grants, inherited overrides, disabled gate logins and merged plants are retained as inactive records. Re-enabling a credential issues a new password. Deleted passes retain their timeline and can be restored.

## Approval routing

For an existing Gatepass database, apply scripts/authorization-upgrade.sql followed by scripts/gate-access-upgrade.sql before starting the updated service. Use a transaction spanning its GO batches. This creates authorization_rules and replaces the two route views. Fresh databases use the updated schema. Review the plant settings on each installation. Live routing assignments are database records.

HOD priority is individual order, active HRMS reporting manager, department order, then plant fallback. The authorization stage is independent, with employee settings overriding department settings and then plant settings. Inherit removes an override. Not required disables authorization at that scope. Configure these in Plants → Approvals, Departments & HODs → Assign HOD and Users & workers → Manage.

Approval rules affect pending and new requests. HOD approval and authorization require separate decisions. A person assigned to both stages can act twice. Neither the requester nor the pass holder may approve their own pass. Superadmin can cover HOD decisions. Only cslsuperadmin may then authorize on behalf of all remaining authorizers with a separate reason. An employee selected for authorization sees the assigned decision in Approvals without needing an HOD role.

## Operator access and recovery

In **Users & workers → Manage**, the original cslsuperadmin account can grant or revoke the additional Superadmin role for an active employee. Save a new employee first. Give the generated password privately to the intended user. It appears once. The employee uses their employee code on Admin login and keeps their normal staff login. Revoke the grant and grant again to replace the administrator password. A staff password reset does not change this credential.

Each grant stores a separate random salt and scrypt verifier in admin_access. Personal staff credentials use salted scrypt in members.password_hash. An empty staff credential uses the shared default only when configured. The shared default and original Superadmin verifiers are in the protected policy file. Do not commit that file. Windows DPAPI protects SQL service credentials.

Use **Deleted passes** to review the deletion and enter a reason for restoring the prior status. Past approvals expire on restoration. An open exit cannot be restored when another exit is open for the same employee. Grant, revoke, and restore operations are audited.

The workspace checks for updates every 15 seconds while visible, pausing during dialogs and HRMS configuration. Polling does not renew sessions. Set idleMinutes in the protected policy to an integer from 1 to 60 and restart to change the 15-minute default. The maximum session lifetime is one hour for administrators and eight hours for staff.

## 1. Prepare the service

1. Back up GatePass SQL Server and IIS. Record the previous application version and scheduler state. Keep the package private. Verify its SHA-256 against the release checksum received through a trusted channel.
2. Use a dedicated non-administrator Windows account with a loaded profile. Install Node.js 24 x64 in Program Files and retain Windows PowerShell. Extract into a new directory. Only IT administrators should modify the program and policy files. Grant the service identity read and execute access.
3. Install trusted HTTPS and SQL certificates matching their DNS names. Install the issuing CA chain. For a temporary exception, pass -TrustGatepassCertificate to the hosting installer in Install mode. Only the Gatepass connection to VM-CSLHR.CSL.COM skips certificate validation. Encryption remains on, but a server impersonating SQL Server could intercept data and credentials. HTTPS and HRMS are unaffected. After fixing trust, set trustGatepassCertificate to false in the protected policy, restart the task and run Verify.
4. Stop old application instances and tasks before changing production credentials or data. In each environment, have the DBA apply `scripts/security-upgrade.sql` to the existing Gatepass database. The script adds the security event table and restricts modification by the application principal. Check the database principal name and grants. Do not grant the runtime account database ownership, schema alteration, event deletion or event updates. Do not run the legacy full migration for this upgrade.
5. Ask the DBA to rotate the previously shared application SQL password. Record date, operator and rotation ticket outside the package. Under the task identity, run `.\scripts\save-gatepass-password.ps1` and enter the new value at the protected prompt. Use the separate HRMS reader only for SELECT on approved tables or a dedicated view. Check effective database permissions.

## 2. Configure identity and HRMS policy

For standalone login, restrict the GatePass policy directory to administrators and the service identity before running the packaged `Set-Access.ps1`. Enter two different passwords at its protected prompts. This writes salted hashes for `cslsuperadmin` and the staff starter password, preserving existing policy fields. Never copy preview credentials to a production server. The standalone administrator has full access including movement corrections without Entra MFA. Remove the `superadmin` key to revoke standalone access and the `starter` key to require individual activation. Restart after changing sign-in methods. Keep HRMS settings in the same policy.

A shared starter allows anyone who knows a staff ID and the starter to claim an unactivated account, including an HOD or Gate login. Prefer individual activation for live staff. Existing passwords and pending resets take priority. Enabled logins with no credential, including reactivated logins, can keep the default password or use **Change password** after signing in. Workers without login access remain excluded.

For optional Microsoft sign-in, register a **single-tenant Web app** in Microsoft Entra with the exact redirect URI `https://gatepass.csl.com/auth/callback`. Require user assignment and assign only designated administrators. Enable the `acrs` optional ID token claim. Publish an authentication context and enforce an enabled Conditional Access policy requiring MFA for it. Verify the policy applies to each assigned administrator. A context ID by itself does not prove that the tenant requires MFA. See [Microsoft authentication context guidance](https://learn.microsoft.com/en-us/entra/identity-platform/developer-guide-conditional-access-authentication-context).

Use `Save-EntraSecret.ps1` as the service identity to protect the Entra client secret with Windows DPAPI. Use a separate application registration and credentials for development. Keep secrets out of the policy, logs, task arguments and source control.

IT should copy `policy.example.json` to `%ProgramData%\GatePass\policy.json`, replace all placeholders and restrict writes to IT administrators. Grant the service identity read access only. Use lowercase GUIDs.

| Setting | Meaning |
| --- | --- |
| tenant and client | Tenant ID and web application client ID |
| context | The MFA authentication context ID, for example c1 |
| admins | Individual administrator object IDs from that tenant |
| correctors | Subset of administrators authorized to correct documented movement times. An empty list disables corrections. |
| hrms | Exact approved SQL server DNS name, numeric port, database and authentication type. Include the specific reader username for sql. For windows, omit username and restrict the Windows task identity. An empty list blocks all connections. |

Remove departing administrators from this file as well as Entra. GatePass rechecks the local grant on each request. Restart after any tenant, application or credential change. Record policy edits through IT change control. Administrator sessions end at token expiry or one hour, whichever comes first. Staff sessions last at most eight hours. Both expire after 15 minutes of inactivity. Enforce device auto-lock and sign out during handover.

## 3. Publish through IIS

Use a separate IIS site bound only to HTTPS on port 443 for gatepass.csl.com. Configure the certificate and SNI if sharing the binding. Point the site at the packaged `iis` folder only. Enable IIS URL Rewrite and ARR proxying. Preserve the Origin header, query string and Set-Cookie headers. Avoid logging authentication callback query strings or cookies. Limit access to approved plant networks, including IPv6. Keep backend port 8174 on loopback. The service needs outbound access to the tenant sign-in service and approved SQL destinations. Restrict outbound SQL access at the network boundary too.

Run `.\Start-Gatepass.ps1` as the task identity with scheduling off. The startup checks for the event table. A manual sync still writes to the configured database. Configure a single Windows scheduled task at startup, with a loaded user profile, no overlapping instances and a working directory pointing to the release folder. Use `-NoProfile -NonInteractive -File "C:\Apps\Gatepass\Start-Gatepass.ps1"` with the actual installation path. Add `-EnableScheduler` only after verifying the employee source. Only one instance should run scheduled jobs.

## 4. Validate and release

- Verify the configured administrator login. For Entra, confirm a named operator with MFA can sign in. Check an unassigned operator is denied, remove a test grant and confirm access ends on the next request. Check sign-out and an idle desk with refresh running.
- Review existing accounts with HR. Personal passwords allow 6–128 characters, including digits alone. For activation or reset, verify identity, select **Manage → Issue activation code** and hand the code privately to the employee. The code replaces the previous credential immediately, expires after 15 minutes and works once. Share the separate `/login?activate=1` link privately with the code.
- Configure the approved HRMS connection, preview **Active employees and linked departures** and verify branch mappings, departures and duplicates. Use a view including inactive records for custom mappings. Confirm HR owns missing records and transfer reviews before the next shift. Review failed jobs and warning counts. A missing row alone does not prove departure. Verify deactivation and session termination in a controlled test and reconcile any pre-existing departures manually.
- Review departments and personal approval routes before cutover. Resolve empty mappings. Ordered routes require all assigned HODs and OR groups require one eligible HOD. Entra administrators can review requests. The separate `cslsuperadmin` login can submit for an employee, approve all remaining HOD steps in one recorded decision, record gate movements and soft-delete passes across plants. Approval and deletion require a reason. Deleted passes retain their history in the database and are excluded from registers and exports. Deleting an open exit removes it from the active gate list. Confirm the required signatories with Operations. Review existing pending and approved passes from the previous release.
- Exercise simultaneous gate actions in staging with the native SQL Server driver. Confirm a single exit and return, expiry history and restricted register exports. Review `dbo.security_events` for operator IDs, grants, exports, corrections and HRMS changes. Restrict event readers and maintain a protected copy. Agree with HR on record retention and removal of downloaded files from shared desks.
- Check the first scheduled sync and reconcile the Out list at handover. If cutover fails, stop the task and restrict IIS access. Follow the approved paper fallback, preserve all new movement and audit records and reconcile before resuming. Earlier packages use retired authentication controls. Keep them offline pending a reviewed recovery decision.
