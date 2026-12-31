ALTER TABLE `episode` ADD `short` text;--> statement-breakpoint
ALTER TABLE `episode` ADD `short_youtube_id` text;--> statement-breakpoint
ALTER TABLE `episode` ADD `short_youtube_error` text;--> statement-breakpoint
ALTER TABLE `project` ADD `make_shorts` integer DEFAULT true NOT NULL;