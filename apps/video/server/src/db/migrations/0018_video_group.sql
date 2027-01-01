CREATE TABLE `video_group` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`name` text NOT NULL,
	`waiting` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_video_group_project` ON `video_group` (`project_id`,`id`);--> statement-breakpoint
ALTER TABLE `asset` ADD `group_id` integer REFERENCES video_group(id);--> statement-breakpoint
ALTER TABLE `episode` ADD `group_id` integer REFERENCES video_group(id);--> statement-breakpoint
ALTER TABLE `episode` ADD `note` text;--> statement-breakpoint
ALTER TABLE `project` ADD `name_ideas` text;--> statement-breakpoint
ALTER TABLE `youtube_playlist` ADD `title` text;