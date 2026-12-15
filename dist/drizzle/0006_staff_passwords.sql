ALTER TABLE members ADD COLUMN password_hash TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX employee_login_id ON members(employee_code COLLATE NOCASE)
WHERE password_hash IS NOT NULL;
--> statement-breakpoint
CREATE VIEW staff_routes AS
SELECT m.email, m.uid, m.person_id, m.employee_code, m.name, m.plant, m.department, m.role, m.shop_floor,
  COALESCE(m.approvers,d.approvers,
    CASE WHEN d.hod_email IS NOT NULL THEN json_array(d.hod_email)
         WHEN d.plant IS NOT NULL THEN '[]' END
  ) AS route
FROM members m
LEFT JOIN departments d ON d.plant=m.plant AND d.name=m.department
WHERE m.enabled=1;
