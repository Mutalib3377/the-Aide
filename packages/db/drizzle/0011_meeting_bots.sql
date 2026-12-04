ALTER TABLE "meetings" ADD COLUMN "bot_join_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "bot_meeting_url" text;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "bot_status" text;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "bot_checked_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "meetings_bot" ON "meetings" USING btree ("source","status") WHERE "meetings"."bot_id" is not null;