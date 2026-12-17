-- Apply after authorization-upgrade.sql in one transaction, splitting at GO.
IF DB_NAME()<>'Gatepass' THROW 51000,'Choose the Gatepass database.',1;
IF OBJECT_ID('dbo.gate_accounts','U') IS NULL
 CREATE TABLE dbo.gate_accounts(plant int PRIMARY KEY REFERENCES dbo.plant_names(plant),password_hash nvarchar(200) NULL,enabled int NOT NULL DEFAULT 0);
IF COL_LENGTH('dbo.admin_access','enabled') IS NULL ALTER TABLE dbo.admin_access ADD enabled int NOT NULL DEFAULT 1;
IF COL_LENGTH('dbo.authorization_rules','enabled') IS NULL ALTER TABLE dbo.authorization_rules ADD enabled int NOT NULL DEFAULT 1;
GO
INSERT INTO dbo.gate_accounts(plant) SELECT plant FROM dbo.plant_names p WHERE NOT EXISTS (SELECT 1 FROM dbo.gate_accounts g WHERE g.plant=p.plant);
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
LEFT JOIN authorization_rules fallback ON fallback.enabled=1 AND fallback.scope_key='fallback:' + CONVERT(nvarchar(12),m.plant)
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
LEFT JOIN authorization_rules personal ON personal.enabled=1 AND personal.scope_key='employee:' + m.email
LEFT JOIN authorization_rules dept ON dept.enabled=1 AND dept.scope_key='department:' + CONVERT(nvarchar(12),p.plant) + ':' + LOWER(p.department)
LEFT JOIN authorization_rules site ON site.enabled=1 AND site.scope_key='plant:' + CONVERT(nvarchar(12),p.plant)
LEFT JOIN authorization_rules fallback ON fallback.enabled=1 AND fallback.scope_key='fallback:' + CONVERT(nvarchar(12),p.plant)
LEFT JOIN departments d ON d.plant=p.plant AND d.name=p.department;
