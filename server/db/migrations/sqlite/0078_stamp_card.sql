-- The stamp card (D346): the cafe's settings and categories, each customer's card, the free drinks they
-- earned and an append-only history. Expand only: the old Worker never reads the new tables, and every
-- order there already has neither a free drink nor stamps (both null). The orders table isn't rebuilt:
-- its two checks are column constraints, as in 0057, so the schema file doesn't name them.
CREATE TABLE `stamp_cards` (
	`tenant_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`stamps` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`tenant_id`, `customer_id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`customer_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "stamp_cards_stamps_check" CHECK("stamp_cards"."stamps" >= 0)
);
--> statement-breakpoint
CREATE INDEX `stamp_cards_customer_idx` ON `stamp_cards` (`customer_id`);--> statement-breakpoint
CREATE TABLE `stamp_categories` (
	`tenant_id` text NOT NULL,
	`category_id` text NOT NULL,
	PRIMARY KEY(`tenant_id`, `category_id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`tenant_id`) REFERENCES `stamp_settings`(`tenant_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tenant_id`,`category_id`) REFERENCES `menu_categories`(`tenant_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `stamp_categories_category_idx` ON `stamp_categories` (`category_id`);--> statement-breakpoint
CREATE TABLE `stamp_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`kind` text NOT NULL,
	`stamps` integer NOT NULL,
	`order_id` text,
	`at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`customer_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`tenant_id`,`order_id`) REFERENCES `orders`(`tenant_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "stamp_entries_kind_check" CHECK("stamp_entries"."kind" in ('earn', 'take_back', 'reward', 'return', 'reserve', 'use', 'release', 'erase'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stamp_entries_order_once_idx` ON `stamp_entries` (`order_id`,`kind`) WHERE "stamp_entries"."kind" in ('earn', 'take_back', 'return');--> statement-breakpoint
CREATE INDEX `stamp_entries_customer_idx` ON `stamp_entries` (`customer_id`,`tenant_id`,`at`);--> statement-breakpoint
CREATE TABLE `stamp_rewards` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`cost` integer NOT NULL,
	`state` text DEFAULT 'available' NOT NULL,
	`order_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`customer_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`tenant_id`,`order_id`) REFERENCES `orders`(`tenant_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "stamp_rewards_check" CHECK("stamp_rewards"."cost" > 0 and (("stamp_rewards"."state" in ('reserved', 'used') and "stamp_rewards"."order_id" is not null) or ("stamp_rewards"."state" in ('available', 'taken_back') and "stamp_rewards"."order_id" is null)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stamp_rewards_order_idx` ON `stamp_rewards` (`order_id`) WHERE "stamp_rewards"."order_id" is not null;--> statement-breakpoint
CREATE INDEX `stamp_rewards_customer_idx` ON `stamp_rewards` (`customer_id`,`tenant_id`,`state`);--> statement-breakpoint
CREATE INDEX `stamp_rewards_tenant_state_idx` ON `stamp_rewards` (`tenant_id`,`state`);--> statement-breakpoint
CREATE TABLE `stamp_settings` (
	`tenant_id` text PRIMARY KEY NOT NULL,
	`enabled` integer NOT NULL,
	`goal` integer NOT NULL,
	`max_value_minor` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`updated_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "stamp_settings_check" CHECK("stamp_settings"."goal" in (8, 10, 12) and "stamp_settings"."max_value_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE `orders` ADD `free_drink_minor` integer CHECK (`free_drink_minor` IS NULL OR (`free_drink_minor` > 0 AND `total_minor` = `subtotal_minor` - `free_drink_minor`));--> statement-breakpoint
ALTER TABLE `orders` ADD `stamps` integer CHECK (`stamps` IS NULL OR `stamps` >= 0);--> statement-breakpoint
PRAGMA optimize;