-- The staff member who made an order at the counter (D340); null for a customer's own, so every order
-- there already is right. Expand only: the old Worker never reads it. The orders table isn't rebuilt
-- (0024's notes): such an order's customer_id is the cafe's walk-in account, made by its first one.
ALTER TABLE `orders` ADD `placed_by` text REFERENCES user(id) ON DELETE restrict;
