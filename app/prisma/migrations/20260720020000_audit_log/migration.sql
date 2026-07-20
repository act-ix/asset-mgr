-- P3-08 (NFR-206, D§5.1/§4.2): append-only audit log. Rows are written in
-- the same transaction as the mutation they describe; the runtime DB role
-- has no UPDATE/DELETE here (revoked below — the entrypoint's default
-- privileges would otherwise grant them at table creation).

CREATE TABLE "audit_log" (
    "id" BIGINT GENERATED ALWAYS AS IDENTITY,
    "actor_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID,
    "before" JSONB,
    "after" JSONB,
    "source_ip" INET,
    "occurred_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "audit_log_actor_id_fkey" FOREIGN KEY ("actor_id")
        REFERENCES "users" ("id") ON DELETE SET NULL
);

CREATE INDEX "audit_log_entity_type_entity_id_idx" ON "audit_log" ("entity_type", "entity_id");
CREATE INDEX "audit_log_occurred_at_idx" ON "audit_log" ("occurred_at");

-- Append-only enforcement at the DB level (NFR-206): the runtime role keeps
-- SELECT/INSERT but loses UPDATE/DELETE. Conditional so the migration also
-- applies to local databases where the role separation does not exist.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_runtime') THEN
    REVOKE UPDATE, DELETE ON "audit_log" FROM app_runtime;
  END IF;
  REVOKE UPDATE, DELETE ON "audit_log" FROM PUBLIC;
END $$;
