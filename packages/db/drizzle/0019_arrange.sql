CREATE TABLE "meeting_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"person_id" uuid,
	"with_email" text NOT NULL,
	"with_name" text,
	"title" text NOT NULL,
	"duration_min" integer DEFAULT 30 NOT NULL,
	"from_day" text NOT NULL,
	"to_day" text NOT NULL,
	"mode" text DEFAULT 'video' NOT NULL,
	"location" text,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"status_note" text,
	"slots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"chosen" jsonb,
	"round" integer DEFAULT 1 NOT NULL,
	"thread_id" text,
	"sent_at" timestamp with time zone,
	"read_until" timestamp with time zone,
	"nudged_at" timestamp with time zone,
	"event_id" text,
	"event_link" text,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "work_from" text DEFAULT '09:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "work_to" text DEFAULT '17:30' NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_requests" ADD CONSTRAINT "meeting_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_requests" ADD CONSTRAINT "meeting_requests_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meeting_requests_user_status" ON "meeting_requests" USING btree ("user_id","status");--> statement-breakpoint
ALTER TABLE meeting_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE meeting_requests FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY meeting_requests_owner ON meeting_requests USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY meeting_requests_system ON meeting_requests TO CURRENT_USER USING (true) WITH CHECK (true);
