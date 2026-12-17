SELECT
 LTRIM(RTRIM(e.Alpha_Emp_Code)) AS EmployeeCode,
 e.Emp_Full_Name AS EmployeeFullName,
 CONCAT(e.Cmp_ID,'/',COALESCE(CONVERT(varchar(40),e.Branch_ID),'?'),' ',COALESCE(NULLIF(LTRIM(RTRIM(b.Branch_Name)),''),'Unnamed')) AS BranchName,
 d.Dept_Name AS Department,
 j.Desig_Name AS Designation,
 CAST(e.Date_Of_Join AS date) AS JoiningDate,
 CONVERT(varchar(40),e.Enroll_No) AS EnrollNo,
 g.Grd_Name AS Grade,
 CASE WHEN m.Emp_ID<>e.Emp_ID AND m.Emp_Left='N' AND (m.Emp_Left_Date IS NULL OR m.Emp_Left_Date>=DATEADD(day,1,@today)) THEN LTRIM(RTRIM(m.Alpha_Emp_Code)) END AS ReportingManagerCode,
 CASE WHEN e.Emp_Left='Y' OR e.Emp_Left_Date < DATEADD(day,1,@today) THEN 'Inactive'
      WHEN e.Emp_Left='N' THEN 'Active' ELSE 'Unknown' END AS EmploymentStatus,
 CAST(e.Emp_Left_Date AS date) AS LeavingDate
FROM dbo.T0080_EMP_MASTER e
LEFT JOIN dbo.T0030_BRANCH_MASTER b ON b.Cmp_ID=e.Cmp_ID AND b.Branch_ID=e.Branch_ID
LEFT JOIN dbo.T0040_DEPARTMENT_MASTER d ON d.Cmp_Id=e.Cmp_ID AND d.Dept_Id=e.Dept_ID
LEFT JOIN dbo.T0040_DESIGNATION_MASTER j ON j.Cmp_ID=e.Cmp_ID AND j.Desig_ID=e.Desig_Id
LEFT JOIN dbo.T0040_GRADE_MASTER g ON g.Cmp_ID=e.Cmp_ID AND g.Grd_ID=e.Grd_ID
OUTER APPLY (
 SELECT TOP (1) x.R_Emp_ID FROM dbo.T0090_EMP_REPORTING_DETAIL x
 WHERE x.Cmp_ID=e.Cmp_ID AND x.Emp_ID=e.Emp_ID AND x.Reporting_Method='Direct' AND x.Effect_Date<=GETDATE()
 ORDER BY x.Effect_Date DESC,x.Row_ID DESC
) r
LEFT JOIN dbo.T0080_EMP_MASTER m ON m.Cmp_ID=e.Cmp_ID AND m.Emp_ID=r.R_Emp_ID
WHERE (e.Emp_Left='N' AND (e.Emp_Left_Date IS NULL OR e.Emp_Left_Date>=DATEADD(day,1,@today)))
   OR EXISTS (SELECT 1 FROM OPENJSON(@linked) WITH (code nvarchar(80) '$') l
              WHERE l.code COLLATE DATABASE_DEFAULT=LTRIM(RTRIM(e.Alpha_Emp_Code)))
