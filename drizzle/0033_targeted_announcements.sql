CREATE TABLE "announcement_dismissals" (
	"user_id" uuid NOT NULL,
	"announcement_id" uuid NOT NULL,
	"dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcement_dismissals_pkey" PRIMARY KEY("user_id","announcement_id")
);
--> statement-breakpoint
CREATE TABLE "announcement_specialties" (
	"announcement_id" uuid NOT NULL,
	"specialty_id" uuid NOT NULL,
	CONSTRAINT "announcement_specialties_pkey" PRIMARY KEY("announcement_id","specialty_id")
);
--> statement-breakpoint
CREATE TABLE "announcement_units" (
	"announcement_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	CONSTRAINT "announcement_units_pkey" PRIMARY KEY("announcement_id","unit_id")
);
--> statement-breakpoint
CREATE TABLE "announcement_views" (
	"user_id" uuid NOT NULL,
	"announcement_id" uuid NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcement_views_pkey" PRIMARY KEY("user_id","announcement_id")
);
--> statement-breakpoint
ALTER TABLE "announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_specialties" ADD CONSTRAINT "announcement_specialties_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_specialties" ADD CONSTRAINT "announcement_specialties_specialty_id_fkey" FOREIGN KEY ("specialty_id") REFERENCES "public"."specialties"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_units" ADD CONSTRAINT "announcement_units_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_units" ADD CONSTRAINT "announcement_units_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_views" ADD CONSTRAINT "announcement_views_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_views" ADD CONSTRAINT "announcement_views_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "announcement_dismissals_announcement_id_idx" ON "announcement_dismissals" USING btree ("announcement_id");--> statement-breakpoint
CREATE INDEX "announcement_specialties_specialty_id_idx" ON "announcement_specialties" USING btree ("specialty_id");--> statement-breakpoint
CREATE INDEX "announcement_units_unit_id_idx" ON "announcement_units" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "announcement_views_announcement_id_idx" ON "announcement_views" USING btree ("announcement_id");