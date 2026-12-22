CREATE TABLE `maintain_turn` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`thread_id` integer NOT NULL,
	`question` text NOT NULL,
	`answer` text,
	`state` text NOT NULL,
	`session_id` text,
	`model` text,
	`error` text,
	`turns` integer DEFAULT 0 NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`elapsed_ms` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_maintain_turn_thread` ON `maintain_turn` (`thread_id`,`id`);--> statement-breakpoint
CREATE INDEX `idx_maintain_turn_state` ON `maintain_turn` (`state`);