ALTER TABLE "gift_codes" ADD COLUMN "bloccato_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gift_orders" ADD COLUMN "via_fattura" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "gift_orders" ADD COLUMN "fattura_pagata_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gift_orders" ADD COLUMN "nota" text;