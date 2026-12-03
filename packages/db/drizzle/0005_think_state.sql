ALTER TABLE "messages" ADD COLUMN "ai_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "think_started_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "memory_chunks_user_source" ON "memory_chunks" USING btree ("user_id","source_type","source_id");--> statement-breakpoint
CREATE INDEX "promises_user_source" ON "promises" USING btree ("user_id","source_type","source_id");