CREATE TABLE `harness_decision` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`title` text NOT NULL,
	`outcome` text NOT NULL,
	`reason` text NOT NULL,
	`alternatives` text NOT NULL,
	`claims` text NOT NULL,
	`source` text NOT NULL,
	`approval_id` integer,
	`task_id` integer,
	`job_id` integer,
	`replaced_by` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_decision_project` ON `harness_decision` (`project_id`,`id`);--> statement-breakpoint
CREATE TABLE `harness_mark` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`marks` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_mark_project` ON `harness_mark` (`project_id`,`id`);--> statement-breakpoint
ALTER TABLE `harness_approval` ADD `replaces` integer;--> statement-breakpoint
ALTER TABLE `harness_task` ADD `kept` text;