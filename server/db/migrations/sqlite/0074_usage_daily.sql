-- What one customer ordered and cancelled online in one cafe on one day (D325). Expand only: a new,
-- empty table that the old Worker never reads.
CREATE TABLE `usage_daily` (
	`scope` text NOT NULL,
	`scope_id` text NOT NULL,
	`tenant_id` text NOT NULL,
	`day` text NOT NULL,
	`kind` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`scope`, `scope_id`, `tenant_id`, `day`, `kind`),
	FOREIGN KEY (`tenant_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "usage_daily_scope_check" CHECK("usage_daily"."scope" in ('customer')),
	CONSTRAINT "usage_daily_kind_check" CHECK("usage_daily"."kind" in ('orders', 'order_cancels')),
	CONSTRAINT "usage_daily_count_check" CHECK("usage_daily"."count" > 0)
);
--> statement-breakpoint
CREATE INDEX `usage_daily_day_idx` ON `usage_daily` (`day`);--> statement-breakpoint
-- What SQLite's planner knows of the tables, now that there is a new index (D322).
PRAGMA optimize;
