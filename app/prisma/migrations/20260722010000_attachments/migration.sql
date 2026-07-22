-- P5-01 (FR-120–123, D§5.1/§12): attachment metadata. Binary content lives
-- only in S3; this table holds the non-guessable key, the declared file
-- metadata, and the ClamAV pipeline state. deleted_at implements D§12 soft
-- delete (S3 object removed immediately, row retained; purge via the
-- bucket's noncurrent-version lifecycle rule inside NFR-207's window).

CREATE TABLE "attachments" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "asset_id" UUID NOT NULL,
    -- 'attachments/{asset_id}/{uuid}' — UUID-based, never derived from user
    -- input (FR-122).
    "s3_key" TEXT NOT NULL,
    "original_filename" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "scan_status" TEXT NOT NULL DEFAULT 'PENDING',
    "context" TEXT NOT NULL DEFAULT 'ASSET',
    "uploaded_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "attachments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "attachments_s3_key_key" UNIQUE ("s3_key"),
    -- 25 MB (FR-121) — belt to the API-level pre-signing check.
    CONSTRAINT "attachments_size_bytes_check" CHECK
        ("size_bytes" > 0 AND "size_bytes" <= 26214400),
    CONSTRAINT "attachments_scan_status_check" CHECK
        ("scan_status" IN ('PENDING', 'CLEAN', 'INFECTED', 'FAILED')),
    CONSTRAINT "attachments_context_check" CHECK
        ("context" IN ('ASSET', 'DECOMMISSION')),
    CONSTRAINT "attachments_asset_id_fkey" FOREIGN KEY ("asset_id")
        REFERENCES "assets" ("id") ON DELETE CASCADE,
    CONSTRAINT "attachments_uploaded_by_fkey" FOREIGN KEY ("uploaded_by")
        REFERENCES "users" ("id")
);

CREATE INDEX "attachments_asset_id_idx" ON "attachments" ("asset_id");
-- The P5-03 sweep polls PENDING rows every 5 minutes (D§12 step 4).
CREATE INDEX "attachments_scan_status_idx" ON "attachments" ("scan_status");
