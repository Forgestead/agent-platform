CREATE TABLE `paper_accept` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`key` text NOT NULL,
	`reason` text NOT NULL,
	`basis` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_paper_accept` ON `paper_accept` (`project_id`,`key`);--> statement-breakpoint
CREATE TABLE `paper_check` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`digest` text NOT NULL,
	`kind` text NOT NULL,
	`ok` integer NOT NULL,
	`evidence` text NOT NULL,
	`sources` text NOT NULL,
	`note` text NOT NULL,
	`request` text NOT NULL,
	`pass_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_paper_check` ON `paper_check` (`project_id`,`digest`);--> statement-breakpoint
CREATE TABLE `paper_pass` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`kind` text NOT NULL,
	`state` text NOT NULL,
	`sha` text NOT NULL,
	`digest` text NOT NULL,
	`trace` text,
	`review` text,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_paper_pass_project` ON `paper_pass` (`project_id`,`id`);--> statement-breakpoint
CREATE TABLE `paper_version` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`no` integer NOT NULL,
	`label` text NOT NULL,
	`sha` text NOT NULL,
	`digest` text NOT NULL,
	`files` text NOT NULL,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_paper_version` ON `paper_version` (`project_id`,`no`);