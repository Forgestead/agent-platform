CREATE TABLE `review_comment` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`submission_id` integer NOT NULL,
	`no` integer NOT NULL,
	`reviewer` text NOT NULL,
	`quote` text NOT NULL,
	`ask` text NOT NULL,
	`major` integer NOT NULL,
	`need` text NOT NULL,
	`task_ids` text NOT NULL,
	`answer` text DEFAULT '' NOT NULL,
	`changes` text NOT NULL,
	`left_note` text DEFAULT '' NOT NULL,
	`unknown_numbers` text NOT NULL,
	`answered_at` integer,
	`confirmed_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`submission_id`) REFERENCES `submission`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_review_comment` ON `review_comment` (`submission_id`,`no`);--> statement-breakpoint
ALTER TABLE `submission` ADD `letter` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `submission` ADD `reading` text;--> statement-breakpoint
ALTER TABLE `submission` ADD `leftover` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `submission` ADD `answering` text;