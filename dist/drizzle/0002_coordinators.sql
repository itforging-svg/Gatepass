ALTER TABLE members ADD COLUMN coordinator INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE members ADD COLUMN person_id TEXT;
--> statement-breakpoint
ALTER TABLE passes ADD COLUMN requested_by TEXT;
--> statement-breakpoint
CREATE INDEX submitted_passes ON passes(requested_by,plant,department);
--> statement-breakpoint
ALTER TABLE members ADD COLUMN shop_floor INTEGER NOT NULL DEFAULT 0;
