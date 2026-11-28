CREATE TABLE "pending_sign_ups" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"email" "citext" NOT NULL,
	"full_name" text NOT NULL,
	"phone" text,
	"password_hash" text NOT NULL,
	"terms_version" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pending_sign_ups_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "pending_sign_ups_full_name_check" CHECK (char_length(full_name) between 2 and 120),
	CONSTRAINT "pending_sign_ups_email_check" CHECK (char_length(email) between 3 and 254),
	CONSTRAINT "pending_sign_ups_phone_check" CHECK (phone ~ '^\+[1-9][0-9]{9,14}$'),
	CONSTRAINT "pending_sign_ups_password_hash_check" CHECK (char_length(password_hash) between 1 and 512),
	CONSTRAINT "pending_sign_ups_terms_version_check" CHECK (char_length(terms_version) between 1 and 20),
	CONSTRAINT "pending_sign_ups_token_hash_check" CHECK (token_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "pending_sign_ups_period_check" CHECK (expires_at > created_at)
);
--> statement-breakpoint
CREATE TABLE "sign_up_mails" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"email" "citext" NOT NULL,
	"kind" text NOT NULL,
	"network" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sign_up_mails_kind_check" CHECK (kind in ('confirmation', 'notice')),
	CONSTRAINT "sign_up_mails_network_check" CHECK (char_length(network) between 1 and 64)
);
--> statement-breakpoint
CREATE INDEX "pending_sign_ups_email_idx" ON "pending_sign_ups" USING btree ("email");--> statement-breakpoint
CREATE INDEX "pending_sign_ups_expires_at_idx" ON "pending_sign_ups" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "sign_up_mails_email_kind_sent_at_idx" ON "sign_up_mails" USING btree ("email","kind","sent_at");--> statement-breakpoint
CREATE INDEX "sign_up_mails_sent_at_idx" ON "sign_up_mails" USING btree ("sent_at");