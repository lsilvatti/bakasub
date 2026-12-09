DROP INDEX `jobs_batch_idx`;--> statement-breakpoint
CREATE INDEX `jobs_batch_status_idx` ON `jobs` (`batch_id`,`status`);--> statement-breakpoint
UPDATE `jobs` SET `artifacts` = json_remove(`artifacts`, '$.preflight.repeats') WHERE `status` <> 'awaiting-confirmation' AND json_type(`artifacts`, '$.preflight.repeats') IS NOT NULL;
