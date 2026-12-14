CREATE TABLE admin_access (
  owner_id TEXT PRIMARY KEY,
  salt TEXT NOT NULL,
  verifier TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE departments (
  plant INTEGER NOT NULL CHECK(plant BETWEEN 1 AND 9),
  name TEXT NOT NULL COLLATE NOCASE,
  hod_email TEXT COLLATE NOCASE,
  PRIMARY KEY(plant, name)
);
--> statement-breakpoint
CREATE TABLE trial_passes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_key TEXT UNIQUE NOT NULL,
  uid TEXT NOT NULL,
  name TEXT NOT NULL,
  employee_code TEXT NOT NULL,
  plant INTEGER NOT NULL,
  department TEXT NOT NULL COLLATE NOCASE,
  pass_date TEXT NOT NULL,
  due INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL,
  out_at INTEGER,
  in_at INTEGER,
  updated INTEGER NOT NULL,
  history TEXT NOT NULL,
  requested_by TEXT
);
--> statement-breakpoint
CREATE UNIQUE INDEX trial_single_exit ON trial_passes(uid) WHERE status='Out';
