ALTER TABLE `workspace_turn` ADD `issue_session_id` integer;--> statement-breakpoint
CREATE INDEX `idx_workspace_turn_issue` ON `workspace_turn` (`issue_session_id`);