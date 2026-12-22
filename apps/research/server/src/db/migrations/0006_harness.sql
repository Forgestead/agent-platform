CREATE TABLE `harness_approval` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`task_id` integer,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`reason` text NOT NULL,
	`proposal` text NOT NULL,
	`state` text DEFAULT 'PENDING' NOT NULL,
	`comment` text,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	`decided_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_approval_project` ON `harness_approval` (`project_id`,`state`);--> statement-breakpoint
CREATE TABLE `harness_followup` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`task_id` integer,
	`title` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_followup_project` ON `harness_followup` (`project_id`,`id`);--> statement-breakpoint
CREATE TABLE `harness_message` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`author` text NOT NULL,
	`text` text NOT NULL,
	`job_id` integer,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_message_project` ON `harness_message` (`project_id`,`id`);--> statement-breakpoint
CREATE TABLE `harness_project` (
	`project_id` integer PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`manager_session_id` text,
	`auto_merge` integer DEFAULT true NOT NULL,
	`executor` text DEFAULT 'local' NOT NULL,
	`budget_left` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `harness_report` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`task_id` integer NOT NULL,
	`iteration` integer NOT NULL,
	`verdict` text NOT NULL,
	`summary` text NOT NULL,
	`issues` text NOT NULL,
	`rechecks` text NOT NULL,
	`job_id` integer,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `harness_task`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_report_task` ON `harness_report` (`task_id`,`id`);--> statement-breakpoint
CREATE TABLE `harness_run` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`task_id` integer,
	`profile` text NOT NULL,
	`params` text NOT NULL,
	`command` text NOT NULL,
	`executor` text NOT NULL,
	`state` text DEFAULT 'STARTING' NOT NULL,
	`run_dir` text NOT NULL,
	`cwd` text NOT NULL,
	`log_path` text NOT NULL,
	`exit_code` integer,
	`error` text,
	`done` integer DEFAULT 0 NOT NULL,
	`total` integer,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_run_project` ON `harness_run` (`project_id`,`id`);--> statement-breakpoint
CREATE TABLE `harness_task` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`role` text NOT NULL,
	`title` text NOT NULL,
	`goal` text NOT NULL,
	`claims` text NOT NULL,
	`acceptance` text NOT NULL,
	`state` text DEFAULT 'QUEUED' NOT NULL,
	`branch` text,
	`worktree` text,
	`base_sha` text,
	`head_sha` text,
	`iteration` integer DEFAULT 0 NOT NULL,
	`submission` text,
	`session_id` text,
	`approval_id` integer,
	`pr_number` integer,
	`pr_url` text,
	`error` text,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_task_project` ON `harness_task` (`project_id`,`id`);--> statement-breakpoint
CREATE INDEX `idx_harness_task_state` ON `harness_task` (`state`);