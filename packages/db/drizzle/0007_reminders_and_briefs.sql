CREATE TABLE "briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"day" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"summary" jsonb,
	"emailed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "kind" text DEFAULT 'promise_due' NOT NULL;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "person_id" uuid;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "message_id" uuid;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "fired_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "brief_by_email" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "briefs_user_day" ON "briefs" USING btree ("user_id","day");--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reminders_user_dedupe" ON "reminders" USING btree ("user_id","dedupe_key") WHERE "reminders"."dedupe_key" is not null;--> statement-breakpoint
ALTER TABLE briefs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE briefs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY briefs_owner ON briefs USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY briefs_system ON briefs TO CURRENT_USER USING (true) WITH CHECK (true);
