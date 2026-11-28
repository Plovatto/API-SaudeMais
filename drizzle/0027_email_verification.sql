ALTER TABLE "password_reset_tokens" DROP CONSTRAINT "password_reset_tokens_purpose_check";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" DISABLE TRIGGER users_set_updated_at;--> statement-breakpoint
UPDATE "users" SET "email_verified_at" = "created_at";--> statement-breakpoint
ALTER TABLE "users" ENABLE TRIGGER users_set_updated_at;--> statement-breakpoint
CREATE INDEX "users_unverified_created_at_idx" ON "users" USING btree ("created_at") WHERE email_verified_at is null;--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_purpose_check" CHECK (purpose in ('reset', 'welcome', 'verify'));