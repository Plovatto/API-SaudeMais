CREATE TABLE "unit_closures" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"unit_id" uuid,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"source_locale" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_closures_unit_period_key" UNIQUE NULLS NOT DISTINCT("unit_id","starts_on","ends_on"),
	CONSTRAINT "unit_closures_period_check" CHECK (ends_on >= starts_on and ends_on - starts_on < 60),
	CONSTRAINT "unit_closures_kind_check" CHECK (kind in ('holiday', 'maintenance', 'other')),
	CONSTRAINT "unit_closures_reason_check" CHECK (char_length(reason) between 1 and 200 and reason ~ '\S'),
	CONSTRAINT "unit_closures_source_locale_check" CHECK (source_locale in ('pt', 'en'))
);
--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_entity_type_check";--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_field_check";--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_machine_only_check";--> statement-breakpoint
ALTER TABLE "unit_closures" ADD CONSTRAINT "unit_closures_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_closures" ADD CONSTRAINT "unit_closures_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookings_unit_id_starts_at_idx" ON "bookings" USING btree ("unit_id","starts_at") WHERE status in ('pending', 'confirmed');--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_entity_type_check" CHECK (entity_type in ('specialty', 'unit', 'exam_type', 'announcement', 'booking', 'doctor_time_off', 'exam_result', 'unit_closure'));--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_field_check" CHECK ((entity_type in ('specialty', 'unit', 'exam_type') and field = 'name' and (char_length(text) <= 80 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'exam_type' and field = 'preparation_notes' and (char_length(text) <= 1000 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'announcement' and field = 'title' and (char_length(text) <= 80 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'announcement' and field = 'body' and (char_length(text) <= 500 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'booking' and field in ('notes', 'cancel_reason') and char_length(text) <= 2000) or (entity_type = 'doctor_time_off' and field = 'reason' and char_length(text) <= 2000) or (entity_type = 'exam_result' and field ~ '^item:[0-9a-f]{64}$' and char_length(text) <= 2000) or (entity_type = 'unit_closure' and field = 'reason' and char_length(text) <= 2000));--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_machine_only_check" CHECK (not (entity_type in ('booking', 'doctor_time_off', 'exam_result', 'unit_closure')) or origin = 'machine');