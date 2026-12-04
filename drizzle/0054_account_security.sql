ALTER TABLE "users" DROP CONSTRAINT "users_anonymized_check";--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "admin_bootstrapped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pending_sign_ups" ADD COLUMN "request_key_hash" text;--> statement-breakpoint
ALTER TABLE "sign_up_mails" ADD COLUMN "suppressed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "held_cpf" text;--> statement-breakpoint
CREATE INDEX "sign_up_mails_network_sent_at_idx" ON "sign_up_mails" USING btree ("network","sent_at");--> statement-breakpoint
ALTER TABLE "pending_sign_ups" ADD CONSTRAINT "pending_sign_ups_request_key_hash_check" CHECK (request_key_hash ~ '^[0-9a-f]{64}$');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_held_cpf_check" CHECK (held_cpf ~ '^[0-9]{11}$' and ltrim(held_cpf, left(held_cpf, 1)) <> '');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_held_cpf_unverified_check" CHECK (cpf is null or held_cpf is null);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_anonymized_check" CHECK (anonymized_at is null or (deactivated_at is not null and password_changed_at is not null and phone is null and birth_date is null and cpf is null and held_cpf is null and sex is null and locale is null and email = 'deleted-' || id::text || '@anonymized.invalid'));