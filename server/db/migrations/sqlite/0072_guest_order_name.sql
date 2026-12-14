ALTER TABLE `orders` ADD `guest_name` text;
--> statement-breakpoint
-- Account anonymization is person-wide. Erase saved guest names in the same write in every cafe.
CREATE TRIGGER `orders_clear_guest_name_on_anonymization`
AFTER UPDATE OF `anonymized_at` ON `user`
WHEN OLD.`anonymized_at` IS NULL AND NEW.`anonymized_at` IS NOT NULL
BEGIN
  UPDATE `orders`
  SET `guest_name` = NULL
  WHERE `customer_id` = NEW.`id` AND `guest_name` IS NOT NULL;
END;
