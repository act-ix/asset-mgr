-- P3-02 (D§5.1, FR-160/161): application users (from SSO) and the app_settings
-- key/value store (needed now for idp_config, FR-180 #6; P4-01 adds the
-- remaining core-entity tables and the lifecycle/residual seed rows).
--
-- citext is a trusted extension; on AWS the boot entrypoint (master
-- connection) creates it before migrations run, so this IF NOT EXISTS is a
-- no-op there and does the real work only on the local compose database.
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "email" CITEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "idp" TEXT NOT NULL,
    "idp_subject" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'VIEW_ONLY',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "preferences" JSONB NOT NULL DEFAULT '{"theme":"system","emailNotifications":true}',
    "last_login_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "users_email_key" UNIQUE ("email"),
    CONSTRAINT "users_idp_idp_subject_key" UNIQUE ("idp", "idp_subject"),
    CONSTRAINT "users_idp_check" CHECK ("idp" IN ('google', 'microsoft')),
    CONSTRAINT "users_role_check" CHECK ("role" IN ('VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'))
);

CREATE TABLE "app_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "app_settings_updated_by_fkey" FOREIGN KEY ("updated_by")
        REFERENCES "users" ("id") ON DELETE SET NULL
);
