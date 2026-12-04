ALTER TABLE "events" ADD COLUMN "join_override" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "title" text DEFAULT 'Meeting' NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "source" text DEFAULT 'upload' NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "bot_id" text;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "minutes" jsonb;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "ai_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "meeting_join" text DEFAULT 'external' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "meeting_skip_words" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "meetings_user_event" ON "meetings" USING btree ("user_id","event_id") WHERE "meetings"."event_id" is not null;--> statement-breakpoint
CREATE INDEX "meetings_status" ON "meetings" USING btree ("status");--> statement-breakpoint
CREATE INDEX "meetings_user_started" ON "meetings" USING btree ("user_id","started_at");