CREATE TABLE `video_review` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`episode_id` integer NOT NULL,
	`job_id` integer,
	`status` text NOT NULL,
	`summary` text,
	`findings` text DEFAULT '[]' NOT NULL,
	`opinions` text DEFAULT '[]' NOT NULL,
	`fixed` text DEFAULT '[]' NOT NULL,
	`fixes` integer DEFAULT 0 NOT NULL,
	`clean` text DEFAULT '[]' NOT NULL,
	`error` text,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`episode_id`) REFERENCES `episode`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_video_review_episode` ON `video_review` (`episode_id`);--> statement-breakpoint
ALTER TABLE `project` ADD `check_video` integer DEFAULT true NOT NULL;