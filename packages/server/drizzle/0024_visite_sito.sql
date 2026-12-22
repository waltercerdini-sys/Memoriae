CREATE TABLE "site_visits" (
	"day" text NOT NULL,
	"hour" integer NOT NULL,
	"kind" text NOT NULL,
	"page" text NOT NULL,
	"source" text NOT NULL,
	"device" text NOT NULL,
	"n" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "site_visits_idx" ON "site_visits" USING btree ("day","hour","kind","page","source","device");