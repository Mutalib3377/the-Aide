CREATE TABLE "worker_heartbeats" (
	"id" text PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"last_tick_at" timestamp with time zone NOT NULL,
	"last_error" text,
	"last_error_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "worker_heartbeats" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "worker_heartbeats" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "worker_heartbeats_system" ON "worker_heartbeats" TO CURRENT_USER USING (true) WITH CHECK (true);
