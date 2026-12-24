CREATE TABLE `harness_audit` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`state` text DEFAULT 'RUNNING' NOT NULL,
	`facts` text NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`concerns` text NOT NULL,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_audit_project` ON `harness_audit` (`project_id`,`id`);--> statement-breakpoint
CREATE TABLE `harness_visit` (
	`project_id` integer PRIMARY KEY NOT NULL,
	`seen_at` integer NOT NULL,
	`since_at` integer NOT NULL,
	`before` text NOT NULL,
	`latest` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `harness_approval` ADD `brief` text;--> statement-breakpoint
ALTER TABLE `harness_approval` ADD `brief_state` text;--> statement-breakpoint
ALTER TABLE `project` ADD `closed` text;