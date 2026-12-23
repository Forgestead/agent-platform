CREATE TABLE `episode` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`goal` text NOT NULL,
	`covers` text NOT NULL,
	`target_sec` integer NOT NULL,
	`status` text NOT NULL,
	`visual` text,
	`job_id` integer,
	`error` text,
	`video_sec` real,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_episode_number` ON `episode` (`project_id`,`number`);--> statement-breakpoint
ALTER TABLE `project` ADD `approve_topics` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `project` ADD `approve_scripts` integer DEFAULT false NOT NULL;