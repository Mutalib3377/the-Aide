ALTER TABLE "connections" ADD COLUMN "gmail_history_id" text;--> statement-breakpoint
ALTER TABLE "connections" ADD COLUMN "calendar_sync_token" text;--> statement-breakpoint
ALTER TABLE "connections" ADD COLUMN "sync_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "connections" ADD COLUMN "sync_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "connections" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "is_bulk" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "organisations_user_domain" ON "organisations" USING btree ("user_id","domain");