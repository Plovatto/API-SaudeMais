CREATE TABLE "assistant_consents" (
	"user_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_consents_pkey" PRIMARY KEY("user_id","version"),
	CONSTRAINT "assistant_consents_version_check" CHECK (version > 0)
);
--> statement-breakpoint
CREATE TABLE "assistant_conversations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_conversations_user_id_mode_role_key" UNIQUE("user_id","mode","role"),
	CONSTRAINT "assistant_conversations_mode_check" CHECK (mode in ('help', 'reports')),
	CONSTRAINT "assistant_conversations_role_check" CHECK (role in ('patient', 'doctor', 'admin')),
	CONSTRAINT "assistant_conversations_reports_check" CHECK (coalesce(mode <> 'reports' or role = 'admin', false))
);
--> statement-breakpoint
CREATE TABLE "assistant_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"author" text NOT NULL,
	"parts" jsonb NOT NULL,
	"text" text,
	"cards" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"suggestions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_messages_author_check" CHECK (author in ('user', 'model')),
	CONSTRAINT "assistant_messages_parts_check" CHECK (jsonb_typeof(parts) = 'array' and pg_column_size(parts) <= 65536),
	CONSTRAINT "assistant_messages_cards_check" CHECK (jsonb_typeof(cards) = 'array' and pg_column_size(cards) <= 65536),
	CONSTRAINT "assistant_messages_suggestions_check" CHECK (jsonb_typeof(suggestions) = 'array'),
	CONSTRAINT "assistant_messages_text_check" CHECK (char_length(text) <= 8000),
	CONSTRAINT "assistant_messages_visible_text_check" CHECK (hidden or text is not null)
);
--> statement-breakpoint
CREATE TABLE "assistant_pending_actions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"tool" text NOT NULL,
	"args" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"result" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "assistant_pending_actions_role_check" CHECK (role in ('patient', 'doctor', 'admin')),
	CONSTRAINT "assistant_pending_actions_status_check" CHECK (status in ('pending', 'confirmed', 'cancelled', 'expired', 'failed')),
	CONSTRAINT "assistant_pending_actions_tool_check" CHECK (char_length(tool) between 1 and 64),
	CONSTRAINT "assistant_pending_actions_args_check" CHECK (jsonb_typeof(args) = 'object'),
	CONSTRAINT "assistant_pending_actions_result_check" CHECK (result is null or (jsonb_typeof(result) = 'object' and pg_column_size(result) <= 65536)),
	CONSTRAINT "assistant_pending_actions_resolution_check" CHECK (coalesce((status = 'pending') = (resolved_at is null), false)),
	CONSTRAINT "assistant_pending_actions_expiry_check" CHECK (coalesce(expires_at > created_at, false))
);
--> statement-breakpoint
CREATE TABLE "assistant_usage" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"mode" text NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "assistant_usage_pkey" PRIMARY KEY("user_id","day","mode"),
	CONSTRAINT "assistant_usage_mode_check" CHECK (mode in ('help', 'reports')),
	CONSTRAINT "assistant_usage_count_check" CHECK (count >= 0)
);
--> statement-breakpoint
ALTER TABLE "assistant_consents" ADD CONSTRAINT "assistant_consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "public"."assistant_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_pending_actions" ADD CONSTRAINT "assistant_pending_actions_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "public"."assistant_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_pending_actions" ADD CONSTRAINT "assistant_pending_actions_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "public"."assistant_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_pending_actions" ADD CONSTRAINT "assistant_pending_actions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_conversations_updated_at_idx" ON "assistant_conversations" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "assistant_messages_conversation_id_created_at_idx" ON "assistant_messages" USING btree ("conversation_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "assistant_pending_actions_conversation_id_idx" ON "assistant_pending_actions" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "assistant_pending_actions_message_id_idx" ON "assistant_pending_actions" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "assistant_pending_actions_expires_at_idx" ON "assistant_pending_actions" USING btree ("expires_at") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "assistant_usage_day_idx" ON "assistant_usage" USING btree ("day");--> statement-breakpoint
CREATE TRIGGER assistant_conversations_set_updated_at BEFORE UPDATE ON "assistant_conversations" FOR EACH ROW EXECUTE FUNCTION set_updated_at();