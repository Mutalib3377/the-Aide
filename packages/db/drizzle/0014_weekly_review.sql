CREATE TABLE "weekly_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"week_end" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"summary" jsonb,
	"emailed_at" timestamp with time zone,
	"seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "review_day" integer DEFAULT 0;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "review_time" text DEFAULT '18:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "weekly_reviews" ADD CONSTRAINT "weekly_reviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "weekly_reviews_user_week" ON "weekly_reviews" USING btree ("user_id","week_end");--> statement-breakpoint
ALTER TABLE weekly_reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE weekly_reviews FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY weekly_reviews_owner ON weekly_reviews USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY weekly_reviews_system ON weekly_reviews TO CURRENT_USER USING (true) WITH CHECK (true);
