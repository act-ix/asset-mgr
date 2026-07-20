-- P3-01 (D§7.2, NFR-201): server-side session store for express-session via
-- connect-pg-simple. Table shape (sid/sess/expire, json) is the store's
-- documented contract. Runs under app_migrate at container boot (P2-03);
-- default privileges grant app_runtime SELECT/INSERT/UPDATE/DELETE.

CREATE TABLE "session" (
    "sid" varchar NOT NULL,
    "sess" json NOT NULL,
    "expire" timestamp(6) NOT NULL,

    CONSTRAINT "session_pkey" PRIMARY KEY ("sid")
);

CREATE INDEX "IDX_session_expire" ON "session" ("expire");
