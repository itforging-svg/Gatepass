CREATE TABLE members_expanded (
 email TEXT PRIMARY KEY COLLATE NOCASE, uid TEXT UNIQUE, name TEXT NOT NULL, employee_code TEXT NOT NULL,
 plant INTEGER NOT NULL CHECK(plant BETWEEN 1 AND 12), department TEXT NOT NULL COLLATE NOCASE,
 role TEXT NOT NULL CHECK(role IN ('Employee','HOD','Gate')), enabled INTEGER NOT NULL DEFAULT 1,
 coordinator INTEGER NOT NULL DEFAULT 0, person_id TEXT, shop_floor INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
INSERT INTO members_expanded (email,uid,name,employee_code,plant,department,role,enabled,coordinator,person_id,shop_floor) SELECT email,uid,name,employee_code,plant,department,role,enabled,coordinator,person_id,shop_floor FROM members;
--> statement-breakpoint
DROP TABLE members;
--> statement-breakpoint
ALTER TABLE members_expanded RENAME TO members;
--> statement-breakpoint
CREATE TABLE plant_names_expanded (plant INTEGER PRIMARY KEY CHECK(plant BETWEEN 1 AND 12), name TEXT NOT NULL);
--> statement-breakpoint
INSERT INTO plant_names_expanded (plant,name) SELECT plant,name FROM plant_names;
--> statement-breakpoint
DROP TABLE plant_names;
--> statement-breakpoint
ALTER TABLE plant_names_expanded RENAME TO plant_names;
--> statement-breakpoint
CREATE TABLE departments_expanded (
  plant INTEGER NOT NULL CHECK(plant BETWEEN 1 AND 12),
  name TEXT NOT NULL COLLATE NOCASE,
  hod_email TEXT COLLATE NOCASE,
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
