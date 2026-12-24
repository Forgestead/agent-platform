ALTER TABLE `comparison` ADD `evidence` text;--> statement-breakpoint
ALTER TABLE `comparison` ADD `overlap_check` text;--> statement-breakpoint
ALTER TABLE `comparison` ADD `verified_at` integer;--> statement-breakpoint
ALTER TABLE `comparison` ADD `verified_source` text;--> statement-breakpoint
ALTER TABLE `experiment` ADD `papers` text;--> statement-breakpoint
ALTER TABLE `project` ADD `claim_check` text;