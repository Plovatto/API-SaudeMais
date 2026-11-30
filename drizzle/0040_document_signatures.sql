CREATE TABLE "document_signatures" (
	"document_id" uuid PRIMARY KEY NOT NULL,
	"digest" text NOT NULL,
	"signer" jsonb NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"cancelled_at" timestamp with time zone,
	"client_id" uuid,
	"signature" text,
	"certificate" text,
	"certificate_serial" text,
	"certificate_subject" text,
	"certificate_issuer" text,
	"signed_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	CONSTRAINT "document_signatures_certificate_serial_key" UNIQUE("certificate_serial"),
	CONSTRAINT "document_signatures_digest_check" CHECK (digest ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "document_signatures_signer_check" CHECK (jsonb_typeof(signer) = 'object' and octet_length(signer::text) <= 512 and jsonb_typeof(signer->'fullName') = 'string' and jsonb_typeof(signer->'council') = 'string' and jsonb_typeof(signer->'registryNumber') = 'string' and jsonb_typeof(signer->'registryUf') = 'string'),
	CONSTRAINT "document_signatures_state_check" CHECK (num_nulls(client_id, signature, certificate, certificate_serial, certificate_subject, certificate_issuer, signed_at, received_at) in (0, 8)),
	CONSTRAINT "document_signatures_cancelled_check" CHECK (cancelled_at is null or (signature is null and cancelled_at >= requested_at)),
	CONSTRAINT "document_signatures_signature_check" CHECK (signature ~ '^[A-Za-z0-9+/]{85}[AQgw]==$'),
	CONSTRAINT "document_signatures_certificate_check" CHECK (char_length(certificate) <= 4000 and certificate ~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$'),
	CONSTRAINT "document_signatures_certificate_serial_check" CHECK (certificate_serial ~ '^[0-9a-f]{32}$'),
	CONSTRAINT "document_signatures_certificate_subject_check" CHECK (char_length(certificate_subject) between 1 and 300),
	CONSTRAINT "document_signatures_certificate_issuer_check" CHECK (char_length(certificate_issuer) between 1 and 120),
	CONSTRAINT "document_signatures_received_check" CHECK (received_at >= requested_at)
);
--> statement-breakpoint
ALTER TABLE "clinical_documents" DROP CONSTRAINT "clinical_documents_payload_check";--> statement-breakpoint
ALTER TABLE "clinical_documents" DISABLE TRIGGER clinical_documents_revoke_only;--> statement-breakpoint
UPDATE "clinical_documents" SET payload = payload || '{"type":"simple"}'::jsonb WHERE kind = 'prescription' AND NOT payload ? 'type';--> statement-breakpoint
ALTER TABLE "clinical_documents" ENABLE TRIGGER clinical_documents_revoke_only;--> statement-breakpoint
ALTER TABLE "integration_clients" ADD COLUMN "scope" text DEFAULT 'lab' NOT NULL;--> statement-breakpoint
ALTER TABLE "document_signatures" ADD CONSTRAINT "document_signatures_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."clinical_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signatures" ADD CONSTRAINT "document_signatures_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."integration_clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_signatures_pending_idx" ON "document_signatures" USING btree ("requested_at","document_id") WHERE signature is null and cancelled_at is null;--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD CONSTRAINT "clinical_documents_payload_check" CHECK (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 16384 and coalesce(((kind = 'prescription' and case when jsonb_typeof(payload->'items') = 'array' then jsonb_array_length(payload->'items') between 1 and 20 else false end and case payload->>'type' when 'simple' then not payload ?| array['patientAge', 'patientSex', 'patientAddress'] when 'antimicrobial' then case when jsonb_typeof(payload->'patientAge') = 'number' then (payload->>'patientAge')::numeric between 0 and 130 and (payload->>'patientAge')::numeric % 1 = 0 else false end and coalesce(payload->>'patientSex' in ('female', 'male'), false) and not payload ?| array['patientAddress'] when 'special_control' then case when jsonb_typeof(payload->'patientAddress') = 'string' then char_length(payload->>'patientAddress') between 5 and 200 else false end and not payload ?| array['patientAge', 'patientSex'] else false end) or (kind = 'certificate' and payload->>'startDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and case when jsonb_typeof(payload->'days') = 'number' then (payload->>'days')::numeric between 1 and 90 and (payload->>'days')::numeric % 1 = 0 else false end and payload->'includeCid' in ('true', 'false') and jsonb_typeof(payload->'cid') = case when payload->'includeCid' = 'true' then 'string' else 'null' end) or (kind = 'attendance_declaration' and jsonb_typeof(payload->'startsAt') = 'string' and jsonb_typeof(payload->'endsAt') = 'string')), false));--> statement-breakpoint
ALTER TABLE "integration_clients" ADD CONSTRAINT "integration_clients_scope_check" CHECK (scope in ('lab', 'signature'));--> statement-breakpoint
CREATE FUNCTION document_signatures_settle_once() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.signature IS NOT NULL OR OLD.cancelled_at IS NOT NULL
    OR to_jsonb(NEW) - array['client_id', 'signature', 'certificate', 'certificate_serial', 'certificate_subject', 'certificate_issuer', 'signed_at', 'received_at', 'cancelled_at'] IS DISTINCT FROM to_jsonb(OLD) - array['client_id', 'signature', 'certificate', 'certificate_serial', 'certificate_subject', 'certificate_issuer', 'signed_at', 'received_at', 'cancelled_at'] THEN
    RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER document_signatures_settle_once BEFORE UPDATE ON "document_signatures" FOR EACH ROW EXECUTE FUNCTION document_signatures_settle_once();--> statement-breakpoint
CREATE TRIGGER document_signatures_no_delete BEFORE DELETE ON "document_signatures" FOR EACH ROW EXECUTE FUNCTION reject_update();