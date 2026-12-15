-- DBA template only. Adapt the database, source, column and principal names
-- to the company schema. Run in the HRMS database after review.
-- Return a stable employee code and one row per employee, including leavers.
-- ReportingManagerCode must contain an employee code, not a display name.
-- Keep codes as text if they have leading zeros.
CREATE VIEW [dbo].[GatepassEmployeeDirectory]
AS
SELECT
    e.[EmpCode]        AS [EmployeeCode],
    e.[EmpName]        AS [EmployeeFullName],
    e.[BranchName]     AS [BranchName],
    e.[Department]     AS [Department],
    e.[ManagerEmpCode] AS [ReportingManagerCode],
    e.[IsActive]       AS [EmploymentStatus],
    e.[Designation]    AS [Designation],
    e.[JoiningDate]    AS [JoiningDate],
    e.[EnrollNo]       AS [EnrollNo],
    e.[Grade]          AS [Grade],
    e.[LeavingDate]    AS [LeavingDate]
FROM [dbo].[EmployeeMaster] AS e;
GO

-- Use an existing dedicated database user with no broad grants.
GRANT SELECT ON OBJECT::[dbo].[GatepassEmployeeDirectory] TO [GatepassReader];
GO