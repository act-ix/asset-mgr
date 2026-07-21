-- P4-01 (D§5.1/§5.4, FR-100–111): core asset entities — workspace_employees,
-- manufacturers, assets, purchases, warranties — plus the lifecycle_months /
-- residual_value seed rows (DEC-01/02). Invariants that must hold at the DB
-- level (AGENTS.md §4): serial uniqueness (FR-101), the warranty-NONE CHECK
-- (FR-110/AC-11), and the DECOMMISSIONED-implies-unassigned backstop (D§5.4).

-- Imported Google Workspace employees (FR-170); rows arrive with the P8-03
-- sync job — created now so assets.assigned_to has its target from day one.
CREATE TABLE "workspace_employees" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "google_id" TEXT NOT NULL,
    "primary_email" CITEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "org_unit_path" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "last_synced_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "workspace_employees_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "workspace_employees_google_id_key" UNIQUE ("google_id"),
    CONSTRAINT "workspace_employees_primary_email_key" UNIQUE ("primary_email")
);

-- Seeded per FR-102 (P4-02 ships the seed script); editable in Settings.
CREATE TABLE "manufacturers" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "name" TEXT NOT NULL,
    "categories" TEXT[] NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "manufacturers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "manufacturers_name_key" UNIQUE ("name")
);

CREATE TABLE "assets" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    -- Renders as AST-000123 (FR-101); GENERATED ALWAYS so nothing can write it.
    "asset_tag_seq" BIGINT GENERATED ALWAYS AS IDENTITY,
    "category" TEXT NOT NULL,
    "manufacturer_id" UUID NOT NULL,
    "manufacturer_other" TEXT,
    "model" TEXT NOT NULL,
    "model_number" TEXT,
    "serial_number" TEXT NOT NULL,
    "physical_asset_tag" TEXT,
    "assigned_to" UUID,
    "status" TEXT NOT NULL DEFAULT 'IN_STOCK',
    "current_condition" TEXT NOT NULL,
    "notes" TEXT,
    "specs" JSONB NOT NULL DEFAULT '{}',
    "created_by" UUID NOT NULL,
    "updated_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id"),
    -- FR-101: serial uniqueness is a DB invariant, not app-level only.
    CONSTRAINT "assets_serial_number_key" UNIQUE ("serial_number"),
    CONSTRAINT "assets_category_check" CHECK
        ("category" IN ('SMARTPHONE', 'TABLET', 'LAPTOP', 'DESKTOP')),
    CONSTRAINT "assets_status_check" CHECK
        ("status" IN ('IN_STOCK', 'ASSIGNED', 'IN_REPAIR', 'LOST_STOLEN', 'DECOMMISSIONED')),
    CONSTRAINT "assets_current_condition_check" CHECK
        ("current_condition" IN ('EXCELLENT', 'GOOD', 'FAIR', 'POOR', 'NON_FUNCTIONAL')),
    -- D§5.4 backstop: a decommissioned asset can never hold an assignee.
    CONSTRAINT "assets_decommissioned_unassigned_check" CHECK
        ("status" <> 'DECOMMISSIONED' OR "assigned_to" IS NULL),
    CONSTRAINT "assets_manufacturer_id_fkey" FOREIGN KEY ("manufacturer_id")
        REFERENCES "manufacturers" ("id"),
    CONSTRAINT "assets_assigned_to_fkey" FOREIGN KEY ("assigned_to")
        REFERENCES "workspace_employees" ("id"),
    CONSTRAINT "assets_created_by_fkey" FOREIGN KEY ("created_by")
        REFERENCES "users" ("id"),
    CONSTRAINT "assets_updated_by_fkey" FOREIGN KEY ("updated_by")
        REFERENCES "users" ("id")
);

CREATE INDEX "assets_category_idx" ON "assets" ("category");
CREATE INDEX "assets_status_idx" ON "assets" ("status");
CREATE INDEX "assets_assigned_to_idx" ON "assets" ("assigned_to");

CREATE TABLE "purchases" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "asset_id" UUID NOT NULL,
    "price" NUMERIC(12,2) NOT NULL,
    "purchase_date" DATE NOT NULL,
    "vendor" TEXT NOT NULL,
    "po_invoice_number" TEXT,
    "payment_method" TEXT,
    "condition_at_purchase" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "purchases_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchases_asset_id_key" UNIQUE ("asset_id"),
    CONSTRAINT "purchases_price_check" CHECK ("price" >= 0),
    CONSTRAINT "purchases_payment_method_check" CHECK
        ("payment_method" IN ('CORPORATE_CARD', 'PO', 'REIMBURSEMENT', 'OTHER')),
    CONSTRAINT "purchases_condition_at_purchase_check" CHECK
        ("condition_at_purchase" IN ('NEW', 'REFURBISHED', 'OPEN_BOX', 'USED')),
    CONSTRAINT "purchases_asset_id_fkey" FOREIGN KEY ("asset_id")
        REFERENCES "assets" ("id") ON DELETE CASCADE
);

CREATE TABLE "warranties" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "asset_id" UUID NOT NULL,
    "warranty_type" TEXT NOT NULL,
    "start_date" DATE,
    "end_date" DATE,
    "provider_contact" TEXT,
    "terms_notes" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "warranties_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "warranties_asset_id_key" UNIQUE ("asset_id"),
    CONSTRAINT "warranties_warranty_type_check" CHECK
        ("warranty_type" IN ('MANUFACTURER', 'EXTENDED', 'APPLECARE', 'DELL_PROSUPPORT', 'NONE', 'OTHER')),
    -- FR-110 / AC-11: dates absent iff type NONE, required (and ordered) otherwise.
    CONSTRAINT "warranties_none_dates_check" CHECK (
        ("warranty_type" = 'NONE' AND "start_date" IS NULL AND "end_date" IS NULL)
        OR
        ("warranty_type" <> 'NONE' AND "start_date" IS NOT NULL AND "end_date" IS NOT NULL
         AND "end_date" >= "start_date")
    ),
    CONSTRAINT "warranties_asset_id_fkey" FOREIGN KEY ("asset_id")
        REFERENCES "assets" ("id") ON DELETE CASCADE
);

-- NULL end dates (type NONE) never match date-range scans (FR-141).
CREATE INDEX "warranties_end_date_idx" ON "warranties" ("end_date");

-- Global depreciation defaults (DEC-01/02, FR-111/180 #5). ON CONFLICT keeps
-- the migration idempotent against a dev DB where settings were hand-seeded;
-- values are parameters, never hard-coded in queries (AGENTS.md §5).
INSERT INTO "app_settings" ("key", "value", "updated_at")
VALUES
    ('lifecycle_months', '36'::jsonb, now()),
    ('residual_value', '0.00'::jsonb, now())
ON CONFLICT ("key") DO NOTHING;
