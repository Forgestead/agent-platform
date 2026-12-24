CREATE TABLE `experiment_server` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`host` text NOT NULL,
	`checked` text,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `harness_run` ADD `kind` text;--> statement-breakpoint
ALTER TABLE `harness_run` ADD `wait` text;--> statement-breakpoint
ALTER TABLE `harness_run` ADD `machine` text;--> statement-breakpoint
ALTER TABLE `harness_run` ADD `disturbances` text;