-- Each cafe's plan (D328). Expand only: the old Worker never reads the new table. A cafe it makes in the
-- moment between this migration and the new Worker has no row: the new Worker treats it as Free, logs an
-- error, and a super admin saves its plan in the console.
CREATE TABLE `tenant_plans` (
	`tenant_id` text PRIMARY KEY NOT NULL,
	`plan` text NOT NULL,
	`paid_until` text,
	`extra_branches` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_by` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "tenant_plans_plan_check" CHECK("tenant_plans"."plan" in ('free', 'regular', 'business')),
	CONSTRAINT "tenant_plans_paid_until_check" CHECK(("tenant_plans"."plan" = 'free') = ("tenant_plans"."paid_until" is null)),
	CONSTRAINT "tenant_plans_date_check" CHECK("tenant_plans"."paid_until" is null or date("tenant_plans"."paid_until") is "tenant_plans"."paid_until"),
	CONSTRAINT "tenant_plans_extra_branches_check" CHECK("tenant_plans"."extra_branches" = 0 or ("tenant_plans"."plan" = 'business' and "tenant_plans"."extra_branches" between 1 and 7))
);
--> statement-breakpoint
-- Every cafe there already is keeps what it has: Business with 3 + 7 = 10 branches, today's limit, for a year.
INSERT INTO `tenant_plans` (`tenant_id`, `plan`, `paid_until`, `extra_branches`)
SELECT `id`, 'business', '2027-12-31', 7 FROM `organization`;--> statement-breakpoint
-- The console's Activity shows 'tenant.plan.change' too, so its partial index is made again.
DROP INDEX `audit_events_platform_idx`;--> statement-breakpoint
CREATE INDEX `audit_events_platform_idx` ON `audit_events` (`at`,`id`) WHERE "audit_events"."action" in ('tenant.create', 'tenant.suspend', 'tenant.resume', 'tenant.slug.change', 'tenant.owner.add', 'tenant.owner.remove', 'tenant.owner.transfer', 'tenant.notes.update', 'tenant.support.open', 'tenant.support.close', 'platform.account.ban', 'platform.account.unban', 'platform.account.sign-out', 'platform.account.password.temporary', 'platform.account.two-factor.off', 'platform.superadmin.grant', 'platform.cafe_request.update', 'platform.cafe_request.approve', 'platform.cafe_request.reject', 'tenant.plan.change');--> statement-breakpoint
CREATE INDEX `orders_tenant_paid_idx` ON `orders` (`tenant_id`,`paid_at`) WHERE "orders"."paid_at" is not null;--> statement-breakpoint
-- What SQLite's planner knows of the tables, now that there is a new index (D322).
PRAGMA optimize;
