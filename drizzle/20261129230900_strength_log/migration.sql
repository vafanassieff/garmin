CREATE TABLE `strength_log` (
	`session_time` text NOT NULL,
	`idx` integer NOT NULL,
	`day` text NOT NULL,
	`finished` text NOT NULL,
	`source` text NOT NULL,
	`session` text NOT NULL,
	`title` text NOT NULL,
	`exercise` text NOT NULL,
	`name` text NOT NULL,
	`set_no` integer NOT NULL,
	`side` text,
	`reps` integer,
	`weight_kg` real,
	`seconds` integer,
	`effort` text,
	`target_reps` integer,
	`target_seconds` integer,
	`target_kg` real,
	`equipment` text NOT NULL,
	CONSTRAINT `strength_log_pk` PRIMARY KEY(`session_time`, `idx`)
);
--> statement-breakpoint
CREATE INDEX `strength_log_day` ON `strength_log` (`day`);--> statement-breakpoint
CREATE INDEX `strength_log_exercise` ON `strength_log` (`exercise`);