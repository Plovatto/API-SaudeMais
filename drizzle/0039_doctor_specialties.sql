ALTER TABLE "settings" ADD COLUMN "max_doctor_specialties" smallint DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_max_doctor_specialties_check" CHECK (max_doctor_specialties between 1 and 10);--> statement-breakpoint
ALTER TABLE "doctor_profiles" ADD CONSTRAINT "doctor_profiles_user_council_key" UNIQUE("user_id","council");--> statement-breakpoint
CREATE TABLE "doctor_specialties" (
	"doctor_id" uuid NOT NULL,
	"specialty_id" uuid NOT NULL,
	"council" text NOT NULL,
	"position" smallint NOT NULL,
	"rqe" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doctor_specialties_pkey" PRIMARY KEY("doctor_id","specialty_id"),
	CONSTRAINT "doctor_specialties_doctor_position_key" UNIQUE("doctor_id","position"),
	CONSTRAINT "doctor_specialties_doctor_specialty_position_key" UNIQUE("doctor_id","specialty_id","position"),
	CONSTRAINT "doctor_specialties_position_check" CHECK (position between 0 and 9),
	CONSTRAINT "doctor_specialties_rqe_check" CHECK (rqe ~ '^[1-9][0-9]{0,5}$')
);--> statement-breakpoint
ALTER TABLE "doctor_specialties" ADD CONSTRAINT "doctor_specialties_specialty_council_fkey" FOREIGN KEY ("specialty_id","council") REFERENCES "public"."specialties"("id","council") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doctor_specialties" ADD CONSTRAINT "doctor_specialties_doctor_council_fkey" FOREIGN KEY ("doctor_id","council") REFERENCES "public"."doctor_profiles"("user_id","council") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "doctor_specialties_specialty_doctor_idx" ON "doctor_specialties" USING btree ("specialty_id","doctor_id");--> statement-breakpoint
CREATE TRIGGER doctor_specialties_set_updated_at BEFORE UPDATE ON "doctor_specialties" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
INSERT INTO "doctor_specialties" ("doctor_id", "specialty_id", "council", "position") SELECT "user_id", "specialty_id", "council", 0 FROM "doctor_profiles";--> statement-breakpoint
ALTER TABLE "doctor_profiles" ADD COLUMN "primary_position" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "doctor_profiles" ADD CONSTRAINT "doctor_profiles_primary_position_check" CHECK (primary_position = 0);--> statement-breakpoint
ALTER TABLE "doctor_profiles" ADD CONSTRAINT "doctor_profiles_primary_specialty_fkey" FOREIGN KEY ("user_id","specialty_id","primary_position") REFERENCES "public"."doctor_specialties"("doctor_id","specialty_id","position") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;