CREATE TABLE "attendance_tokens" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "attendance_tokens_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "attendance_tokens_token_hash_check" CHECK (token_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "attendance_tokens_period_check" CHECK (expires_at > created_at),
	CONSTRAINT "attendance_tokens_used_check" CHECK (used_at is null or used_at >= created_at)
);
--> statement-breakpoint
ALTER TABLE "booking_events" DROP CONSTRAINT "booking_events_event_type_check";--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "attendance_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "attendance_tokens" ADD CONSTRAINT "attendance_tokens_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_tokens_booking_id_created_at_idx" ON "attendance_tokens" USING btree ("booking_id","created_at");--> statement-breakpoint
CREATE INDEX "attendance_tokens_expires_at_idx" ON "attendance_tokens" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_event_type_check" CHECK (event_type in ('created', 'rescheduled', 'confirmed', 'cancelled', 'completed', 'no_show', 'expired', 'result_received', 'attendance_confirmed'));--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_attendance_check" CHECK (attendance_confirmed_at is null or (status in ('confirmed', 'completed', 'no_show') and attendance_confirmed_at < starts_at));