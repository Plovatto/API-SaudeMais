CREATE TABLE "content_translations" (
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"field" text NOT NULL,
	"locale" text NOT NULL,
	"text" text NOT NULL,
	"origin" text NOT NULL,
	"source_locale" text NOT NULL,
	"source_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_translations_pkey" PRIMARY KEY("entity_type","entity_id","field","locale"),
	CONSTRAINT "content_translations_entity_type_check" CHECK (entity_type in ('specialty', 'unit', 'exam_type', 'announcement')),
	CONSTRAINT "content_translations_field_check" CHECK ((entity_type in ('specialty', 'unit', 'exam_type') and field = 'name' and char_length(text) <= 80) or (entity_type = 'exam_type' and field = 'preparation_notes' and char_length(text) <= 1000) or (entity_type = 'announcement' and field = 'title' and char_length(text) <= 80) or (entity_type = 'announcement' and field = 'body' and char_length(text) <= 500)),
	CONSTRAINT "content_translations_locale_check" CHECK (locale in ('pt', 'en')),
	CONSTRAINT "content_translations_source_locale_check" CHECK (source_locale in ('pt', 'en')),
	CONSTRAINT "content_translations_locales_check" CHECK (source_locale <> locale),
	CONSTRAINT "content_translations_origin_check" CHECK (origin in ('human', 'machine')),
	CONSTRAINT "content_translations_text_check" CHECK (text ~ '\S'),
	CONSTRAINT "content_translations_source_hash_check" CHECK (source_hash ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN "source_locale" text DEFAULT 'pt' NOT NULL;--> statement-breakpoint
ALTER TABLE "exam_types" ADD COLUMN "source_locale" text DEFAULT 'pt' NOT NULL;--> statement-breakpoint
ALTER TABLE "specialties" ADD COLUMN "source_locale" text DEFAULT 'pt' NOT NULL;--> statement-breakpoint
ALTER TABLE "units" ADD COLUMN "source_locale" text DEFAULT 'pt' NOT NULL;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_source_locale_check" CHECK (source_locale in ('pt', 'en'));--> statement-breakpoint
ALTER TABLE "exam_types" ADD CONSTRAINT "exam_types_source_locale_check" CHECK (source_locale in ('pt', 'en'));--> statement-breakpoint
ALTER TABLE "specialties" ADD CONSTRAINT "specialties_source_locale_check" CHECK (source_locale in ('pt', 'en'));--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_source_locale_check" CHECK (source_locale in ('pt', 'en'));--> statement-breakpoint
CREATE TRIGGER content_translations_set_updated_at BEFORE UPDATE ON "content_translations" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION delete_content_translations() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  DELETE FROM public.content_translations WHERE entity_type = TG_ARGV[0] AND entity_id = OLD.id;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE FUNCTION reject_source_locale_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.source_locale IS DISTINCT FROM OLD.source_locale THEN
    RAISE EXCEPTION '%.source_locale is immutable', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER specialties_delete_content_translations AFTER DELETE ON "specialties" FOR EACH ROW EXECUTE FUNCTION delete_content_translations('specialty');--> statement-breakpoint
CREATE TRIGGER units_delete_content_translations AFTER DELETE ON "units" FOR EACH ROW EXECUTE FUNCTION delete_content_translations('unit');--> statement-breakpoint
CREATE TRIGGER exam_types_delete_content_translations AFTER DELETE ON "exam_types" FOR EACH ROW EXECUTE FUNCTION delete_content_translations('exam_type');--> statement-breakpoint
CREATE TRIGGER announcements_delete_content_translations AFTER DELETE ON "announcements" FOR EACH ROW EXECUTE FUNCTION delete_content_translations('announcement');--> statement-breakpoint
CREATE TRIGGER specialties_keep_source_locale BEFORE UPDATE OF source_locale ON "specialties" FOR EACH ROW EXECUTE FUNCTION reject_source_locale_change();--> statement-breakpoint
CREATE TRIGGER units_keep_source_locale BEFORE UPDATE OF source_locale ON "units" FOR EACH ROW EXECUTE FUNCTION reject_source_locale_change();--> statement-breakpoint
CREATE TRIGGER exam_types_keep_source_locale BEFORE UPDATE OF source_locale ON "exam_types" FOR EACH ROW EXECUTE FUNCTION reject_source_locale_change();--> statement-breakpoint
CREATE TRIGGER announcements_keep_source_locale BEFORE UPDATE OF source_locale ON "announcements" FOR EACH ROW EXECUTE FUNCTION reject_source_locale_change();
