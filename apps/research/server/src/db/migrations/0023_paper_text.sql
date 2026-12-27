CREATE TABLE `paper_text` (
	`reference_id` integer PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`pages` text NOT NULL,
	`note` text,
	`created_at` integer DEFAULT (cast(round((julianday('now') - 2440587.5) * 86400000) as integer)) NOT NULL,
	FOREIGN KEY (`reference_id`) REFERENCES `reference`(`id`) ON UPDATE no action ON DELETE cascade
);
