ALTER TABLE "bookings" ADD CONSTRAINT "bookings_id_kind_patient_id_key" UNIQUE("id","kind","patient_id");--> statement-breakpoint
CREATE TABLE "clinical_notes" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"booking_kind" text DEFAULT 'appointment' NOT NULL,
	"chief_complaint" text,
	"findings" text,
	"plan" text,
	"patient_instructions" text,
	"source_locale" text DEFAULT 'pt' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinical_notes_booking_kind_check" CHECK (booking_kind = 'appointment'),
	CONSTRAINT "clinical_notes_chief_complaint_check" CHECK (chief_complaint is null or (char_length(chief_complaint) <= 2000 and chief_complaint ~ '\S')),
	CONSTRAINT "clinical_notes_findings_check" CHECK (findings is null or (char_length(findings) <= 4000 and findings ~ '\S')),
	CONSTRAINT "clinical_notes_plan_check" CHECK (plan is null or (char_length(plan) <= 4000 and plan ~ '\S')),
	CONSTRAINT "clinical_notes_patient_instructions_check" CHECK (patient_instructions is null or (char_length(patient_instructions) <= 2000 and patient_instructions ~ '\S')),
	CONSTRAINT "clinical_notes_present_check" CHECK (coalesce(chief_complaint, findings, plan, patient_instructions) is not null),
	CONSTRAINT "clinical_notes_source_locale_check" CHECK (source_locale in ('pt', 'en'))
);
--> statement-breakpoint
CREATE TABLE "exam_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid NOT NULL,
	"booking_kind" text DEFAULT 'appointment' NOT NULL,
	"patient_id" uuid NOT NULL,
	"exam_type_id" uuid NOT NULL,
	"note" text,
	"note_source_locale" text,
	"fulfilled_booking_id" uuid,
	"fulfilled_booking_kind" text DEFAULT 'exam' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exam_requests_fulfilled_booking_id_key" UNIQUE("fulfilled_booking_id"),
	CONSTRAINT "exam_requests_booking_exam_type_key" UNIQUE("booking_id","exam_type_id"),
	CONSTRAINT "exam_requests_booking_kind_check" CHECK (booking_kind = 'appointment'),
	CONSTRAINT "exam_requests_fulfilled_booking_kind_check" CHECK (fulfilled_booking_kind = 'exam'),
	CONSTRAINT "exam_requests_note_check" CHECK (note is null or (char_length(note) <= 500 and note ~ '\S')),
	CONSTRAINT "exam_requests_note_source_locale_check" CHECK (note_source_locale in ('pt', 'en')),
	CONSTRAINT "exam_requests_source_locales_check" CHECK (note is not null or note_source_locale is null)
);
--> statement-breakpoint
CREATE TABLE "follow_up_recommendations" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"booking_kind" text DEFAULT 'appointment' NOT NULL,
	"patient_id" uuid NOT NULL,
	"specialty_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"note" text,
	"note_source_locale" text,
	"fulfilled_booking_id" uuid,
	"fulfilled_booking_kind" text DEFAULT 'appointment' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "follow_up_recommendations_fulfilled_booking_id_key" UNIQUE("fulfilled_booking_id"),
	CONSTRAINT "follow_up_recommendations_booking_kind_check" CHECK (booking_kind = 'appointment'),
	CONSTRAINT "follow_up_recommendations_fulfilled_booking_kind_check" CHECK (fulfilled_booking_kind = 'appointment'),
	CONSTRAINT "follow_up_recommendations_not_self_check" CHECK (fulfilled_booking_id <> booking_id),
	CONSTRAINT "follow_up_recommendations_note_check" CHECK (note is null or (char_length(note) <= 500 and note ~ '\S')),
	CONSTRAINT "follow_up_recommendations_note_source_locale_check" CHECK (note_source_locale in ('pt', 'en')),
	CONSTRAINT "follow_up_recommendations_source_locales_check" CHECK (note is not null or note_source_locale is null)
);
--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_entity_type_check";--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_field_check";--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_machine_only_check";--> statement-breakpoint
ALTER TABLE "email_preferences" DROP CONSTRAINT "email_preferences_topic_check";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check";--> statement-breakpoint
ALTER TABLE "clinical_notes" ADD CONSTRAINT "clinical_notes_booking_kind_fkey" FOREIGN KEY ("booking_id","booking_kind") REFERENCES "public"."bookings"("id","kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_requests" ADD CONSTRAINT "exam_requests_booking_fkey" FOREIGN KEY ("booking_id","booking_kind","patient_id") REFERENCES "public"."bookings"("id","kind","patient_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_requests" ADD CONSTRAINT "exam_requests_fulfilled_booking_fkey" FOREIGN KEY ("fulfilled_booking_id","fulfilled_booking_kind","patient_id") REFERENCES "public"."bookings"("id","kind","patient_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_requests" ADD CONSTRAINT "exam_requests_exam_type_id_fkey" FOREIGN KEY ("exam_type_id") REFERENCES "public"."exam_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_recommendations" ADD CONSTRAINT "follow_up_recommendations_booking_fkey" FOREIGN KEY ("booking_id","booking_kind","patient_id") REFERENCES "public"."bookings"("id","kind","patient_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_recommendations" ADD CONSTRAINT "follow_up_recommendations_fulfilled_booking_fkey" FOREIGN KEY ("fulfilled_booking_id","fulfilled_booking_kind","patient_id") REFERENCES "public"."bookings"("id","kind","patient_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_recommendations" ADD CONSTRAINT "follow_up_recommendations_specialty_id_fkey" FOREIGN KEY ("specialty_id") REFERENCES "public"."specialties"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "exam_requests_patient_id_created_at_idx" ON "exam_requests" USING btree ("patient_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "follow_up_recommendations_patient_id_due_on_idx" ON "follow_up_recommendations" USING btree ("patient_id","due_on");--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_entity_type_check" CHECK (entity_type in ('specialty', 'unit', 'exam_type', 'announcement', 'booking', 'doctor_time_off', 'exam_result', 'unit_closure', 'visit_rating', 'clinical_note', 'exam_request', 'follow_up'));--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_field_check" CHECK ((entity_type in ('specialty', 'unit', 'exam_type') and field = 'name' and (char_length(text) <= 80 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'exam_type' and field = 'preparation_notes' and (char_length(text) <= 1000 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'announcement' and field = 'title' and (char_length(text) <= 80 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'announcement' and field = 'body' and (char_length(text) <= 500 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'booking' and field in ('notes', 'cancel_reason') and char_length(text) <= 2000) or (entity_type = 'doctor_time_off' and field = 'reason' and char_length(text) <= 2000) or (entity_type = 'exam_result' and field ~ '^item:[0-9a-f]{64}$' and char_length(text) <= 2000) or (entity_type = 'unit_closure' and field = 'reason' and char_length(text) <= 2000) or (entity_type = 'visit_rating' and field = 'comment' and char_length(text) <= 2000) or (entity_type = 'clinical_note' and field in ('chief_complaint', 'findings', 'plan', 'patient_instructions') and char_length(text) <= 8000) or (entity_type in ('exam_request', 'follow_up') and field = 'note' and char_length(text) <= 2000));--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_machine_only_check" CHECK (not (entity_type in ('booking', 'doctor_time_off', 'exam_result', 'unit_closure', 'visit_rating', 'clinical_note', 'exam_request', 'follow_up')) or origin = 'machine');--> statement-breakpoint
ALTER TABLE "email_preferences" ADD CONSTRAINT "email_preferences_topic_check" CHECK (topic in ('booking_reminder', 'booking_decision', 'exam_result', 'appointment_request', 'appointment_cancellation', 'user_registration', 'clinical_document', 'care_plan'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check" CHECK (type in ('appointment_requested', 'appointment_rescheduled', 'appointment_cancelled_by_patient', 'appointment_confirmed', 'appointment_cancelled', 'appointment_expired', 'exam_result_available', 'user_registered', 'document_issued', 'exam_requested', 'follow_up_suggested'));--> statement-breakpoint
CREATE TRIGGER clinical_notes_set_updated_at BEFORE UPDATE ON "clinical_notes" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER exam_requests_set_updated_at BEFORE UPDATE ON "exam_requests" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER follow_up_recommendations_set_updated_at BEFORE UPDATE ON "follow_up_recommendations" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
