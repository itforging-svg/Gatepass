-- For offline rollback with the previous application version only.
BEGIN IMMEDIATE;
DROP VIEW hrms_members;
DROP VIEW staff_routes;
DROP VIEW routed_passes;
CREATE VIEW staff_routes AS
SELECT m.email, m.uid, m.person_id, m.employee_code, m.name, m.plant, m.department, m.role, m.shop_floor,
  COALESCE(m.approvers,d.approvers,
    CASE WHEN d.hod_email IS NOT NULL THEN json_array(d.hod_email)
         WHEN d.plant IS NOT NULL THEN '[]' END
  ) AS route
FROM members m
LEFT JOIN departments d ON d.plant=m.plant AND d.name=m.department
WHERE m.enabled=1;
CREATE VIEW routed_passes AS
SELECT p.*,
  COALESCE(m.approvers,d.approvers,
    CASE WHEN d.hod_email IS NOT NULL THEN json_array(d.hod_email)
         WHEN d.plant IS NOT NULL THEN '[]' END
  ) AS route
FROM passes p
LEFT JOIN members m ON COALESCE(m.person_id,m.uid,'roster:' || m.email)=p.uid
  AND m.plant=p.plant AND m.department=p.department
LEFT JOIN departments d ON d.plant=p.plant AND d.name=p.department;
ALTER TABLE hrms_links RENAME TO archived_hrms_links;
ALTER TABLE hrms_config RENAME TO archived_hrms_config;
ALTER TABLE hrms_runs RENAME TO archived_hrms_runs;
UPDATE applied_migrations SET name='archived_0009_hrms.sql' WHERE name='0009_hrms.sql';
COMMIT;