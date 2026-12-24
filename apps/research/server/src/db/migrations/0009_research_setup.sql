CREATE TABLE `research_setup` (
	`project_id` integer PRIMARY KEY NOT NULL,
	`brief` text,
	`proposal` text,
	`claim` text,
	`draft` text,
	`session_id` text,
	`recorded_job_id` integer,
	`error` text,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	`done_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
