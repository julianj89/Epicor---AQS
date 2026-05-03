ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "line_discounts_enabled" boolean DEFAULT true NOT NULL;
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "quote_level_discount_enabled" boolean DEFAULT true NOT NULL;
