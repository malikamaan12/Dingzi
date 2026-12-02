ALTER TABLE "guest_orders" ADD COLUMN IF NOT EXISTS "promo_code" varchar(32);
--> statement-breakpoint
ALTER TABLE "guest_orders" ADD COLUMN IF NOT EXISTS "discount_amount" numeric(10, 2) DEFAULT '0' NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "promo_codes" (
  "id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "restaurant_id" varchar NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "code" varchar(32) NOT NULL,
  "label" text,
  "label_ar" text,
  "discount_type" varchar(16) DEFAULT 'percentage' NOT NULL,
  "discount_value" numeric(10, 2) NOT NULL,
  "min_order_subtotal" numeric(10, 2) DEFAULT '0' NOT NULL,
  "max_discount_amount" numeric(10, 2),
  "max_uses" integer,
  "used_count" integer DEFAULT 0 NOT NULL,
  "expires_at" timestamp,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "promo_codes_type_check" CHECK ("discount_type" IN ('percentage', 'fixed')),
  CONSTRAINT "promo_codes_value_positive" CHECK ("discount_value" > 0),
  CONSTRAINT "promo_codes_used_nonnegative" CHECK ("used_count" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "promo_codes_restaurant_code_unique" ON "promo_codes" ("restaurant_id", upper(btrim("code")));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "promo_codes_restaurant_active_idx" ON "promo_codes" ("restaurant_id", "is_active");
