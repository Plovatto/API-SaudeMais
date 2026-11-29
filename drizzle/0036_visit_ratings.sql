CREATE TABLE "visit_ratings" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"score" smallint NOT NULL,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"comment" text,
	"comment_source_locale" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_ratings_score_check" CHECK (score between 1 and 5),
	CONSTRAINT "visit_ratings_tags_check" CHECK (tags <@ array['punctuality', 'attention', 'clarity', 'facility', 'booking_ease']::text[] and coalesce(array_ndims(tags), 1) = 1),
	CONSTRAINT "visit_ratings_comment_check" CHECK (char_length(comment) <= 500 and comment ~ '\S'),
	CONSTRAINT "visit_ratings_comment_source_locale_check" CHECK (comment_source_locale in ('pt', 'en')),
	CONSTRAINT "visit_ratings_source_locales_check" CHECK (comment is not null or comment_source_locale is null)
);
--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_entity_type_check";--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_field_check";--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_machine_only_check";--> statement-breakpoint
ALTER TABLE "visit_ratings" ADD CONSTRAINT "visit_ratings_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "visit_ratings_comment_created_at_idx" ON "visit_ratings" USING btree ("created_at" DESC NULLS LAST) WHERE comment is not null;--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_entity_type_check" CHECK (entity_type in ('specialty', 'unit', 'exam_type', 'announcement', 'booking', 'doctor_time_off', 'exam_result', 'unit_closure', 'visit_rating'));--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_field_check" CHECK ((entity_type in ('specialty', 'unit', 'exam_type') and field = 'name' and (char_length(text) <= 80 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'exam_type' and field = 'preparation_notes' and (char_length(text) <= 1000 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'announcement' and field = 'title' and (char_length(text) <= 80 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'announcement' and field = 'body' and (char_length(text) <= 500 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'booking' and field in ('notes', 'cancel_reason') and char_length(text) <= 2000) or (entity_type = 'doctor_time_off' and field = 'reason' and char_length(text) <= 2000) or (entity_type = 'exam_result' and field ~ '^item:[0-9a-f]{64}$' and char_length(text) <= 2000) or (entity_type = 'unit_closure' and field = 'reason' and char_length(text) <= 2000) or (entity_type = 'visit_rating' and field = 'comment' and char_length(text) <= 2000));--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_machine_only_check" CHECK (not (entity_type in ('booking', 'doctor_time_off', 'exam_result', 'unit_closure', 'visit_rating')) or origin = 'machine');--> statement-breakpoint
CREATE FUNCTION delete_booking_keyed_content_translations() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  DELETE FROM public.content_translations WHERE entity_type = TG_ARGV[0] AND entity_id = OLD.booking_id;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER visit_ratings_delete_content_translations AFTER DELETE ON "visit_ratings" FOR EACH ROW EXECUTE FUNCTION delete_booking_keyed_content_translations('visit_rating');--> statement-breakpoint
CREATE TRIGGER visit_ratings_immutable BEFORE UPDATE ON "visit_ratings" FOR EACH ROW EXECUTE FUNCTION reject_update();
