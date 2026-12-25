CREATE TABLE `content_check` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`version_id` integer,
	`episode_id` integer,
	`job_id` integer,
	`status` text NOT NULL,
	`summary` text,
	`findings` text NOT NULL,
	`fixed` text NOT NULL,
	`error` text,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`version_id`) REFERENCES `stage_output`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`episode_id`) REFERENCES `episode`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_content_check_project` ON `content_check` (`project_id`,`id`);--> statement-breakpoint
ALTER TABLE `project` ADD `check_content` integer DEFAULT true NOT NULL;