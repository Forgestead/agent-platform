CREATE TABLE `tts_usage` (
	`month` text NOT NULL,
	`tier` text NOT NULL,
	`chars` integer DEFAULT 0 NOT NULL,
	`other_chars` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`month`, `tier`)
);
