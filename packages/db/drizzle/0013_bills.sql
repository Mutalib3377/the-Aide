CREATE TABLE "bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'bill' NOT NULL,
	"amount" numeric(14, 2),
	"currency" text,
	"due_day" text NOT NULL,
	"repeat" text DEFAULT 'none' NOT NULL,
	"status" text DEFAULT 'upcoming' NOT NULL,
	"remind_days" integer DEFAULT 3 NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"message_id" uuid,
	"excerpt" text,
	"note" text,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "bills_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "bill_id" uuid;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bills_user_status_due" ON "bills" USING btree ("user_id","status","due_day");--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE bills ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bills FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY bills_owner ON bills USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY bills_system ON bills TO CURRENT_USER USING (true) WITH CHECK (true);
