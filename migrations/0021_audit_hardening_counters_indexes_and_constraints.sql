ALTER TABLE "guest_orders" ADD COLUMN IF NOT EXISTS "tax_amount" numeric(10, 2) DEFAULT '0' NOT NULL;
--> statement-breakpoint
ALTER TABLE "guest_orders" ADD COLUMN IF NOT EXISTS "service_charge_amount" numeric(10, 2) DEFAULT '0' NOT NULL;
--> statement-breakpoint
ALTER TABLE "guest_orders" ADD COLUMN IF NOT EXISTS "is_test" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "branch_daily_counters" (
  "restaurant_id" varchar NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "counter_date" varchar(10) NOT NULL,
  "last_order_seq" integer DEFAULT 0 NOT NULL,
  "last_pager_seq" integer DEFAULT 0 NOT NULL,
  "last_waitlist_seq" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "branch_daily_counters_pk" PRIMARY KEY ("restaurant_id", "counter_date")
);
--> statement-breakpoint
INSERT INTO "branch_daily_counters" ("restaurant_id", "counter_date", "last_pager_seq", "last_order_seq", "last_waitlist_seq")
SELECT
  "restaurant_id",
  "ticket_date",
  COALESCE(MAX("daily_seq"), 0),
  COALESCE(MAX("daily_seq"), 0),
  0
FROM "pager_tickets"
GROUP BY "restaurant_id", "ticket_date"
ON CONFLICT ("restaurant_id", "counter_date") DO UPDATE
SET
  "last_pager_seq" = GREATEST("branch_daily_counters"."last_pager_seq", EXCLUDED."last_pager_seq"),
  "last_order_seq" = GREATEST("branch_daily_counters"."last_order_seq", EXCLUDED."last_order_seq");
--> statement-breakpoint
INSERT INTO "branch_daily_counters" ("restaurant_id", "counter_date", "last_order_seq")
SELECT
  "restaurant_id",
  to_char("created_at", 'YYYY-MM-DD'),
  COUNT(*)::int
FROM "guest_orders"
GROUP BY "restaurant_id", to_char("created_at", 'YYYY-MM-DD')
ON CONFLICT ("restaurant_id", "counter_date") DO UPDATE
SET "last_order_seq" = GREATEST("branch_daily_counters"."last_order_seq", EXCLUDED."last_order_seq");
--> statement-breakpoint
ALTER TABLE "pager_tickets" DROP CONSTRAINT IF EXISTS "pager_tickets_status_check";
--> statement-breakpoint
ALTER TABLE "pager_tickets" ADD CONSTRAINT "pager_tickets_status_check" CHECK ("status" IN ('waiting', 'preparing', 'ready', 'collected', 'no_show', 'cancelled'));
--> statement-breakpoint
ALTER TABLE "table_reservations" DROP CONSTRAINT IF EXISTS "table_reservations_party_check";
--> statement-breakpoint
ALTER TABLE "table_reservations" ADD CONSTRAINT "table_reservations_party_check" CHECK ("party_size" >= 1 AND "party_size" <= 60);
--> statement-breakpoint
ALTER TABLE "waitlist_entries" DROP CONSTRAINT IF EXISTS "waitlist_party_check";
--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_party_check" CHECK ("party_size" >= 1 AND "party_size" <= 60);
--> statement-breakpoint
UPDATE "guest_orders" go
SET "order_number" = left(go."order_number", 24) || '-' || substr(go."id", 1, 7)
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "restaurant_id", "order_number" ORDER BY "created_at", "id") AS rn
  FROM "guest_orders"
) dup
WHERE go."id" = dup."id" AND dup.rn > 1;
--> statement-breakpoint
UPDATE "pager_tickets" pt
SET "daily_seq" = NULL
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "restaurant_id", "ticket_date", "daily_seq" ORDER BY "queued_at", "id") AS rn
  FROM "pager_tickets"
  WHERE "daily_seq" IS NOT NULL
) dup
WHERE pt."id" = dup."id" AND dup.rn > 1;
--> statement-breakpoint
UPDATE "smart_tags" st
SET "active_ticket_id" = NULL
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "active_ticket_id" ORDER BY "created_at" DESC, "id") AS rn
  FROM "smart_tags"
  WHERE "active_ticket_id" IS NOT NULL
) dup
WHERE st."id" = dup."id" AND dup.rn > 1;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "guest_orders_restaurant_order_number_unique" ON "guest_orders" ("restaurant_id", "order_number");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pager_tickets_restaurant_date_seq_unique" ON "pager_tickets" ("restaurant_id", "ticket_date", "daily_seq") WHERE "daily_seq" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "smart_tags_active_ticket_unique" ON "smart_tags" ("active_ticket_id") WHERE "active_ticket_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "onboarding_applications_provisioned_restaurant_idx" ON "onboarding_applications" ("provisioned_restaurant_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pager_tickets_restaurant_date_seq_idx" ON "pager_tickets" ("restaurant_id", "ticket_date", "daily_seq" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pager_tickets_restaurant_code_queued_idx" ON "pager_tickets" ("restaurant_id", upper("ticket_code"), "queued_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sessions_user_id_idx" ON "sessions" (("sess"->>'userId'));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sessions_cafe_id_idx" ON "sessions" (("sess"->>'cafeId'));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "access_audit_cafe_created_idx" ON "access_audit" ("cafe_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guest_orders_restaurant_created_idx" ON "guest_orders" ("restaurant_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guest_orders_restaurant_paid_idx" ON "guest_orders" ("restaurant_id", "paid_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guest_orders_restaurant_refunded_idx" ON "guest_orders" ("restaurant_id", "refunded_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guest_orders_open_dine_in_table_idx" ON "guest_orders" ("restaurant_id", upper("table_code"), "created_at" DESC) WHERE "channel" = 'dine_in' AND "payment_status" = 'pay_at_venue';
