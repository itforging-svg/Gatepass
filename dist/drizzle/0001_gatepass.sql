CREATE TABLE members (
 email TEXT PRIMARY KEY COLLATE NOCASE, uid TEXT UNIQUE, name TEXT NOT NULL, employee_code TEXT NOT NULL,
 plant INTEGER NOT NULL CHECK(plant BETWEEN 1 AND 9), department TEXT NOT NULL COLLATE NOCASE,
 role TEXT NOT NULL CHECK(role IN ('Employee','HOD','Gate')), enabled INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE TABLE plant_names (plant INTEGER PRIMARY KEY CHECK(plant BETWEEN 1 AND 9), name TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE passes (
 id INTEGER PRIMARY KEY AUTOINCREMENT, request_key TEXT UNIQUE NOT NULL, uid TEXT NOT NULL,
 name TEXT NOT NULL, employee_code TEXT NOT NULL, plant INTEGER NOT NULL, department TEXT NOT NULL COLLATE NOCASE,
 pass_date TEXT NOT NULL, due INTEGER NOT NULL, reason TEXT NOT NULL,
 status TEXT NOT NULL, out_at INTEGER, in_at INTEGER, updated INTEGER NOT NULL, history TEXT NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX single_open_exit ON passes(uid) WHERE status='Out';
--> statement-breakpoint
CREATE INDEX passes_by_scope ON passes(plant,department,status);
--> statement-breakpoint
CREATE UNIQUE INDEX plant_employee_code ON members(plant,employee_code COLLATE NOCASE) WHERE enabled=1;
