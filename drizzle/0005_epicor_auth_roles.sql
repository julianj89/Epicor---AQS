-- Rename app role enum values (Postgres 10+)
ALTER TYPE "user_role" RENAME VALUE 'agent' TO 'sales';
ALTER TYPE "user_role" RENAME VALUE 'manager' TO 'sales_manager';

CREATE TYPE "auth_source" AS ENUM ('local', 'epicor');

ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;

ALTER TABLE "users" ADD COLUMN "epicor_user_id" text;
ALTER TABLE "users" ADD COLUMN "epicor_user_name" text;
ALTER TABLE "users" ADD COLUMN "auth_source" "auth_source" NOT NULL DEFAULT 'local';

CREATE UNIQUE INDEX "users_epicor_user_id_unique" ON "users" ("epicor_user_id") WHERE "epicor_user_id" IS NOT NULL;

ALTER TABLE "epicor_settings" ADD COLUMN "baq_users_id" text;
