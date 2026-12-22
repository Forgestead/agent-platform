CREATE TABLE `youtube_account` (
	`id` integer PRIMARY KEY NOT NULL,
	`channel_id` text NOT NULL,
	`channel_title` text NOT NULL,
	`refresh_token` text NOT NULL,
	`connected_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `youtube_playlist` (
	`course` text PRIMARY KEY NOT NULL,
	`playlist_id` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `episode` ADD `chapters` text;--> statement-breakpoint
ALTER TABLE `episode` ADD `youtube_id` text;--> statement-breakpoint
ALTER TABLE `episode` ADD `youtube_privacy` text;--> statement-breakpoint
ALTER TABLE `episode` ADD `uploaded_at` integer;--> statement-breakpoint
ALTER TABLE `episode` ADD `thumbnail_error` text;--> statement-breakpoint
ALTER TABLE `project` ADD `auto_upload` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `project` ADD `course` text;