-- Decommissions table per D§5.1, verbatim apart from constraint naming
-- (P8-01 schema, pulled forward into P7-03 with stakeholder approval
-- 2026-07-22 so the FR-135 #8 decommission report ships fully implemented
-- in Phase 7; the workflow API lands in P8-01 on this table).
--
-- Conditional branch requirements (FR-152/153/156) are enforced by CHECK
-- constraints here plus zod validation in the P8-01 workflow (friendlier
-- errors). Buyer contact columns are personal data (NFR-207, D§14a).

CREATE TABLE "decommissions" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "asset_id" UUID NOT NULL,
    "decommission_type" TEXT NOT NULL,
    "decommission_date" DATE NOT NULL,
    -- FR-155: computed with the FR-111 formula AS OF the event date
    -- (sale_date / disposal_date / writeoff_date), then frozen. App Admin
    -- corrections to that date recompute and re-freeze (audited, FR-154).
    "book_value_at_decommission" NUMERIC(12,2) NOT NULL,
    "condition_at_decommission" TEXT,

    -- SOLD fields (FR-152)
    "buyer_name" TEXT,
    "buyer_email" CITEXT,
    "buyer_phone" TEXT,
    "buyer_address" TEXT,
    "sale_price" NUMERIC(12,2),
    "sale_date" DATE,
    "sales_transaction_number" TEXT,
    "parts_included" TEXT[],
    "parts_included_other" TEXT,

    -- DISPOSED fields (FR-153)
    "disposal_company" TEXT,
    "disposal_company_contact" TEXT,
    "disposal_cost" NUMERIC(12,2),
    "disposal_date" DATE,
    "data_destruction" TEXT,
    "destruction_certificate_received" BOOLEAN,
    "disposal_invoice_number" TEXT,

    -- WRITTEN_OFF fields (FR-156, for Lost/Stolen assets)
    "writeoff_date" DATE,
    "writeoff_circumstances" TEXT,
    "incident_report_ref" TEXT,
    "remote_wipe_performed" BOOLEAN,

    "notes" TEXT,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "performed_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "decommissions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "decommissions_asset_id_key" UNIQUE ("asset_id"),
    CONSTRAINT "decommissions_asset_id_fkey" FOREIGN KEY ("asset_id")
        REFERENCES "assets" ("id"),
    CONSTRAINT "decommissions_performed_by_fkey" FOREIGN KEY ("performed_by")
        REFERENCES "users" ("id"),

    CONSTRAINT "decommissions_type_check" CHECK
        ("decommission_type" IN ('SOLD', 'DISPOSED', 'WRITTEN_OFF')),
    CONSTRAINT "decommissions_sale_price_check" CHECK ("sale_price" >= 0),
    CONSTRAINT "decommissions_disposal_cost_check" CHECK ("disposal_cost" >= 0),
    CONSTRAINT "decommissions_data_destruction_check" CHECK
        ("data_destruction" IN ('DESTROYED_IN_HOUSE', 'DESTROYED_BY_VENDOR',
                                'STORAGE_REMOVED_RETAINED', 'NO_STORAGE_PRESENT')),

    -- FR-152: SOLD requires buyer name, at least one contact channel,
    -- price, date, condition, and the parts multi-select.
    CONSTRAINT "decommissions_sold_check" CHECK (
        "decommission_type" <> 'SOLD' OR (
            "buyer_name" IS NOT NULL
            AND ("buyer_email" IS NOT NULL OR "buyer_phone" IS NOT NULL
                 OR "buyer_address" IS NOT NULL)
            AND "sale_price" IS NOT NULL
            AND "sale_date" IS NOT NULL
            AND "condition_at_decommission" IS NOT NULL
            AND "parts_included" IS NOT NULL
        )
    ),
    -- FR-153: DISPOSED requires company, date, cost (0.00 allowed),
    -- data-destruction handling, and condition.
    CONSTRAINT "decommissions_disposed_check" CHECK (
        "decommission_type" <> 'DISPOSED' OR (
            "disposal_company" IS NOT NULL
            AND "disposal_date" IS NOT NULL
            AND "disposal_cost" IS NOT NULL
            AND "data_destruction" IS NOT NULL
            AND "condition_at_decommission" IS NOT NULL
        )
    ),
    -- FR-156: WRITTEN_OFF requires date + circumstances (remote-wipe flag
    -- is conditionally required by category in the P8-01 workflow layer).
    CONSTRAINT "decommissions_writeoff_check" CHECK (
        "decommission_type" <> 'WRITTEN_OFF' OR (
            "writeoff_date" IS NOT NULL
            AND "writeoff_circumstances" IS NOT NULL
        )
    )
);
