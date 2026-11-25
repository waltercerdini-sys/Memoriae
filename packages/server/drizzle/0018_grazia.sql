ALTER TABLE "subscriptions" ADD COLUMN "grace_notices" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "grace_fiduciaries_notice_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "deletion_notice_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "vault_deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trial_checkouts" ADD COLUMN "payer_user_id" uuid;--> statement-breakpoint
ALTER TABLE "trial_checkouts" ADD CONSTRAINT "trial_checkouts_payer_user_id_users_id_fk" FOREIGN KEY ("payer_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
UPDATE "subscriptions" SET "grace_notices" = 1 WHERE "trial_ended_notice_at" IS NOT NULL;
