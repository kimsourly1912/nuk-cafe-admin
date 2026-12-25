-- Reads that must not grow with a cafe's history (D322). Each index holds only the rows its query asks
-- for, and the query repeats the condition with the values written out, so SQLite uses it with or
-- without planner statistics. Expand only: the old Worker works as before.
CREATE INDEX `audit_events_platform_idx` ON `audit_events` (`at`,`id`) WHERE "audit_events"."action" in ('tenant.create', 'tenant.suspend', 'tenant.resume', 'tenant.slug.change', 'tenant.owner.add', 'tenant.owner.remove', 'tenant.owner.transfer', 'tenant.notes.update', 'tenant.support.open', 'tenant.support.close', 'platform.account.ban', 'platform.account.unban', 'platform.account.sign-out', 'platform.account.password.temporary', 'platform.account.two-factor.off', 'platform.superadmin.grant', 'platform.cafe_request.update', 'platform.cafe_request.approve', 'platform.cafe_request.reject');--> statement-breakpoint
CREATE INDEX `audit_events_account_made_idx` ON `audit_events` (`tenant_id`,`target_type`,`target_id`) WHERE "audit_events"."action" in ('staff.create', 'tenant.owner.add', 'tenant.owner.transfer');--> statement-breakpoint
CREATE INDEX `orders_finished_day_idx` ON `orders` (`tenant_id`,`branch_id`,`business_date`) WHERE "orders"."status" in ('completed', 'cancelled');--> statement-breakpoint
CREATE INDEX `orders_finished_customer_idx` ON `orders` (`tenant_id`,`customer_id`,`placed_at`,`id`) WHERE "orders"."status" in ('completed', 'cancelled');--> statement-breakpoint
CREATE INDEX `outbox_messages_unsent_idx` ON `outbox_messages` (`kind`,`tenant_id`) WHERE "outbox_messages"."status" in ('pending', 'failed');--> statement-breakpoint
-- Better Auth generates `user` and can't declare these two, so they are written by hand and kept out
-- of the snapshot, as `member_organization_user_unique` (0052). First: guests not emptied yet, for the
-- daily job. Second: registered accounts, for the console's list and counts.
CREATE INDEX `user_guests_idx` ON `user` (`updated_at`,`id`) WHERE `is_anonymous` = 1 and `anonymized_at` is null;--> statement-breakpoint
CREATE INDEX `user_registered_idx` ON `user` (`created_at`,`id`) WHERE (`is_anonymous` = 0 or `is_anonymous` is null);--> statement-breakpoint
-- What SQLite's planner knows of the tables, now that they have new indexes. D1 reads a sample, not every row.
PRAGMA optimize;
