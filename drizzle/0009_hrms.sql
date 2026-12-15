CREATE TABLE hrms_config (
 id INTEGER PRIMARY KEY CHECK(id=1), settings TEXT NOT NULL, protected_password TEXT,
 auto INTEGER NOT NULL DEFAULT 0, minutes INTEGER NOT NULL DEFAULT 15,
 next_at INTEGER, last_success INTEGER
);
--> statement-breakpoint
CREATE TABLE hrms_links (
 email TEXT PRIMARY KEY COLLATE NOCASE REFERENCES members(email),
 manager_email TEXT COLLATE NOCASE,
 active INTEGER NOT NULL, last_seen INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX hrms_manager ON hrms_links(manager_email,active);
--> statement-breakpoint
CREATE TABLE hrms_runs (
 id INTEGER PRIMARY KEY, started INTEGER NOT NULL, source TEXT NOT NULL, actor TEXT NOT NULL,
 status TEXT NOT NULL, summary TEXT NOT NULL, details TEXT NOT NULL
);
--> statement-breakpoint
CREATE VIEW hrms_members AS
SELECT m.*,CASE WHEN m.role='Employee' AND EXISTS (
 SELECT 1 FROM hrms_links l WHERE l.manager_email=m.email AND l.active=1
) THEN 1 ELSE 0 END AS reports,
 h.active AS hr_active,h.manager_email AS hr_manager
FROM members m LEFT JOIN hrms_links h ON h.email=m.email;
--> statement-breakpoint
DROP VIEW staff_routes;
--> statement-breakpoint
DROP VIEW routed_passes;
--> statement-breakpoint
CREATE VIEW staff_routes AS
SELECT m.email, m.uid, m.person_id, m.employee_code, m.name, m.plant, m.department, m.role, m.shop_floor,
  COALESCE(m.approvers,d.approvers,
    CASE WHEN d.hod_email IS NOT NULL THEN json_array(d.hod_email)
         WHEN d.plant IS NOT NULL THEN '[]'
         WHEN h.manager_email IS NOT NULL THEN json_array(h.manager_email)
         WHEN h.email IS NOT NULL THEN '[]' END
  ) AS route
FROM members m
LEFT JOIN hrms_links h ON h.email=m.email
LEFT JOIN departments d ON d.plant=m.plant AND d.name=m.department
WHERE m.enabled=1;
--> statement-breakpoint
CREATE VIEW routed_passes AS
SELECT p.*,
  COALESCE(m.approvers,d.approvers,
    CASE WHEN d.hod_email IS NOT NULL THEN json_array(d.hod_email)
         WHEN d.plant IS NOT NULL THEN '[]'
         WHEN h.manager_email IS NOT NULL THEN json_array(h.manager_email)
         WHEN h.email IS NOT NULL THEN '[]' END
  ) AS route
FROM passes p
LEFT JOIN members m ON COALESCE(m.person_id,m.uid,'roster:' || m.email)=p.uid
  AND m.plant=p.plant AND m.department=p.department
LEFT JOIN hrms_links h ON h.email=m.email
LEFT JOIN departments d ON d.plant=p.plant AND d.name=p.department;