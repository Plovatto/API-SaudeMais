ALTER TABLE "booking_events" DROP CONSTRAINT "booking_events_event_type_check";--> statement-breakpoint
ALTER TABLE "settings" DROP CONSTRAINT "settings_auto_complete_after_hours_check";--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "arrived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "bookings_doctor_id_confirmed_starts_at_idx" ON "bookings" USING btree ("doctor_id","starts_at") WHERE kind = 'appointment' and status = 'confirmed';--> statement-breakpoint
ALTER TABLE "settings" DROP COLUMN "auto_complete_after_hours";--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_visit_progress_check" CHECK (not (event_type in ('arrived', 'arrival_undone', 'started')) or (from_status = 'confirmed' and to_status = 'confirmed'));--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_event_type_check" CHECK (event_type in ('created', 'rescheduled', 'confirmed', 'cancelled', 'completed', 'no_show', 'expired', 'result_received', 'attendance_confirmed', 'arrived', 'arrival_undone', 'started'));--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_visit_progress_check" CHECK ((arrived_at is null and started_at is null) or (kind = 'appointment' and status in ('confirmed', 'completed') and arrived_at is not null and arrived_at >= starts_at - interval '60 minutes' and (started_at is null or started_at >= arrived_at)));