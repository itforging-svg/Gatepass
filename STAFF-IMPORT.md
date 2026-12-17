# Plant staff import

In Admin, open Users & workers, choose an active plant and select Bulk upload.
Choose Excel template or CSV template. Fill the first data row and add one row per person.
Use the first visible worksheet and paste values in place of formulas. Limit each upload
to 500 people. XLSX files can be up to 2 MB, with up to 256 KB of converted CSV data.
CSV files must be comma-separated UTF-8, up to 256 KB.

| Column | What to enter |
| --- | --- |
| Employee Code | Up to 40 letters, digits, underscores or hyphens. This becomes the employee login ID. |
| Employee Full Name | Up to 120 characters. |
| Branch Name | Use the selected plant name or CH code. FORGING and CH11 both match Forging. |
| Department | Up to 80 characters. Match the department name used for approvals. |
| Designation | Optional job title up to 120 characters. |
| Joining Date | Optional Excel date, DD-MM-YYYY or YYYY-MM-DD. |
| Enroll No | Optional text up to 40 characters. Format as text to keep leading zeros. |
| Role | Employee, Coordinator, HOD, Gate or Worker. A Worker has no login. |

The eight headings are required. Grade is accepted as an optional extra column.
You can also add Shop Floor (Yes or No) and HOD IDs (for example H001;H002).
Leave HOD IDs blank to use department approvals. The older Plant Code, Employee ID,
Full Name, Department and Role layout remains supported.

HODs may be active in another plant or included in the same file in any order.
Imported logins start without credentials. Verify each employee and use Manage to issue an
individual 15-minute activation code. The employee sets a personal password using Activate account
or reset password. Keep passwords and activation codes out of the file.

Select Preview upload. If any row fails, download the error report and correct the original file.
Review the destination and login counts, then select Import. Keep the dialog open while the
app saves the verified rows. Check Recent uploads for the last three successful imports at this plant.

## Import safeguards

Only administrators can preview or confirm. The server checks the selected plant, header,
row limits, role rules, employee IDs and HOD assignments. Existing logins and assignments
are never overwritten or reactivated. Use Manage for an individual change.

The browser uses the bundled fflate library for Excel files. It sends only the
selected sheet's values to the existing CSV validator. The server processes one bounded CSV per request. Preview collects row errors without writes.
Confirmation checks the preview signature, rechecks the selected plant and verifies
assignments. One import runs per plant at a time in the local process. An atomic database batch
writes all assignments and the audit record together. A failed batch rolls back both.
The audit records include the administrator, plant, time, counts and assigned roles. Uploaded files are not retained.
Progress and completion are shown in the app. No external notification service is used.
