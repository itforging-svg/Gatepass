CREATE TABLE staff_imports (
 id TEXT PRIMARY KEY,
 plant INTEGER NOT NULL,
 imported_by TEXT NOT NULL,
 imported_at INTEGER NOT NULL,
 records INTEGER NOT NULL CHECK (records BETWEEN 1 AND 500),
 logins INTEGER NOT NULL CHECK (logins BETWEEN 0 AND records)
);
--> statement-breakpoint
CREATE INDEX imports_by_plant ON staff_imports(plant,imported_at DESC);