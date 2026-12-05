CREATE TABLE "important_dates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" text DEFAULT 'birthday' NOT NULL,
	"person_id" uuid,
	"month" integer NOT NULL,
	"day" integer NOT NULL,
	"year" integer,
	"repeats" boolean DEFAULT true NOT NULL,
	"remind_days" integer DEFAULT 7 NOT NULL,
	"note" text,
	"archived" boolean DEFAULT false NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "date_id" uuid;--> statement-breakpoint
ALTER TABLE "important_dates" ADD CONSTRAINT "important_dates_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "important_dates" ADD CONSTRAINT "important_dates_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "important_dates_user" ON "important_dates" USING btree ("user_id","archived");--> statement-breakpoint
CREATE INDEX "important_dates_person" ON "important_dates" USING btree ("person_id");--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_date_id_important_dates_id_fk" FOREIGN KEY ("date_id") REFERENCES "public"."important_dates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE important_dates ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE important_dates FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY important_dates_owner ON important_dates USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY important_dates_system ON important_dates TO CURRENT_USER USING (true) WITH CHECK (true);
