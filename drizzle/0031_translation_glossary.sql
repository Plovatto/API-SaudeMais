CREATE TABLE "translation_glossary_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"built_in_key" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "translation_glossary_entries_built_in_key_key" UNIQUE("built_in_key"),
	CONSTRAINT "translation_glossary_entries_built_in_key_check" CHECK (built_in_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(built_in_key) <= 80)
);
--> statement-breakpoint
CREATE TABLE "translation_glossary_terms" (
	"entry_id" uuid NOT NULL,
	"language" text NOT NULL,
	"position" smallint NOT NULL,
	"term" text NOT NULL,
	"folded" text NOT NULL,
	CONSTRAINT "translation_glossary_terms_pkey" PRIMARY KEY("entry_id","language","position"),
	CONSTRAINT "translation_glossary_terms_language_folded_key" UNIQUE("language","folded"),
	CONSTRAINT "translation_glossary_terms_language_check" CHECK (language in ('pt', 'en', 'es')),
	CONSTRAINT "translation_glossary_terms_position_check" CHECK (position between 0 and 7),
	CONSTRAINT "translation_glossary_terms_term_check" CHECK (char_length(term) between 1 and 80 and term ~ '\S'),
	CONSTRAINT "translation_glossary_terms_folded_check" CHECK (char_length(folded) between 1 and 80 and folded ~ '\S')
);
--> statement-breakpoint
ALTER TABLE "content_translations" ADD COLUMN "glossary_hash" text;--> statement-breakpoint
ALTER TABLE "translation_glossary_entries" ADD CONSTRAINT "translation_glossary_entries_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "translation_glossary_entries" ADD CONSTRAINT "translation_glossary_entries_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "translation_glossary_terms" ADD CONSTRAINT "translation_glossary_terms_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "public"."translation_glossary_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_glossary_hash_check" CHECK (glossary_hash ~ '^[0-9a-f]{64}$');--> statement-breakpoint
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_glossary_hash_origin_check" CHECK (origin = 'machine' or glossary_hash is null);--> statement-breakpoint
CREATE TRIGGER translation_glossary_entries_set_updated_at BEFORE UPDATE ON "translation_glossary_entries" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
