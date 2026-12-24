CREATE TABLE `harness_round` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`no` integer NOT NULL,
	`trigger` text NOT NULL,
	`state` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`next` text NOT NULL,
	`claims` text NOT NULL,
	`task_ids` text NOT NULL,
	`before` text,
	`results` text,
	`outcome` text,
	`seen` integer,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_round_project` ON `harness_round` (`project_id`,`id`);--> statement-breakpoint
ALTER TABLE `harness_approval` ADD `claims` text;--> statement-breakpoint
ALTER TABLE `harness_approval` ADD `options` text;--> statement-breakpoint
ALTER TABLE `harness_approval` ADD `choice` integer;--> statement-breakpoint
ALTER TABLE `harness_project` ADD `auto` text DEFAULT 'OFF' NOT NULL;--> statement-breakpoint
ALTER TABLE `harness_project` ADD `daily_rounds` integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE `harness_project` ADD `hours` text;--> statement-breakpoint
ALTER TABLE `harness_project` ADD `measure_hours` text;--> statement-breakpoint
ALTER TABLE `harness_project` ADD `models` text;--> statement-breakpoint
ALTER TABLE `harness_task` ADD `restarts` integer DEFAULT 0 NOT NULL;