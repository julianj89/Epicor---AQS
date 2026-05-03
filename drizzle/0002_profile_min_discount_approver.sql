ALTER TABLE "profiles" ADD COLUMN "min_discount_pct" real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "discount_approver_user_id" uuid;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_discount_approver_user_id_users_id_fk" FOREIGN KEY ("discount_approver_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
