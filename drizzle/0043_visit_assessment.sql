CREATE TABLE "clinical_note_addenda" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid NOT NULL,
	"booking_kind" text DEFAULT 'appointment' NOT NULL,
	"author_id" uuid NOT NULL,
	"text" text NOT NULL,
	"source_locale" text DEFAULT 'pt' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinical_note_addenda_booking_kind_check" CHECK (booking_kind = 'appointment'),
	CONSTRAINT "clinical_note_addenda_text_check" CHECK (text is null or (char_length(text) <= 2000 and text ~ '\S')),
	CONSTRAINT "clinical_note_addenda_source_locale_check" CHECK (source_locale in ('pt', 'en'))
);
--> statement-breakpoint
CREATE TABLE "clinical_note_diagnoses" (
	"booking_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"position" integer NOT NULL,
	"icd_code_id" uuid NOT NULL,
	"verification" text NOT NULL,
	CONSTRAINT "clinical_note_diagnoses_pkey" PRIMARY KEY("booking_id","version","position"),
	CONSTRAINT "clinical_note_diagnoses_booking_id_version_icd_code_id_key" UNIQUE("booking_id","version","icd_code_id"),
	CONSTRAINT "clinical_note_diagnoses_position_check" CHECK (position between 1 and 3),
	CONSTRAINT "clinical_note_diagnoses_verification_check" CHECK (verification in ('hypothesis', 'confirmed'))
);
--> statement-breakpoint
CREATE TABLE "clinical_note_versions" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid NOT NULL,
	"booking_kind" text DEFAULT 'appointment' NOT NULL,
	"version" integer NOT NULL,
	"prior_version" integer GENERATED ALWAYS AS (nullif(version - 1, 0)) STORED,
	"author_id" uuid NOT NULL,
	"chief_complaint" text,
	"findings" text,
	"plan" text,
	"patient_instructions" text,
	"assessment" text,
	"source_locale" text DEFAULT 'pt' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinical_note_versions_pkey" PRIMARY KEY("booking_id","version"),
	CONSTRAINT "clinical_note_versions_id_key" UNIQUE("id"),
	CONSTRAINT "clinical_note_versions_booking_kind_check" CHECK (booking_kind = 'appointment'),
	CONSTRAINT "clinical_note_versions_version_check" CHECK (version between 1 and 20),
	CONSTRAINT "clinical_note_versions_chief_complaint_check" CHECK (chief_complaint is null or (char_length(chief_complaint) <= 2000 and chief_complaint ~ '\S')),
	CONSTRAINT "clinical_note_versions_findings_check" CHECK (findings is null or (char_length(findings) <= 4000 and findings ~ '\S')),
	CONSTRAINT "clinical_note_versions_plan_check" CHECK (plan is null or (char_length(plan) <= 4000 and plan ~ '\S')),
	CONSTRAINT "clinical_note_versions_patient_instructions_check" CHECK (patient_instructions is null or (char_length(patient_instructions) <= 2000 and patient_instructions ~ '\S')),
	CONSTRAINT "clinical_note_versions_assessment_check" CHECK (assessment is null or (char_length(assessment) <= 4000 and assessment ~ '\S')),
	CONSTRAINT "clinical_note_versions_present_check" CHECK (coalesce(chief_complaint, findings, plan, patient_instructions, assessment) is not null),
	CONSTRAINT "clinical_note_versions_source_locale_check" CHECK (source_locale in ('pt', 'en'))
);
--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_entity_type_check";--> statement-breakpoint
DELETE FROM "content_translations" WHERE entity_type = 'clinical_note';--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_field_check";--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_machine_only_check";--> statement-breakpoint
ALTER TABLE "clinical_notes" DROP CONSTRAINT "clinical_notes_chief_complaint_check";--> statement-breakpoint
ALTER TABLE "clinical_notes" DROP CONSTRAINT "clinical_notes_findings_check";--> statement-breakpoint
ALTER TABLE "clinical_notes" DROP CONSTRAINT "clinical_notes_plan_check";--> statement-breakpoint
ALTER TABLE "clinical_notes" DROP CONSTRAINT "clinical_notes_patient_instructions_check";--> statement-breakpoint
ALTER TABLE "clinical_notes" DROP CONSTRAINT "clinical_notes_present_check";--> statement-breakpoint
ALTER TABLE "clinical_notes" DROP CONSTRAINT "clinical_notes_source_locale_check";--> statement-breakpoint
ALTER TABLE "clinical_notes" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
INSERT INTO "clinical_note_versions" ("booking_id", "version", "author_id", "chief_complaint", "findings", "plan", "patient_instructions", "source_locale", "created_at") SELECT n.booking_id, 1, b.doctor_id, n.chief_complaint, n.findings, n.plan, n.patient_instructions, n.source_locale, n.updated_at FROM "clinical_notes" n JOIN "bookings" b ON b.id = n.booking_id;--> statement-breakpoint
ALTER TABLE "clinical_note_addenda" ADD CONSTRAINT "clinical_note_addenda_booking_kind_fkey" FOREIGN KEY ("booking_id","booking_kind") REFERENCES "public"."bookings"("id","kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_note_addenda" ADD CONSTRAINT "clinical_note_addenda_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_note_diagnoses" ADD CONSTRAINT "clinical_note_diagnoses_booking_id_version_fkey" FOREIGN KEY ("booking_id","version") REFERENCES "public"."clinical_note_versions"("booking_id","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_note_diagnoses" ADD CONSTRAINT "clinical_note_diagnoses_icd_code_id_fkey" FOREIGN KEY ("icd_code_id") REFERENCES "public"."icd_codes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_note_versions" ADD CONSTRAINT "clinical_note_versions_booking_kind_fkey" FOREIGN KEY ("booking_id","booking_kind") REFERENCES "public"."bookings"("id","kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_note_versions" ADD CONSTRAINT "clinical_note_versions_prior_version_fkey" FOREIGN KEY ("booking_id","prior_version") REFERENCES "public"."clinical_note_versions"("booking_id","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_note_versions" ADD CONSTRAINT "clinical_note_versions_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clinical_note_addenda_booking_id_created_at_idx" ON "clinical_note_addenda" USING btree ("booking_id","created_at","id");--> statement-breakpoint
CREATE INDEX "clinical_note_diagnoses_icd_code_id_idx" ON "clinical_note_diagnoses" USING btree ("icd_code_id");--> statement-breakpoint
ALTER TABLE "clinical_notes" ADD CONSTRAINT "clinical_notes_booking_id_version_fkey" FOREIGN KEY ("booking_id","version") REFERENCES "public"."clinical_note_versions"("booking_id","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_entity_type_check" CHECK (entity_type in ('specialty', 'unit', 'exam_type', 'announcement', 'booking', 'doctor_time_off', 'exam_result', 'unit_closure', 'visit_rating', 'clinical_note_version', 'exam_request', 'follow_up', 'clinical_note_addendum', 'allergy', 'medication'));--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_field_check" CHECK ((entity_type in ('specialty', 'unit', 'exam_type') and field = 'name' and (char_length(text) <= 80 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'exam_type' and field = 'preparation_notes' and (char_length(text) <= 1000 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'announcement' and field = 'title' and (char_length(text) <= 80 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'announcement' and field = 'body' and (char_length(text) <= 500 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'booking' and field in ('notes', 'cancel_reason') and char_length(text) <= 2000) or (entity_type = 'doctor_time_off' and field = 'reason' and char_length(text) <= 2000) or (entity_type = 'exam_result' and field ~ '^item:[0-9a-f]{64}$' and char_length(text) <= 2000) or (entity_type = 'unit_closure' and field = 'reason' and char_length(text) <= 2000) or (entity_type = 'visit_rating' and field = 'comment' and char_length(text) <= 2000) or (entity_type = 'clinical_note_version' and field in ('chief_complaint', 'findings', 'plan', 'patient_instructions', 'assessment') and char_length(text) <= 8000) or (entity_type in ('exam_request', 'follow_up') and field = 'note' and char_length(text) <= 2000) or (entity_type = 'clinical_note_addendum' and field = 'text' and char_length(text) <= 8000) or (entity_type = 'allergy' and field in ('substance', 'reaction') and char_length(text) <= 2000) or (entity_type = 'medication' and field = 'instructions' and char_length(text) <= 2000));--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_machine_only_check" CHECK (not (entity_type in ('booking', 'doctor_time_off', 'exam_result', 'unit_closure', 'visit_rating', 'clinical_note_version', 'exam_request', 'follow_up', 'clinical_note_addendum', 'allergy', 'medication')) or origin = 'machine');--> statement-breakpoint
ALTER TABLE "clinical_notes" DROP COLUMN "chief_complaint";--> statement-breakpoint
ALTER TABLE "clinical_notes" DROP COLUMN "findings";--> statement-breakpoint
ALTER TABLE "clinical_notes" DROP COLUMN "plan";--> statement-breakpoint
ALTER TABLE "clinical_notes" DROP COLUMN "patient_instructions";--> statement-breakpoint
ALTER TABLE "clinical_notes" DROP COLUMN "source_locale";--> statement-breakpoint
CREATE FUNCTION advance_clinical_note_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.booking_id <> OLD.booking_id OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'clinical_notes only move to the next version' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER clinical_notes_advance_version BEFORE UPDATE ON "clinical_notes" FOR EACH ROW EXECUTE FUNCTION advance_clinical_note_version();--> statement-breakpoint
CREATE TRIGGER clinical_notes_no_delete BEFORE DELETE ON "clinical_notes" FOR EACH ROW EXECUTE FUNCTION reject_update();--> statement-breakpoint
CREATE TRIGGER clinical_note_versions_immutable BEFORE UPDATE ON "clinical_note_versions" FOR EACH ROW EXECUTE FUNCTION reject_update();--> statement-breakpoint
CREATE TRIGGER clinical_note_versions_no_delete BEFORE DELETE ON "clinical_note_versions" FOR EACH ROW EXECUTE FUNCTION reject_update();--> statement-breakpoint
CREATE TRIGGER clinical_note_addenda_immutable BEFORE UPDATE ON "clinical_note_addenda" FOR EACH ROW EXECUTE FUNCTION reject_update();--> statement-breakpoint
CREATE TRIGGER clinical_note_addenda_no_delete BEFORE DELETE ON "clinical_note_addenda" FOR EACH ROW EXECUTE FUNCTION reject_update();--> statement-breakpoint
CREATE FUNCTION check_clinical_note_diagnosis() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM clinical_note_versions v
    WHERE v.booking_id = NEW.booking_id AND v.version = NEW.version AND v.xmin = pg_current_xact_id()::xid
  ) THEN
    RAISE EXCEPTION 'clinical note diagnoses are written with their version' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER clinical_note_diagnoses_with_version BEFORE INSERT ON "clinical_note_diagnoses" FOR EACH ROW EXECUTE FUNCTION check_clinical_note_diagnosis();--> statement-breakpoint
CREATE TRIGGER clinical_note_diagnoses_immutable BEFORE UPDATE ON "clinical_note_diagnoses" FOR EACH ROW EXECUTE FUNCTION reject_update();--> statement-breakpoint
CREATE TRIGGER clinical_note_diagnoses_no_delete BEFORE DELETE ON "clinical_note_diagnoses" FOR EACH ROW EXECUTE FUNCTION reject_update();
