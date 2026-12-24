CREATE TABLE `agent_use` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`use` text NOT NULL,
	`model` text NOT NULL,
	`runs` integer NOT NULL,
	`first_at` integer NOT NULL,
	`last_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_agent_use` ON `agent_use` (`project_id`,`use`,`model`);--> statement-breakpoint
CREATE TABLE `submission` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`venue_id` integer NOT NULL,
	`version_id` integer NOT NULL,
	`submitted_on` text NOT NULL,
	`result` text,
	`decided_on` text,
	`note` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`venue_id`) REFERENCES `venue`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`version_id`) REFERENCES `paper_version`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_submission_project` ON `submission` (`project_id`,`id`);--> statement-breakpoint
CREATE TABLE `venue` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`notice` text NOT NULL,
	`kind` text,
	`reading` text NOT NULL,
	`tried_at` integer NOT NULL,
	`checked_at` integer,
	`deadline` text,
	`deadline_note` text DEFAULT '' NOT NULL,
	`deadline_fixed` integer DEFAULT false NOT NULL,
	`rules` text NOT NULL,
	`limits` text NOT NULL,
	`missing` text NOT NULL,
	`changes` text NOT NULL,
	`late_told` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_venue_project` ON `venue` (`project_id`,`id`);--> statement-breakpoint
CREATE TABLE `venue_form` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`venue_id` integer NOT NULL,
	`version_id` integer NOT NULL,
	`state` text NOT NULL,
	`checks` text NOT NULL,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`venue_id`) REFERENCES `venue`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`version_id`) REFERENCES `paper_version`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_venue_form` ON `venue_form` (`venue_id`,`id`);