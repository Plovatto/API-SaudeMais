ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_entity_type_check";--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_field_check";--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "notes_source_locale" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "cancel_reason_source_locale" text;--> statement-breakpoint
ALTER TABLE "doctor_time_off" ADD COLUMN "id" uuid DEFAULT uuidv7() NOT NULL;--> statement-breakpoint
ALTER TABLE "doctor_time_off" ADD COLUMN "source_locale" text;--> statement-breakpoint
ALTER TABLE "doctor_time_off" ADD CONSTRAINT "doctor_time_off_id_key" UNIQUE("id");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_notes_source_locale_check" CHECK (notes_source_locale in ('pt', 'en')) NOT VALID;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_cancel_reason_source_locale_check" CHECK (cancel_reason_source_locale in ('pt', 'en')) NOT VALID;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_source_locales_check" CHECK ((notes is not null or notes_source_locale is null) and (cancel_reason is not null or cancel_reason_source_locale is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_machine_only_check" CHECK (not (entity_type in ('booking', 'doctor_time_off', 'exam_result')) or origin = 'machine');--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_entity_type_check" CHECK (entity_type in ('specialty', 'unit', 'exam_type', 'announcement', 'booking', 'doctor_time_off', 'exam_result'));--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_field_check" CHECK ((entity_type in ('specialty', 'unit', 'exam_type') and field = 'name' and (char_length(text) <= 80 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'exam_type' and field = 'preparation_notes' and (char_length(text) <= 1000 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'announcement' and field = 'title' and (char_length(text) <= 80 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'announcement' and field = 'body' and (char_length(text) <= 500 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'booking' and field in ('notes', 'cancel_reason') and char_length(text) <= 2000) or (entity_type = 'doctor_time_off' and field = 'reason' and char_length(text) <= 2000) or (entity_type = 'exam_result' and field ~ '^item:[0-9a-f]{64}$' and char_length(text) <= 2000));--> statement-breakpoint
ALTER TABLE "doctor_time_off" ADD CONSTRAINT "doctor_time_off_source_locale_check" CHECK (source_locale in ('pt', 'en'));--> statement-breakpoint
ALTER TABLE "doctor_time_off" ADD CONSTRAINT "doctor_time_off_source_locales_check" CHECK (reason is not null or source_locale is null);--> statement-breakpoint
ALTER TABLE "bookings" VALIDATE CONSTRAINT "bookings_notes_source_locale_check";--> statement-breakpoint
ALTER TABLE "bookings" VALIDATE CONSTRAINT "bookings_cancel_reason_source_locale_check";--> statement-breakpoint
ALTER TABLE "bookings" VALIDATE CONSTRAINT "bookings_source_locales_check";--> statement-breakpoint
CREATE FUNCTION delete_machine_content_translations() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  DELETE FROM public.content_translations WHERE entity_type = TG_ARGV[0] AND entity_id = OLD.id AND field = TG_ARGV[1] AND origin = 'machine';
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER bookings_delete_content_translations AFTER DELETE ON "bookings" FOR EACH ROW EXECUTE FUNCTION delete_content_translations('booking');--> statement-breakpoint
CREATE TRIGGER doctor_time_off_delete_content_translations AFTER DELETE ON "doctor_time_off" FOR EACH ROW EXECUTE FUNCTION delete_content_translations('doctor_time_off');--> statement-breakpoint
CREATE TRIGGER exam_results_delete_content_translations AFTER DELETE ON "exam_results" FOR EACH ROW EXECUTE FUNCTION delete_content_translations('exam_result');--> statement-breakpoint
CREATE TRIGGER bookings_notes_machine_translations AFTER UPDATE OF notes ON "bookings" FOR EACH ROW WHEN (OLD.notes IS DISTINCT FROM NEW.notes) EXECUTE FUNCTION delete_machine_content_translations('booking', 'notes');--> statement-breakpoint
CREATE TRIGGER bookings_cancel_reason_machine_translations AFTER UPDATE OF cancel_reason ON "bookings" FOR EACH ROW WHEN (OLD.cancel_reason IS DISTINCT FROM NEW.cancel_reason) EXECUTE FUNCTION delete_machine_content_translations('booking', 'cancel_reason');--> statement-breakpoint
CREATE TRIGGER doctor_time_off_reason_machine_translations AFTER UPDATE OF reason ON "doctor_time_off" FOR EACH ROW WHEN (OLD.reason IS DISTINCT FROM NEW.reason) EXECUTE FUNCTION delete_machine_content_translations('doctor_time_off', 'reason');--> statement-breakpoint
CREATE TRIGGER announcements_title_machine_translations AFTER UPDATE OF title ON "announcements" FOR EACH ROW WHEN (OLD.title IS DISTINCT FROM NEW.title) EXECUTE FUNCTION delete_machine_content_translations('announcement', 'title');--> statement-breakpoint
CREATE TRIGGER announcements_body_machine_translations AFTER UPDATE OF body ON "announcements" FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body) EXECUTE FUNCTION delete_machine_content_translations('announcement', 'body');
