ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "plan_tier" varchar(24) DEFAULT 'growth' NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "billing_cycle" varchar(16) DEFAULT 'monthly' NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "monthly_rate_qar" numeric(10, 2) DEFAULT '599.00' NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "subscription_status" varchar(24) DEFAULT 'active' NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "trial_ends_at" timestamp;
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "next_billing_at" timestamp;
--> statement-breakpoint
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "custom_domain" varchar(160);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "restaurants_custom_domain_unique" ON "restaurants" (lower(btrim("custom_domain"))) WHERE "custom_domain" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "branch_payment_configs" ADD COLUMN IF NOT EXISTS "gateway_environment" varchar(16) DEFAULT 'sandbox' NOT NULL;
--> statement-breakpoint
ALTER TABLE "branch_payment_configs" ADD COLUMN IF NOT EXISTS "pos_provider" varchar(32) DEFAULT 'generic' NOT NULL;
--> statement-breakpoint
ALTER TABLE "branch_payment_configs" ADD COLUMN IF NOT EXISTS "pos_webhook_secret_enc" text;
--> statement-breakpoint
ALTER TABLE "guest_orders" ADD COLUMN IF NOT EXISTS "refunded_amount" numeric(10, 2) DEFAULT '0' NOT NULL;
--> statement-breakpoint
ALTER TABLE "guest_orders" ADD COLUMN IF NOT EXISTS "refund_reason" text;
--> statement-breakpoint
ALTER TABLE "guest_orders" ADD COLUMN IF NOT EXISTS "refunded_at" timestamp;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "saas_invoices" (
  "id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" varchar NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "invoice_number" varchar(40) UNIQUE NOT NULL,
  "plan_tier" varchar(24) DEFAULT 'growth' NOT NULL,
  "billing_cycle" varchar(16) DEFAULT 'monthly' NOT NULL,
  "amount" numeric(10, 2) NOT NULL,
  "currency" varchar(10) DEFAULT 'QAR' NOT NULL,
  "status" varchar(16) DEFAULT 'open' NOT NULL,
  "period_start" timestamp NOT NULL,
  "period_end" timestamp NOT NULL,
  "due_at" timestamp NOT NULL,
  "paid_at" timestamp,
  "notes" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "saas_invoices_status_check" CHECK ("status" IN ('open', 'paid', 'void'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "saas_invoices_tenant_created_idx" ON "saas_invoices" ("tenant_id", "created_at");
