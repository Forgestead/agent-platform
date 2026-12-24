CREATE TABLE `harness_blind` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`task_id` integer NOT NULL,
	`iteration` integer NOT NULL,
	`key` text NOT NULL,
	`values` text NOT NULL,
	`judgement` text NOT NULL,
	`blocked` text NOT NULL,
	`job_id` integer,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `harness_task`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_blind_task` ON `harness_blind` (`task_id`,`id`);--> statement-breakpoint
CREATE TABLE `harness_evidence_check` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`evidence_id` text NOT NULL,
	`digest` text NOT NULL,
	`task_id` integer,
	`report_id` integer,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_evidence_check_project` ON `harness_evidence_check` (`project_id`,`digest`);--> statement-breakpoint
ALTER TABLE `harness_report` ADD `compared` text;--> statement-breakpoint
ALTER TABLE `harness_run` ADD `purpose` text;--> statement-breakpoint
ALTER TABLE `harness_run` ADD `claims` text;--> statement-breakpoint
ALTER TABLE `harness_run` ADD `criteria` text;