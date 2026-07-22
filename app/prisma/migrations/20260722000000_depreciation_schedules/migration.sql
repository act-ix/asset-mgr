-- P4-09 (FR-112, D§5.1 v1.3): depreciation schedules as assignable objects.
-- Valuation parameters resolve asset schedule → category schedule → global
-- defaults (D§5.5); lifecycle completion never reads these (DEC-07).

CREATE TABLE "depreciation_schedules" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "name" TEXT NOT NULL,
    "description" TEXT,
    "method" TEXT NOT NULL DEFAULT 'STRAIGHT_LINE',
    "useful_life_months" INTEGER NOT NULL,
    "residual_type" TEXT NOT NULL,
    "residual_value" NUMERIC(12,2) NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "created_by" UUID NOT NULL,
    "updated_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "depreciation_schedules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "depreciation_schedules_name_key" UNIQUE ("name"),
    -- Extensible per DEC-07: the method column exists so new methods are additive.
    CONSTRAINT "depreciation_schedules_method_check" CHECK ("method" IN ('STRAIGHT_LINE')),
    CONSTRAINT "depreciation_schedules_useful_life_months_check" CHECK
        ("useful_life_months" BETWEEN 1 AND 120),
    CONSTRAINT "depreciation_schedules_residual_type_check" CHECK
        ("residual_type" IN ('FIXED_USD', 'PERCENT')),
    -- FR-112 #1: USD residual ≥ 0; percent residual 0–100.
    CONSTRAINT "depreciation_schedules_residual_value_check" CHECK (
        ("residual_type" = 'FIXED_USD' AND "residual_value" >= 0) OR
        ("residual_type" = 'PERCENT'  AND "residual_value" BETWEEN 0 AND 100)
    ),
    CONSTRAINT "depreciation_schedules_created_by_fkey" FOREIGN KEY ("created_by")
        REFERENCES "users" ("id"),
    CONSTRAINT "depreciation_schedules_updated_by_fkey" FOREIGN KEY ("updated_by")
        REFERENCES "users" ("id")
);

-- One schedule per category (FR-112 #2): category is the primary key, so a
-- new assignment replaces the previous one by upsert. Row absent = category
-- on global defaults.
CREATE TABLE "category_schedule_assignments" (
    "category" TEXT NOT NULL,
    "schedule_id" UUID NOT NULL,
    "assigned_by" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "category_schedule_assignments_pkey" PRIMARY KEY ("category"),
    CONSTRAINT "category_schedule_assignments_category_check" CHECK
        ("category" IN ('SMARTPHONE', 'TABLET', 'LAPTOP', 'DESKTOP')),
    CONSTRAINT "category_schedule_assignments_schedule_id_fkey" FOREIGN KEY ("schedule_id")
        REFERENCES "depreciation_schedules" ("id"),
    CONSTRAINT "category_schedule_assignments_assigned_by_fkey" FOREIGN KEY ("assigned_by")
        REFERENCES "users" ("id")
);

-- Asset-level override (FR-112 #2/#3). The plain FK doubles as the archive
-- backstop: a referenced schedule cannot be hard-deleted (D§5.1).
ALTER TABLE "assets" ADD COLUMN "depreciation_schedule_id" UUID
    REFERENCES "depreciation_schedules" ("id");
CREATE INDEX "assets_depreciation_schedule_id_idx" ON "assets" ("depreciation_schedule_id");
