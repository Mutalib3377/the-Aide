CREATE TABLE "routine_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"routine_id" uuid NOT NULL,
	"day" text NOT NULL,
	"value" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "routines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'check' NOT NULL,
	"target" integer,
	"days" integer[] DEFAULT '{0,1,2,3,4,5,6}'::int[] NOT NULL,
	"remind_at" text,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "routine_id" uuid;--> statement-breakpoint
ALTER TABLE "routine_logs" ADD CONSTRAINT "routine_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routine_logs" ADD CONSTRAINT "routine_logs_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "routine_logs_one_per_day" ON "routine_logs" USING btree ("routine_id","day");--> statement-breakpoint
CREATE INDEX "routine_logs_user_day" ON "routine_logs" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "routines_user" ON "routines" USING btree ("user_id","archived");--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE routines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE routines FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY routines_owner ON routines USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY routines_system ON routines TO CURRENT_USER USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE routine_logs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE routine_logs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY routine_logs_owner ON routine_logs USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY routine_logs_system ON routine_logs TO CURRENT_USER USING (true) WITH CHECK (true);
