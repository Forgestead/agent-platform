CREATE TABLE `topic` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`note` text NOT NULL,
	`source` text NOT NULL,
	`project_id` integer,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `episode` ADD `source` text DEFAULT 'NOTES' NOT NULL;--> statement-breakpoint
ALTER TABLE `episode` ADD `script_version` integer;--> statement-breakpoint
ALTER TABLE `episode` ADD `own_file` text;--> statement-breakpoint
ALTER TABLE `project` ADD `production` text;--> statement-breakpoint
ALTER TABLE `project` ADD `closed` integer;