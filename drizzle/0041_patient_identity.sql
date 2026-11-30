DELETE FROM "pending_sign_ups";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_anonymized_check";--> statement-breakpoint
ALTER TABLE "pending_sign_ups" ADD COLUMN "cpf" text NOT NULL;--> statement-breakpoint
ALTER TABLE "pending_sign_ups" ADD COLUMN "sex" text NOT NULL;--> statement-breakpoint
ALTER TABLE "pending_sign_ups" ADD COLUMN "birth_date" date NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "cpf" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "sex" text;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_cpf_key" UNIQUE("cpf");--> statement-breakpoint
ALTER TABLE "pending_sign_ups" ADD CONSTRAINT "pending_sign_ups_cpf_check" CHECK (cpf ~ '^[0-9]{11}$' and ltrim(cpf, left(cpf, 1)) <> '');--> statement-breakpoint
ALTER TABLE "pending_sign_ups" ADD CONSTRAINT "pending_sign_ups_sex_check" CHECK (sex in ('female', 'male', 'intersex'));--> statement-breakpoint
ALTER TABLE "pending_sign_ups" ADD CONSTRAINT "pending_sign_ups_birth_date_check" CHECK (birth_date >= '1900-01-01');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_cpf_check" CHECK (cpf ~ '^[0-9]{11}$' and ltrim(cpf, left(cpf, 1)) <> '');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_sex_check" CHECK (sex in ('female', 'male', 'intersex'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_anonymized_check" CHECK (anonymized_at is null or (deactivated_at is not null and password_changed_at is not null and phone is null and birth_date is null and cpf is null and sex is null and locale is null and email = 'deleted-' || id::text || '@anonymized.invalid'));