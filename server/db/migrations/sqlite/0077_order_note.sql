-- One note for the whole order (D345); null for every order there already, whose lines keep their own.
-- Expand only: the old Worker never reads it. The note stays with the order, like a line's.
ALTER TABLE `orders` ADD `note` text;