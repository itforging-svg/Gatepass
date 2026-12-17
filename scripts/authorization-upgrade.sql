-- Apply in Gatepass as one transaction, splitting batches at GO.
IF DB_NAME()<>'Gatepass' THROW 51000,'Choose the Gatepass database.',1;
IF OBJECT_ID('dbo.authorization_rules','U') IS NULL
 CREATE TABLE dbo.authorization_rules(scope_key nvarchar(320) PRIMARY KEY,rule_json nvarchar(max) NOT NULL CHECK(ISJSON(rule_json)=1));
GO
CREATE OR ALTER VIEW dbo.staff_routes AS
SELECT m.email, m.uid, m.person_id, m.employee_code, m.name, m.plant, m.department, m.role, m.shop_floor,
  COALESCE(m.approvers,
    CASE WHEN h.active=1 AND h.manager_email<>m.email AND EXISTS (
      SELECT 1 FROM hrms_members boss JOIN plant_names bp ON boss.plant=bp.plant
      WHERE boss.email=h.manager_email AND boss.enabled=1 AND COALESCE(boss.hr_active,1)=1
        AND bp.enabled=1 AND (boss.role='HOD' OR boss.reports=1)
    ) THEN N'["'+STRING_ESCAPE(h.manager_email,'json')+N'"]' END,NULLIF(d.approvers,'[]'),
    CASE WHEN d.hod_email IS NOT NULL THEN N'["'+STRING_ESCAPE(d.hod_email,'json')+N'"]'
         WHEN fallback.rule_json IS NOT NULL THEN fallback.rule_json
         WHEN d.plant IS NOT NULL THEN '[]'
         WHEN h.email IS NOT NULL THEN '[]' END
  ) AS route
FROM members m
LEFT JOIN hrms_links h ON h.email=m.email
LEFT JOIN authorization_rules fallback ON fallback.scope_key='fallback:' + CONVERT(nvarchar(12),m.plant)
LEFT JOIN departments d ON d.plant=m.plant AND d.name=m.department
WHERE m.enabled=1;

GO

CREATE OR ALTER VIEW dbo.routed_passes AS
SELECT p.*,COALESCE(personal.rule_json,dept.rule_json,site.rule_json) AS auth_route,
  COALESCE(m.approvers,
    CASE WHEN h.active=1 AND h.manager_email<>m.email AND EXISTS (
      SELECT 1 FROM hrms_members boss JOIN plant_names bp ON boss.plant=bp.plant
      WHERE boss.email=h.manager_email AND boss.enabled=1 AND COALESCE(boss.hr_active,1)=1
        AND bp.enabled=1 AND (boss.role='HOD' OR boss.reports=1)
    ) THEN N'["'+STRING_ESCAPE(h.manager_email,'json')+N'"]' END,NULLIF(d.approvers,'[]'),
    CASE WHEN d.hod_email IS NOT NULL THEN N'["'+STRING_ESCAPE(d.hod_email,'json')+N'"]'
         WHEN fallback.rule_json IS NOT NULL THEN fallback.rule_json
         WHEN d.plant IS NOT NULL THEN '[]'
         WHEN h.email IS NOT NULL THEN '[]' END
  ) AS route
FROM passes p
LEFT JOIN members m ON COALESCE(m.person_id,m.uid,'roster:' + m.email)=p.uid
  AND m.plant=p.plant AND m.department=p.department
LEFT JOIN hrms_links h ON h.email=m.email
LEFT JOIN authorization_rules personal ON personal.scope_key='employee:' + m.email
LEFT JOIN authorization_rules dept ON dept.scope_key='department:' + CONVERT(nvarchar(12),p.plant) + ':' + LOWER(p.department)
LEFT JOIN authorization_rules site ON site.scope_key='plant:' + CONVERT(nvarchar(12),p.plant)
LEFT JOIN authorization_rules fallback ON fallback.scope_key='fallback:' + CONVERT(nvarchar(12),p.plant)
LEFT JOIN departments d ON d.plant=p.plant AND d.name=p.department;
