CREATE TABLE "start_events" (
	"day" text NOT NULL,
	"step" text NOT NULL,
	"device" text NOT NULL,
	"n" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "start_help_sent_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "start_events_idx" ON "start_events" USING btree ("day","step","device");