CREATE TABLE "exam_result_images" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"result_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"position" integer NOT NULL,
	"object_key" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"description" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exam_result_images_version_position_key" UNIQUE("result_id","version","position"),
	CONSTRAINT "exam_result_images_object_key_key" UNIQUE("object_key"),
	CONSTRAINT "exam_result_images_position_check" CHECK (position between 0 and 3),
	CONSTRAINT "exam_result_images_content_type_check" CHECK (content_type in ('image/png', 'image/jpeg')),
	CONSTRAINT "exam_result_images_size_check" CHECK (size_bytes between 1 and 2097152),
	CONSTRAINT "exam_result_images_sha256_check" CHECK (sha256 ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "exam_result_images_description_check" CHECK (char_length(description) between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "exam_result_images" ADD CONSTRAINT "exam_result_images_version_fkey" FOREIGN KEY ("result_id","version") REFERENCES "public"."exam_result_versions"("result_id","version") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE TRIGGER exam_result_images_immutable BEFORE UPDATE ON "exam_result_images" FOR EACH ROW EXECUTE FUNCTION reject_update();
