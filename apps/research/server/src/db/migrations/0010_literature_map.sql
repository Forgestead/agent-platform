CREATE TABLE `literature_run` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`state` text NOT NULL,
	`search_job_id` integer NOT NULL,
	`compare_job_id` integer,
	`reference_ids` text DEFAULT '[]' NOT NULL,
	`held` integer DEFAULT 0 NOT NULL,
	`error` text,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_literature_run_project` ON `literature_run` (`project_id`,`id`);--> statement-breakpoint
ALTER TABLE `candidate` ADD `seen_job_id` integer;--> statement-breakpoint
ALTER TABLE `comparison` ADD `overlap` integer;--> statement-breakpoint
ALTER TABLE `comparison` ADD `theme` text;--> statement-breakpoint
ALTER TABLE `comparison` ADD `gist` text;--> statement-breakpoint
ALTER TABLE `comparison` ADD `supports` text;--> statement-breakpoint
ALTER TABLE `comparison` ADD `coverage` text;--> statement-breakpoint
ALTER TABLE `comparison` ADD `basis` text DEFAULT 'FULL_TEXT' NOT NULL;--> statement-breakpoint
ALTER TABLE `project` ADD `compare_axes` text;--> statement-breakpoint
ALTER TABLE `reference` ADD `summary` text;