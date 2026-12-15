CREATE TABLE members_expanded (
 email TEXT PRIMARY KEY COLLATE NOCASE, uid TEXT UNIQUE, name TEXT NOT NULL, employee_code TEXT NOT NULL,
 plant INTEGER NOT NULL CHECK(plant > 0), department TEXT NOT NULL COLLATE NOCASE,
 role TEXT NOT NULL CHECK(role IN ('Employee','HOD','Gate')), enabled INTEGER NOT NULL DEFAULT 1,
 coordinator INTEGER NOT NULL DEFAULT 0, person_id TEXT, shop_floor INTEGER NOT NULL DEFAULT 0, approvers TEXT
);
--> statement-breakpoint
INSERT INTO members_expanded (email,uid,name,employee_code,plant,department,role,enabled,coordinator,person_id,shop_floor) SELECT email,uid,name,employee_code,plant,department,role,enabled,coordinator,person_id,shop_floor FROM members;
--> statement-breakpoint
DROP TABLE members;
--> statement-breakpoint
ALTER TABLE members_expanded RENAME TO members;
--> statement-breakpoint
CREATE TABLE plant_names_expanded (plant INTEGER PRIMARY KEY CHECK(plant > 0), name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1);
--> statement-breakpoint
INSERT INTO plant_names_expanded (plant,name) SELECT plant,name FROM plant_names;
--> statement-breakpoint
DROP TABLE plant_names;
--> statement-breakpoint
ALTER TABLE plant_names_expanded RENAME TO plant_names;
--> statement-breakpoint
CREATE TABLE departments_expanded (
  plant INTEGER NOT NULL CHECK(plant > 0),
  name TEXT NOT NULL COLLATE NOCASE,
  hod_email TEXT COLLATE NOCASE, approvers TEXT,
  PRIMARY KEY(plant, name)
);
--> statement-breakpoint
INSERT INTO departments_expanded (plant,name,hod_email) SELECT plant,name,hod_email FROM departments;
--> statement-breakpoint
DROP TABLE departments;
--> statement-breakpoint
ALTER TABLE departments_expanded RENAME TO departments;
--> statement-breakpoint
CREATE UNIQUE INDEX plant_employee_code ON members(plant,employee_code COLLATE NOCASE) WHERE enabled=1;

--> statement-breakpoint
CREATE INDEX member_person ON members(person_id);
--> statement-breakpoint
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
