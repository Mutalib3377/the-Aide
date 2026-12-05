ALTER TYPE "public"."source_type" ADD VALUE 'snap';--> statement-breakpoint
CREATE TABLE "snaps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"text" text,
	"reading" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"filed" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"trip_id" uuid,
	"amount" numeric(14, 2),
	"currency" text,
	"day" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "snaps" ADD CONSTRAINT "snaps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snaps" ADD CONSTRAINT "snaps_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "snaps_user_created" ON "snaps" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "snaps_trip" ON "snaps" USING btree ("trip_id");--> statement-breakpoint
ALTER TABLE snaps ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE snaps FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY snaps_owner ON snaps USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY snaps_system ON snaps TO CURRENT_USER USING (true) WITH CHECK (true);
