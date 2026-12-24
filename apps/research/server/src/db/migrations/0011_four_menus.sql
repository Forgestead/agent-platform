CREATE TABLE `harness_handoff` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`job_id` integer NOT NULL,
	`title` text NOT NULL,
	`brief` text NOT NULL,
	`reason` text NOT NULL,
	`state` text DEFAULT 'SUGGESTED' NOT NULL,
	`sent_text` text,
	`message_id` integer,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	`decided_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_harness_handoff_project` ON `harness_handoff` (`project_id`,`id`);--> statement-breakpoint
ALTER TABLE `harness_project` ADD `manager_epoch` integer DEFAULT 0 NOT NULL;