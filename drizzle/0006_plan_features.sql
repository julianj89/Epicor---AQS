-- Approval review comment, approver delegation, quote customer extras
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "review_comment" text;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "delegated_approver_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "delegation_starts_at" timestamptz;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "delegation_ends_at" timestamptz;
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "customer_city" text;
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "customer_terms" text;
