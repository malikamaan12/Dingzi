CREATE TABLE IF NOT EXISTS "onboarding_applications" (
  "id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_name" text NOT NULL,
  "venue_name_ar" text,
  "desired_slug" varchar(120),
  "cuisine_type" text,
  "city_district" text,
  "branch_count_estimate" integer DEFAULT 1 NOT NULL,
  "ordering_mode" varchar(40) DEFAULT 'cart_pay_at_venue' NOT NULL,
  "wants_tables" boolean DEFAULT true NOT NULL,
  "wants_waitlist" boolean DEFAULT true NOT NULL,
  "wants_curbside" boolean DEFAULT false NOT NULL,
  "contact_first_name" varchar(100) NOT NULL,
  "contact_last_name" varchar(100) NOT NULL,
  "contact_email" varchar(254) NOT NULL,
  "contact_phone" varchar(40) NOT NULL,
  "notes" text,
  "status" varchar(24) DEFAULT 'pending' NOT NULL,
  "review_note" text,
  "reviewed_by_email" text,
  "reviewed_at" timestamp,
  "provisioned_restaurant_id" varchar REFERENCES "restaurants"("id") ON DELETE SET NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "onboarding_applications_status_check" CHECK ("status" IN ('pending', 'approved', 'declined'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "onboarding_applications_status_created_idx" ON "onboarding_applications" ("status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "onboarding_applications_email_idx" ON "onboarding_applications" (lower("contact_email"));
