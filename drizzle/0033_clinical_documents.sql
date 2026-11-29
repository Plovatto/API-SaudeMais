CREATE TABLE "clinical_documents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid NOT NULL,
	"booking_kind" text DEFAULT 'appointment' NOT NULL,
	"doctor_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"verification_code" text NOT NULL,
	"locale" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	CONSTRAINT "clinical_documents_verification_code_key" UNIQUE("verification_code"),
	CONSTRAINT "clinical_documents_booking_kind_check" CHECK (booking_kind = 'appointment'),
	CONSTRAINT "clinical_documents_kind_check" CHECK (kind in ('prescription', 'certificate', 'attendance_declaration')),
	CONSTRAINT "clinical_documents_locale_check" CHECK (locale in ('pt', 'en')),
	CONSTRAINT "clinical_documents_verification_code_check" CHECK (verification_code ~ '^DOC-[0-9A-HJKMNP-TV-Z]{6}$'),
	CONSTRAINT "clinical_documents_payload_check" CHECK (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 16384 and coalesce(((kind = 'prescription' and case when jsonb_typeof(payload->'items') = 'array' then jsonb_array_length(payload->'items') between 1 and 20 else false end) or (kind = 'certificate' and payload->>'startDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and case when jsonb_typeof(payload->'days') = 'number' then (payload->>'days')::numeric between 1 and 90 and (payload->>'days')::numeric % 1 = 0 else false end and payload->'includeCid' in ('true', 'false') and jsonb_typeof(payload->'cid') = case when payload->'includeCid' = 'true' then 'string' else 'null' end) or (kind = 'attendance_declaration' and jsonb_typeof(payload->'startsAt') = 'string' and jsonb_typeof(payload->'endsAt') = 'string')), false)),
	CONSTRAINT "clinical_documents_revocation_check" CHECK ((revoked_at is null) = (revoke_reason is null) and (revoked_at is null or revoked_at >= issued_at)),
	CONSTRAINT "clinical_documents_revoke_reason_check" CHECK (char_length(revoke_reason) between 1 and 300),
	CONSTRAINT "clinical_documents_not_self_check" CHECK (doctor_id <> patient_id)
);
--> statement-breakpoint
ALTER TABLE "email_preferences" DROP CONSTRAINT "email_preferences_topic_check";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check";--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD CONSTRAINT "clinical_documents_booking_kind_fkey" FOREIGN KEY ("booking_id","booking_kind") REFERENCES "public"."bookings"("id","kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD CONSTRAINT "clinical_documents_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "public"."doctor_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD CONSTRAINT "clinical_documents_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clinical_documents_booking_id_issued_at_idx" ON "clinical_documents" USING btree ("booking_id","issued_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "clinical_documents_patient_id_issued_at_idx" ON "clinical_documents" USING btree ("patient_id","issued_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "email_preferences" ADD CONSTRAINT "email_preferences_topic_check" CHECK (topic in ('booking_reminder', 'booking_decision', 'exam_result', 'appointment_request', 'appointment_cancellation', 'user_registration', 'clinical_document'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check" CHECK (type in ('appointment_requested', 'appointment_rescheduled', 'appointment_cancelled_by_patient', 'appointment_confirmed', 'appointment_cancelled', 'appointment_expired', 'exam_result_available', 'user_registered', 'document_issued'));--> statement-breakpoint
CREATE FUNCTION clinical_documents_revoke_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL
    OR to_jsonb(NEW) - 'revoked_at' - 'revoke_reason' IS DISTINCT FROM to_jsonb(OLD) - 'revoked_at' - 'revoke_reason' THEN
    RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER clinical_documents_revoke_only BEFORE UPDATE ON "clinical_documents" FOR EACH ROW EXECUTE FUNCTION clinical_documents_revoke_only();--> statement-breakpoint
CREATE TRIGGER clinical_documents_no_delete BEFORE DELETE ON "clinical_documents" FOR EACH ROW EXECUTE FUNCTION reject_update();
