-- Cafe requests (D288): a verified account asks for a cafe, a super admin approves or rejects. Expand only: a new table.
CREATE TABLE `cafe_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`cafe_name` text NOT NULL,
	`requested_slug` text NOT NULL,
	`branch_name` text NOT NULL,
	`timezone` text NOT NULL,
	`contact_phone` text,
	`note` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`decision_reason` text,
	`applicant_message` text,
	`decided_by` text,
	`decided_at` integer,
	`tenant_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`decided_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`tenant_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "cafe_requests_status_check" CHECK("cafe_requests"."status" in ('pending', 'approved', 'rejected', 'withdrawn')),
	CONSTRAINT "cafe_requests_tenant_check" CHECK(("cafe_requests"."status" = 'approved') = ("cafe_requests"."tenant_id" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cafe_requests_one_pending_idx` ON `cafe_requests` (`user_id`) WHERE "cafe_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX `cafe_requests_status_idx` ON `cafe_requests` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `cafe_requests_user_idx` ON `cafe_requests` (`user_id`,`created_at`);