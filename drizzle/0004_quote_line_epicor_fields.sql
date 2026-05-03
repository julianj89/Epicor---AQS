ALTER TABLE "quote_lines" ADD COLUMN IF NOT EXISTS "type_code" text;
ALTER TABLE "quote_lines" ADD COLUMN IF NOT EXISTS "revision_num" text;
ALTER TABLE "quote_lines" ADD COLUMN IF NOT EXISTS "uom_code" text;
ALTER TABLE "quote_lines" ADD COLUMN IF NOT EXISTS "price_per_code" text;
