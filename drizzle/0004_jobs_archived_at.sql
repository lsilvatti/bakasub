ALTER TABLE `jobs` ADD `archived_at` integer;--> statement-breakpoint
CREATE INDEX `jobs_archived_created_idx` ON `jobs` (`archived_at`,`created_at`);