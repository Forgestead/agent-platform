CREATE TABLE `paper_watch` (
	`project_id` integer PRIMARY KEY NOT NULL,
	`keywords` text NOT NULL,
	`days` text NOT NULL,
	`run_at` text NOT NULL,
	`enabled` integer NOT NULL,
	`last_run_at` integer,
	`job_id` integer,
	`last_error` text,
	`updated_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
