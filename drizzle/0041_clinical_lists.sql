CREATE TABLE "allergies" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"substance" "citext" NOT NULL,
	"category" text NOT NULL,
	"severity" text NOT NULL,
	"reaction" text,
	"patient_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_locale" text DEFAULT 'pt' NOT NULL,
	"recorded_by" uuid NOT NULL,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"removed_by" uuid,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "allergies_source_check" CHECK (source in ('patient', 'doctor')),
	CONSTRAINT "allergies_source_locale_check" CHECK (source_locale in ('pt', 'en')),
	CONSTRAINT "allergies_confirmation_check" CHECK ((confirmed_by is null) = (confirmed_at is null) and (confirmed_at is null or confirmed_at >= created_at)),
	CONSTRAINT "allergies_removal_check" CHECK ((removed_by is null) = (removed_at is null) and (removed_at is null or removed_at >= coalesce(confirmed_at, created_at))),
	CONSTRAINT "allergies_source_rules_check" CHECK (coalesce((source = 'doctor' and confirmed_by = recorded_by and confirmed_at = created_at) or (source = 'patient' and recorded_by = patient_id), false)),
	CONSTRAINT "allergies_not_self_check" CHECK (confirmed_by <> patient_id),
	CONSTRAINT "allergies_substance_check" CHECK (char_length(substance) between 1 and 120 and substance ~ '\S' and substance = btrim(substance)),
	CONSTRAINT "allergies_category_check" CHECK (category in ('medication', 'food', 'environment', 'other')),
	CONSTRAINT "allergies_severity_check" CHECK (severity in ('mild', 'moderate', 'severe')),
	CONSTRAINT "allergies_reaction_check" CHECK (reaction is null or (char_length(reaction) <= 500 and reaction ~ '\S'))
);
--> statement-breakpoint
CREATE TABLE "allergy_statements" (
	"patient_id" uuid PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "allergy_statements_status_check" CHECK (status in ('no_known_allergies')),
	CONSTRAINT "allergy_statements_source_check" CHECK (source in ('patient', 'doctor')),
	CONSTRAINT "allergy_statements_source_rules_check" CHECK ((source = 'patient') = (recorded_by = patient_id))
);
--> statement-breakpoint
CREATE TABLE "medications" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"dose" text,
	"instructions" text,
	"started_on" date,
	"status" text NOT NULL,
	"stopped_on" date,
	"patient_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_locale" text DEFAULT 'pt' NOT NULL,
	"recorded_by" uuid NOT NULL,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"removed_by" uuid,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "medications_source_check" CHECK (source in ('patient', 'doctor')),
	CONSTRAINT "medications_source_locale_check" CHECK (source_locale in ('pt', 'en')),
	CONSTRAINT "medications_confirmation_check" CHECK ((confirmed_by is null) = (confirmed_at is null) and (confirmed_at is null or confirmed_at >= created_at)),
	CONSTRAINT "medications_removal_check" CHECK ((removed_by is null) = (removed_at is null) and (removed_at is null or removed_at >= coalesce(confirmed_at, created_at))),
	CONSTRAINT "medications_source_rules_check" CHECK (coalesce((source = 'doctor' and confirmed_by = recorded_by and confirmed_at = created_at) or (source = 'patient' and recorded_by = patient_id), false)),
	CONSTRAINT "medications_not_self_check" CHECK (confirmed_by <> patient_id),
	CONSTRAINT "medications_name_check" CHECK (char_length(name) between 1 and 120 and name ~ '\S'),
	CONSTRAINT "medications_dose_check" CHECK (dose is null or (char_length(dose) <= 60 and dose ~ '\S')),
	CONSTRAINT "medications_instructions_check" CHECK (instructions is null or (char_length(instructions) <= 300 and instructions ~ '\S')),
	CONSTRAINT "medications_status_check" CHECK (status in ('in_use', 'stopped')),
	CONSTRAINT "medications_stop_check" CHECK ((status = 'stopped') = (stopped_on is not null) and (stopped_on is null or started_on is null or stopped_on >= started_on))
);
--> statement-breakpoint
CREATE TABLE "problems" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"patient_id" uuid NOT NULL,
	"icd_code_id" uuid NOT NULL,
	"clinical_status" text NOT NULL,
	"resolved_on" date,
	"verification" text NOT NULL,
	"onset_on" date,
	"recorded_by" uuid NOT NULL,
	"origin_booking_id" uuid,
	"origin_booking_kind" text DEFAULT 'appointment' NOT NULL,
	"removed_by" uuid,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "problems_clinical_status_check" CHECK (clinical_status in ('active', 'resolved')),
	CONSTRAINT "problems_verification_check" CHECK (verification in ('hypothesis', 'confirmed')),
	CONSTRAINT "problems_origin_booking_kind_check" CHECK (origin_booking_kind = 'appointment'),
	CONSTRAINT "problems_resolution_check" CHECK ((clinical_status = 'resolved') = (resolved_on is not null) and (resolved_on is null or onset_on is null or resolved_on >= onset_on)),
	CONSTRAINT "problems_removal_check" CHECK ((removed_by is null) = (removed_at is null) and (removed_at is null or removed_at >= created_at)),
	CONSTRAINT "problems_not_self_check" CHECK (recorded_by <> patient_id)
);
--> statement-breakpoint
CREATE TABLE "icd_codes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code_system" text NOT NULL,
	"version" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "icd_codes_code_system_version_code_key" UNIQUE("code_system","version","code"),
	CONSTRAINT "icd_codes_code_system_check" CHECK (code_system in ('ICD-10')),
	CONSTRAINT "icd_codes_version_check" CHECK (char_length(version) between 1 and 40),
	CONSTRAINT "icd_codes_code_check" CHECK (code_system <> 'ICD-10' or code ~ '^[A-Z][0-9]{2}(\.[0-9])?$'),
	CONSTRAINT "icd_codes_name_check" CHECK (char_length(name) <= 300 and name ~ '\S')
);
--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_entity_type_check";--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_field_check";--> statement-breakpoint
ALTER TABLE "content_translations" DROP CONSTRAINT "content_translations_machine_only_check";--> statement-breakpoint
ALTER TABLE "allergies" ADD CONSTRAINT "allergies_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allergies" ADD CONSTRAINT "allergies_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allergies" ADD CONSTRAINT "allergies_confirmed_by_fkey" FOREIGN KEY ("confirmed_by") REFERENCES "public"."doctor_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allergies" ADD CONSTRAINT "allergies_removed_by_fkey" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allergy_statements" ADD CONSTRAINT "allergy_statements_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "allergy_statements" ADD CONSTRAINT "allergy_statements_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medications" ADD CONSTRAINT "medications_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medications" ADD CONSTRAINT "medications_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medications" ADD CONSTRAINT "medications_confirmed_by_fkey" FOREIGN KEY ("confirmed_by") REFERENCES "public"."doctor_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medications" ADD CONSTRAINT "medications_removed_by_fkey" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problems" ADD CONSTRAINT "problems_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problems" ADD CONSTRAINT "problems_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "public"."doctor_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problems" ADD CONSTRAINT "problems_removed_by_fkey" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problems" ADD CONSTRAINT "problems_icd_code_id_fkey" FOREIGN KEY ("icd_code_id") REFERENCES "public"."icd_codes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problems" ADD CONSTRAINT "problems_origin_booking_fkey" FOREIGN KEY ("origin_booking_id","origin_booking_kind","patient_id") REFERENCES "public"."bookings"("id","kind","patient_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "allergies_patient_id_created_at_idx" ON "allergies" USING btree ("patient_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE removed_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX "allergies_patient_id_substance_key" ON "allergies" USING btree ("patient_id","substance") WHERE removed_at is null;--> statement-breakpoint
CREATE INDEX "medications_patient_id_created_at_idx" ON "medications" USING btree ("patient_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE removed_at is null;--> statement-breakpoint
CREATE INDEX "problems_patient_id_created_at_idx" ON "problems" USING btree ("patient_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE removed_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX "problems_patient_id_icd_code_id_key" ON "problems" USING btree ("patient_id","icd_code_id") WHERE removed_at is null and clinical_status = 'active';--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_entity_type_check" CHECK (entity_type in ('specialty', 'unit', 'exam_type', 'announcement', 'booking', 'doctor_time_off', 'exam_result', 'unit_closure', 'visit_rating', 'clinical_note', 'exam_request', 'follow_up', 'allergy', 'medication'));--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_field_check" CHECK ((entity_type in ('specialty', 'unit', 'exam_type') and field = 'name' and (char_length(text) <= 80 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'exam_type' and field = 'preparation_notes' and (char_length(text) <= 1000 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'announcement' and field = 'title' and (char_length(text) <= 80 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'announcement' and field = 'body' and (char_length(text) <= 500 or (origin = 'machine' and char_length(text) <= 2000))) or (entity_type = 'booking' and field in ('notes', 'cancel_reason') and char_length(text) <= 2000) or (entity_type = 'doctor_time_off' and field = 'reason' and char_length(text) <= 2000) or (entity_type = 'exam_result' and field ~ '^item:[0-9a-f]{64}$' and char_length(text) <= 2000) or (entity_type = 'unit_closure' and field = 'reason' and char_length(text) <= 2000) or (entity_type = 'visit_rating' and field = 'comment' and char_length(text) <= 2000) or (entity_type = 'clinical_note' and field in ('chief_complaint', 'findings', 'plan', 'patient_instructions') and char_length(text) <= 8000) or (entity_type in ('exam_request', 'follow_up') and field = 'note' and char_length(text) <= 2000) or (entity_type = 'allergy' and field in ('substance', 'reaction') and char_length(text) <= 2000) or (entity_type = 'medication' and field = 'instructions' and char_length(text) <= 2000));--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_machine_only_check" CHECK (not (entity_type in ('booking', 'doctor_time_off', 'exam_result', 'unit_closure', 'visit_rating', 'clinical_note', 'exam_request', 'follow_up', 'allergy', 'medication')) or origin = 'machine');--> statement-breakpoint
CREATE TRIGGER allergies_set_updated_at BEFORE UPDATE ON "allergies" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER allergy_statements_set_updated_at BEFORE UPDATE ON "allergy_statements" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER problems_set_updated_at BEFORE UPDATE ON "problems" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER medications_set_updated_at BEFORE UPDATE ON "medications" FOR EACH ROW EXECUTE FUNCTION set_updated_at();