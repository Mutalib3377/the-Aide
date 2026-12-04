ALTER TABLE "rules" ALTER COLUMN "condition" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "rules" ALTER COLUMN "action" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "rule_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_rule_id_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."rules"("id") ON DELETE set null ON UPDATE no action;