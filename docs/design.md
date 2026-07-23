# Asset Management Application — Design Document

**Document version:** 1.5
**Status:** Baseline for implementation
**Based on:** Requirements Document v1.8
**Supersedes:** v1.4 (based on Requirements v1.7)
**Audience:** Development team, DevOps, security reviewer

**Revision summary (v1.4 → v1.5):** rebases on Requirements v1.8 (stakeholder CR 2026-07-23 — unified log directory). §18 amendments only: CloudWatch group names are derived from the deployment-injected `LOG_GROUP_PREFIX` (Terraform `log_prefix`; canonical prod `/ecs/asset-mgmt`, dev `/ecs/asset-mgmt-dev`, local fallback `/asset-mgr/<env>`) as `<prefix>/app` and `<prefix>/audit` — closing the app-vs-infra group naming mismatch; the log-export job writes per-type files `<type>/<YYYY>/<MM>/<type>-YYYY-MM-DD.ndjson.gz` (`audit` plus application events split by pino level into `debug`/`info`/`warn`/`error`) under the required administrator-defined log path. Changelog in §26.

**Revision summary (v1.3 → v1.4):** rebases the design on Requirements v1.7 (stack modernization, TEC-003). Version updates only — no architectural, schema-shape, or API changes: backend **Node.js 24 LTS + NestJS 11**; ORM **Prisma 7** (pure-TypeScript engine, `@prisma/adapter-pg` driver adapter, `moduleFormat` pinned for the NestJS CJS build); database **PostgreSQL 18 on RDS** (§5.1, §15.3 — note native `uuidv7()` is now available and used for UUID PK defaults); frontend **React 19 + Vite (latest stable) + Tailwind CSS 4**; validation **zod 4**; container images `node:24-alpine` build → distroless `nodejs24-debian13` runtime (§14; debian13 approved 2026-07-17, see §25); Terraform floor **≥ 1.12** (§16); integration suite runs against a Postgres 18 container (§19). Changelog in §25.

**Revision summary (v1.2 → v1.3):** rebases the design on Requirements v1.6 (FinOps). Additions: `depreciation_schedules` table with a one-per-category assignment table and a nullable per-asset schedule FK (§5.1); effective-schedule resolution — asset → category → global — implemented as a single SQL join/COALESCE pattern feeding the existing depreciation expression (new §5.5), used by all live views and by the FR-155 freeze; schedule CRUD/assignment/bulk-apply endpoints and horizon parameters on the depreciation report (§6.2); the Depreciation Schedules settings section (§13); fixed-horizon (3/6/12/18/24/36-month) projection design in the report query (§6.2 note); test-scope extensions for AC-13/AC-14 (§19). Changelog in §24.

**Revision summary (v1.1 → v1.2):** rebases the design on Requirements v1.5. Additions: application error-handling contract and frontend error boundaries with client-error reporting (NFR-215); logging content, redaction, and error-rate alarming (NFR-225); performance logging and app-level latency metrics (NFR-226); external logging destinations with a daily rotation/export job (FR-182, NFR-227); the first-run setup workflow — token-gated setup mode, guided and automatic modes with pause-at-SSO, provider-specific SSO setup pages, runtime-configurable OIDC, completion page with action report and generated least-privilege IAM policy (FR-183, FR-180 #6, FR-161 exception); and the FR-184/DEC-06 storage confirmation (relational PostgreSQL, single engine — no schema change from v1.1). New §13a covers the setup workflow. Changelog in §23.

**Revision summary (v1.0 → v1.1):** aligns the design with Requirements v1.1 — book-value freeze semantics per FR-155 (valued as of sale/disposal date), warranty type `None` handling (FR-110/FR-141/AC-11), depreciation parameterized by configurable residual value (FR-111/DEC-02), status/assignment invariants (FR-105), the `Written Off` decommission path for Lost/Stolen assets (FR-156), privacy/retention controls (NFR-207), and updated acceptance-criteria references (AC-01…AC-12). Changelog in §22.

---

## Table of Contents

- [1. Overview](#1-overview)
- [2. Technology Decisions](#2-technology-decisions)
- [3. System Architecture](#3-system-architecture)
- [4. Backend Application Design](#4-backend-application-design)
  - [4.1 Module Layout (NestJS)](#41-module-layout-nestjs)
  - [4.2 Cross-Cutting Concerns](#42-cross-cutting-concerns)
- [5. Data Model](#5-data-model)
  - [5.1 Schema (PostgreSQL 18, managed by Prisma migrations)](#51-schema-postgresql-18-managed-by-prisma-migrations)
  - [5.2 Category-Specific Specs (JSONB with zod discriminated union)](#52-category-specific-specs-jsonb-with-zod-discriminated-union)
  - [5.3 Computed Values](#53-computed-values)
  - [5.4 Status/Assignment Invariants (FR-105)](#54-statusassignment-invariants-fr-105)
  - [5.5 Effective Depreciation Schedule Resolution (FR-112)](#55-effective-depreciation-schedule-resolution-fr-112-new-in-v13)
- [6. API Design](#6-api-design)
  - [6.1 Conventions](#61-conventions)
  - [6.2 Endpoint Summary](#62-endpoint-summary)
- [7. Authentication and Session Design](#7-authentication-and-session-design)
  - [7.1 OIDC Flows](#71-oidc-flows)
  - [7.2 Session Storage and Cookies](#72-session-storage-and-cookies)
  - [7.3 Timeouts (NFR-202)](#73-timeouts-nfr-202)
  - [7.4 CSRF](#74-csrf)
- [8. Authorization Design](#8-authorization-design)
- [9. Google Workspace Sync (FR-170–172)](#9-google-workspace-sync-fr-170172)
- [10. Notification Engine (FR-140–145)](#10-notification-engine-fr-140145)
- [11. Frontend Design](#11-frontend-design)
  - [11.1 Structure and Routing](#111-structure-and-routing)
  - [11.2 Layout (FR-130, FR-175)](#112-layout-fr-130-fr-175)
  - [11.3 Theming (NFR-211)](#113-theming-nfr-211)
  - [11.4 Tables, Filters, Report State](#114-tables-filters-report-state)
  - [11.5 Visual Indicators (FR-130)](#115-visual-indicators-fr-130)
  - [11.6 Error Handling (NFR-215)](#116-error-handling-nfr-215-new-in-v12)
- [12. Attachment Pipeline (FR-120–123)](#12-attachment-pipeline-fr-120123)
- [13. Configuration and Secrets (NFR-204)](#13-configuration-and-secrets-nfr-204)
- [13a. First-Run Setup Workflow (FR-183)](#13a-first-run-setup-workflow-fr-183-new-in-v12)
- [14. Security Design Details (NFR-200–207)](#14-security-design-details-nfr-200207)
  - [14a. Privacy and Data Retention (NFR-207)](#14a-privacy-and-data-retention-nfr-207)
- [15. Infrastructure Design](#15-infrastructure-design)
  - [15.1 Network](#151-network)
  - [15.2 Security Groups (INF-305)](#152-security-groups-inf-305)
  - [15.3 Compute and Data](#153-compute-and-data)
- [16. Terraform Layout (IAC-400–403)](#16-terraform-layout-iac-400403)
- [17. CI/CD Design](#17-cicd-design)
  - [17.1 App Pipeline — `app-ci.yml` (CI-405)](#171-app-pipeline--githubworkflowsapp-ciyml-ci-405)
  - [17.2 Infra Pipeline — `infra-cd.yml` (CI-410–412)](#172-infra-pipeline--githubworkflowsinfra-cdyml-ci-410412)
- [18. Observability](#18-observability)
- [19. Testing Strategy](#19-testing-strategy)
- [20. Risks and Tradeoffs](#20-risks-and-tradeoffs)
- [21. Open Items for Review](#21-open-items-for-review)
- [22. Changelog — v1.0 → v1.1](#22-changelog--v10--v11)
- [23. Changelog — v1.1 → v1.2](#23-changelog--v11--v12)
- [24. Changelog — v1.2 → v1.3](#24-changelog--v12--v13)
- [25. Changelog — v1.3 → v1.4](#25-changelog--v13--v14)

---

## 1. Overview

This document describes the technical design of the asset management application specified in Requirements v1.7. It covers application architecture, data model, API design, authentication and session handling, background jobs, AWS infrastructure, Terraform layout, CI/CD, observability, and testing. Requirement IDs (FR-xxx, NFR-xxx, INF-xxx, IAC-xxx, CI-xxx, TEC-xxx), decision IDs (DEC-xx), and acceptance-criterion IDs (AC-xx) are referenced where a design decision satisfies a specific requirement.

**Design constraints from requirements:**
- Single Docker container application (INF-303), external PostgreSQL on RDS (INF-304)
- 3–5 users; infrastructure sized lean
- Google + Microsoft OIDC SSO, no local passwords (FR-160)
- Server-side sessions, 1-hour idle timeout, no tokens in URLs (NFR-201, NFR-202)
- GitHub Actions CI/CD with OIDC federation to AWS, no long-lived keys (CI-412)

---

## 2. Technology Decisions

Requirements v1.0 allowed a Node or Python backend; this design committed to one stack, and Requirements v1.1 has since promoted that commitment to a normative requirement (TEC-002, DEC-05). The table below is therefore no longer a proposal — changing any "Decided" row requires a change request against the requirements baseline.

| Decision | Choice | Rationale |
|---|---|---|
| Backend framework | **NestJS 11 on Node.js 24 LTS (TypeScript)** | Structured module system maps cleanly to the domain (assets, notifications, decommissions); first-class DI simplifies testing; single language across frontend and backend reduces context switching for a small team. Versions per TEC-003 (latest LTS/stable). |
| ORM / migrations | **Prisma 7** (pure-TypeScript engine, `@prisma/adapter-pg` driver adapter; `moduleFormat` pinned to match the NestJS build) | Type-safe queries, declarative schema, `prisma migrate deploy` for versioned production migrations; the v7 TypeScript engine removes the Rust binary from the image and improves cold starts. |
| Frontend | **React 19 + TypeScript + Vite** | SPA compiled to static assets, served by the NestJS process — keeps the single-container constraint. |
| UI components | **Tailwind CSS 4 + shadcn/ui** | Copy-in components (no runtime dependency lock-in), Tailwind class-based dark mode supports the navy dark theme (NFR-211). |
| Client data layer | **TanStack Query v5** | Server-state caching, request deduplication, optimistic updates for acknowledge/clear actions. |
| Charts | **Recharts** | React-native composition, sufficient for the chart types in FR-131/FR-136. |
| Session store | **PostgreSQL via `connect-pg-simple` + `express-session`** | Avoids adding Redis; at 3–5 users, Postgres-backed sessions are more than adequate and keep the footprint to one container + RDS. |
| OIDC client | **`openid-client` (certified library)** | Handles Authorization Code + PKCE for both Google and Microsoft Entra ID. |
| Scheduler | **`@nestjs/schedule` (cron) with a Postgres advisory lock** | Daily notification evaluation and Workspace sync run in-process; the advisory lock prevents double execution if the service ever scales to 2 tasks. |
| Email | **AWS SDK v3 (`@aws-sdk/client-sesv2`)** | SES for notification email (FR-143). |
| File scanning | **ClamAV in an S3-triggered Lambda** | Running `clamd` inside the app container would exceed the 1 GB task memory budget (virus definitions alone consume ~1 GB+). An asynchronous Lambda scan keeps the app container lean and satisfies FR-123. See Section 12. |
| Validation | **zod 4** on all request DTOs | Schema validation at the API boundary (NFR-200). |
| SMB client (log export) | **`@marsaud/smb2`** (pure-JS SMB2 client) | No native binaries or shell dependencies — works in the distroless runtime; used only by the NFR-227 export job when an SMB destination is configured (FR-182). |
| App-level metrics | **CloudWatch Embedded Metric Format** (`aws-embedded-metrics`) | Emits per-route latency percentiles and error-rate metrics from log lines (NFR-226) without a metrics sidecar or agent. |

---

## 3. System Architecture

```
                                ┌────────────────────────────────────────────┐
                                │                 AWS VPC                    │
 Browser ──HTTPS/TLS1.3──> ALB ─┤  (public subnets: ALB, NAT GW)             │
                                │       │                                    │
                                │  ┌────▼─────────────────────────┐          │
                                │  │ ECS Fargate task (1x)        │          │
                                │  │  Node.js process:            │          │
                                │  │   - NestJS API (/api/*)      │          │
                                │  │   - Static SPA assets (/*)   │          │
                                │  │   - Cron jobs (in-process)   │          │
                                │  │  (private app subnets)       │          │
                                │  └───┬──────────┬─────────┬─────┘          │
                                │      │5432/TLS  │         │                │
                                │  ┌───▼────────┐ │   ┌─────▼─────────┐      │
                                │  │ RDS        │ │   │ VPC endpoints │      │
                                │  │ Postgres 18│ │   │ S3 (gateway)  │      │
                                │  │ (private DB│ │   │ SecretsMgr,   │      │
                                │  │  subnets)  │ │   │ ECR, Logs (if)│      │
                                │  └────────────┘ │   └───────────────┘      │
                                └─────────────────┼──────────────────────────┘
                                                  │
                          ┌───────────────────────┼──────────────────────┐
                          │ S3 (attachments) ──event──> Lambda (ClamAV)  │
                          │ Secrets Manager   SES   CloudWatch   ECR     │
                          └──────────────────────────────────────────────┘
        External: Google OIDC · Microsoft Entra ID OIDC · Google Admin SDK Directory API
```

**Process model.** One Node.js process serves the API under `/api/*`, the compiled SPA for all other GET routes, and runs scheduled jobs. There is no separate worker process; job volume (daily notification sweep, daily directory sync, daily log export per NFR-227, 5-minute scan-status sweep, daily session cleanup) does not justify one.

---

## 4. Backend Application Design

### 4.1 Module Layout (NestJS)

```
src/
├── main.ts                  # bootstrap: helmet, session, CSRF, static serving
├── app.module.ts
├── config/                  # env + Secrets Manager loading (Section 13)
├── auth/                    # OIDC controllers, session guard, RBAC guard
├── users/                   # app users, roles, preferences
├── workspace/               # Google Workspace sync service + employees
├── assets/                  # asset CRUD, specs, purchase, warranty
├── attachments/             # presigned upload/download, scan status
├── notifications/           # generation job, acknowledge/clear API
├── decommissions/           # sold/disposed/write-off workflows (FR-150–156)
├── reports/                 # report queries + CSV export
├── dashboard/               # aggregate endpoints for landing page
├── settings/                # system settings, integrations, identity providers, user mgmt
├── setup/                   # first-run wizard: setup mode, token guard, step state
│                            # machine, provisioners, policy generator (FR-183, §13a)
├── logging/                 # log destination config, export job (FR-182/NFR-227),
│                            # client-error intake (NFR-215 #4)
├── audit/                   # audit log interceptor + query API
├── jobs/                    # cron registration, advisory-lock wrapper
└── health/                  # /healthz liveness, /readyz DB check
```

### 4.2 Cross-Cutting Concerns

- **Guards (execution order):** `SessionGuard` (authenticated + idle/absolute timeout check) → `RolesGuard` (route decorated with `@Roles('HR_ADMIN', 'APP_ADMIN')`). Default is deny: routes without an explicit `@Roles` or `@Public` decorator are rejected (FR-166, NFR-205).
- **Audit interceptor:** wraps all mutating endpoints; writes `audit_log` rows with actor, entity, before/after JSON diff (secrets redacted), IP, timestamp (NFR-206). Runs in the same transaction as the mutation.
- **Validation pipe:** global zod-based pipe; unknown fields rejected (`strict()`); all IDs validated as UUIDs before hitting the ORM.
- **Error format (NFR-215):** RFC 7807 problem-details JSON (`type`, `title`, `status`, `detail`, `traceId`). Stack traces, SQL, and internal paths never returned to clients. Business errors carry **stable `type` values** from a registered catalog (e.g., `asset/duplicate-serial`, `asset/invalid-transition`, `attachment/type-not-allowed`, `decommission/read-only`) so the SPA maps them to actionable messages; validation failures include field-level errors for inline rendering (NFR-212).
- **Logging (NFR-225/226):** pino with per-environment minimum level (env/config-driven, default `debug` dev / `info` prod); redaction paths configured in the logger itself (secrets, tokens, session IDs, buyer contact fields) so redaction is not caller discipline; a request interceptor logs latency/status/route template on every request, emits EMF latency metrics per route group, and logs `warn` on requests > 1 s; Prisma query events > 500 ms logged at `warn`; unhandled exceptions and rejections logged at `error`/`fatal` with stack traces, with the same `traceId` returned in the problem-details body; every scheduled job logs outcome, duration, and item counts.
- **Client-error intake (NFR-215 #4):** `POST /api/v1/client-errors` accepts frontend exception reports (message, stack, route, `traceId`), rate-limited per session, logged at `warn`/`error`; no PII beyond the authenticated user ID.

---

## 5. Data Model

### 5.1 Schema (PostgreSQL 18, managed by Prisma migrations)

Types below use Postgres notation. All tables have `id UUID PK DEFAULT uuidv7()` (native in PostgreSQL 18 — time-ordered UUIDs give sequential index locality), `created_at`, `updated_at` unless noted. Monetary values are `NUMERIC(12,2)` — never floats.

```sql
-- Application users (from SSO)
users (
  id UUID PK,
  email CITEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  idp TEXT NOT NULL CHECK (idp IN ('google','microsoft')),
  idp_subject TEXT NOT NULL,             -- OIDC 'sub'; UNIQUE(idp, idp_subject)
  role TEXT NOT NULL DEFAULT 'VIEW_ONLY'
       CHECK (role IN ('VIEW_ONLY','HR_ADMIN','APP_ADMIN')),
  active BOOLEAN NOT NULL DEFAULT true,
  preferences JSONB NOT NULL DEFAULT '{"theme":"system","emailNotifications":true}',
  last_login_at TIMESTAMPTZ
)

-- Imported Google Workspace employees (FR-170)
workspace_employees (
  id UUID PK,
  google_id TEXT UNIQUE NOT NULL,        -- Directory API user id
  primary_email CITEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  org_unit_path TEXT,
  active BOOLEAN NOT NULL DEFAULT true,  -- false when suspended/deleted upstream
  last_synced_at TIMESTAMPTZ NOT NULL
)

manufacturers (
  id UUID PK,
  name TEXT UNIQUE NOT NULL,
  categories TEXT[] NOT NULL,            -- e.g. {'SMARTPHONE','TABLET'}
  active BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0
)  -- seeded per FR-102; editable in System Settings

assets (
  id UUID PK,
  asset_tag_seq BIGINT GENERATED ALWAYS AS IDENTITY,  -- renders as AST-000123
  category TEXT NOT NULL CHECK (category IN ('SMARTPHONE','TABLET','LAPTOP','DESKTOP')),
  manufacturer_id UUID NOT NULL REFERENCES manufacturers,
  manufacturer_other TEXT,               -- required iff manufacturer = 'Other'
  model TEXT NOT NULL,
  model_number TEXT,
  serial_number TEXT UNIQUE NOT NULL,
  physical_asset_tag TEXT,
  assigned_to UUID REFERENCES workspace_employees,    -- "Assigned to" (FR-101)
  status TEXT NOT NULL DEFAULT 'IN_STOCK'
       CHECK (status IN ('IN_STOCK','ASSIGNED','IN_REPAIR','LOST_STOLEN','DECOMMISSIONED')),
  current_condition TEXT NOT NULL
       CHECK (current_condition IN ('EXCELLENT','GOOD','FAIR','POOR','NON_FUNCTIONAL')),
  notes TEXT,
  specs JSONB NOT NULL DEFAULT '{}',     -- category-specific fields (see 5.2)
  created_by UUID NOT NULL REFERENCES users,
  updated_by UUID NOT NULL REFERENCES users
)
CREATE INDEX ON assets (category);
CREATE INDEX ON assets (status);
CREATE INDEX ON assets (assigned_to);

purchases (
  id UUID PK,
  asset_id UUID UNIQUE NOT NULL REFERENCES assets ON DELETE CASCADE,
  price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
  purchase_date DATE NOT NULL,
  vendor TEXT NOT NULL,
  po_invoice_number TEXT,
  payment_method TEXT CHECK (payment_method IN
      ('CORPORATE_CARD','PO','REIMBURSEMENT','OTHER')),
  condition_at_purchase TEXT NOT NULL CHECK (condition_at_purchase IN
      ('NEW','REFURBISHED','OPEN_BOX','USED'))
)

-- Depreciation schedules (FR-112, v1.3) — valuation parameters as objects
depreciation_schedules (
  id UUID PK,
  name TEXT UNIQUE NOT NULL,             -- e.g. 'Industry Standard — Laptops'
  description TEXT,
  method TEXT NOT NULL DEFAULT 'STRAIGHT_LINE'
       CHECK (method IN ('STRAIGHT_LINE')),          -- extensible per DEC-07
  useful_life_months INT NOT NULL CHECK (useful_life_months BETWEEN 1 AND 120),
  residual_type TEXT NOT NULL CHECK (residual_type IN ('FIXED_USD','PERCENT')),
  residual_value NUMERIC(12,2) NOT NULL CHECK (
    (residual_type = 'FIXED_USD' AND residual_value >= 0) OR
    (residual_type = 'PERCENT'   AND residual_value BETWEEN 0 AND 100)
  ),
  archived BOOLEAN NOT NULL DEFAULT false,
  created_by UUID NOT NULL REFERENCES users,
  updated_by UUID NOT NULL REFERENCES users
)

-- One schedule per category (FR-112 #2); row absent = category on global defaults
category_schedule_assignments (
  category TEXT PK CHECK (category IN ('SMARTPHONE','TABLET','LAPTOP','DESKTOP')),
  schedule_id UUID NOT NULL REFERENCES depreciation_schedules,
  assigned_by UUID NOT NULL REFERENCES users,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now()
)
-- Asset-level override: nullable FK added to assets (v1.3):
--   assets.depreciation_schedule_id UUID NULL REFERENCES depreciation_schedules
--   CREATE INDEX ON assets (depreciation_schedule_id);
-- Archived schedules must have no references: enforced in the service layer
-- (archive rejected while any asset FK or category assignment exists) and
-- backstopped by the FKs themselves (no hard DELETE while referenced).

warranties (
  id UUID PK,
  asset_id UUID UNIQUE NOT NULL REFERENCES assets ON DELETE CASCADE,
  warranty_type TEXT NOT NULL,           -- 'MANUFACTURER','EXTENDED','APPLECARE',
                                         -- 'DELL_PROSUPPORT','NONE','OTHER' (FR-110)
  start_date DATE,                       -- NULL iff warranty_type = 'NONE'
  end_date DATE,                         -- NULL iff warranty_type = 'NONE'
  provider_contact TEXT,
  terms_notes TEXT,
  -- FR-110 / AC-11: dates required unless type is NONE, forbidden when it is
  CHECK (
    (warranty_type = 'NONE'  AND start_date IS NULL     AND end_date IS NULL)
    OR
    (warranty_type <> 'NONE' AND start_date IS NOT NULL AND end_date IS NOT NULL
     AND end_date >= start_date)
  )
)
CREATE INDEX ON warranties (end_date);   -- NULLs (type NONE) never match date scans

attachments (
  id UUID PK,
  asset_id UUID NOT NULL REFERENCES assets ON DELETE CASCADE,
  s3_key TEXT UNIQUE NOT NULL,           -- 'attachments/{asset_id}/{uuid}'
  original_filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes <= 26214400),  -- 25 MB
  scan_status TEXT NOT NULL DEFAULT 'PENDING'
       CHECK (scan_status IN ('PENDING','CLEAN','INFECTED','FAILED')),
  context TEXT NOT NULL DEFAULT 'ASSET'
       CHECK (context IN ('ASSET','DECOMMISSION')),
  uploaded_by UUID NOT NULL REFERENCES users
)

notifications (
  id UUID PK,
  asset_id UUID NOT NULL REFERENCES assets ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('WARRANTY_EXPIRATION','LIFECYCLE_COMPLETION')),
  interval_label TEXT NOT NULL CHECK (interval_label IN
      ('M6','M3','M2','M1','AT_EXPIRATION')),
  event_date DATE NOT NULL,              -- the warranty end / lifecycle end date
  status TEXT NOT NULL DEFAULT 'OPEN'
       CHECK (status IN ('OPEN','ACKNOWLEDGED','CLEARED')),
  acknowledged_by UUID REFERENCES users,
  acknowledged_at TIMESTAMPTZ,
  cleared_at TIMESTAMPTZ,
  email_sent_at TIMESTAMPTZ,
  UNIQUE (asset_id, event_type, interval_label)   -- dedupe (FR-145)
)

decommissions (
  id UUID PK,
  asset_id UUID UNIQUE NOT NULL REFERENCES assets,
  decommission_type TEXT NOT NULL
       CHECK (decommission_type IN ('SOLD','DISPOSED','WRITTEN_OFF')),  -- FR-151/156
  decommission_date DATE NOT NULL,       -- when the workflow was performed
  -- FR-155: computed with the FR-111 formula AS OF the event date below
  -- (sale_date / disposal_date / writeoff_date), then frozen. App Admin
  -- corrections to that date recompute and re-freeze it (audited, FR-154).
  book_value_at_decommission NUMERIC(12,2) NOT NULL,
  condition_at_decommission TEXT,        -- required for SOLD/DISPOSED; n/a for WRITTEN_OFF
  -- SOLD fields (FR-152)
  buyer_name TEXT, buyer_email CITEXT, buyer_phone TEXT, buyer_address TEXT,
  sale_price NUMERIC(12,2) CHECK (sale_price >= 0),
  sale_date DATE, sales_transaction_number TEXT,
  parts_included TEXT[],                 -- multi-select
  parts_included_other TEXT,
  -- DISPOSED fields (FR-153)
  disposal_company TEXT, disposal_company_contact TEXT,
  disposal_cost NUMERIC(12,2) CHECK (disposal_cost >= 0),  -- 0.00 allowed
  disposal_date DATE,
  data_destruction TEXT CHECK (data_destruction IN
      ('DESTROYED_IN_HOUSE','DESTROYED_BY_VENDOR','STORAGE_REMOVED_RETAINED','NO_STORAGE_PRESENT')),
  destruction_certificate_received BOOLEAN,
  disposal_invoice_number TEXT,
  -- WRITTEN_OFF fields (FR-156, for Lost/Stolen assets)
  writeoff_date DATE,
  writeoff_circumstances TEXT,           -- required for WRITTEN_OFF
  incident_report_ref TEXT,              -- police/incident report reference (optional)
  remote_wipe_performed BOOLEAN,         -- required when the device has storage
  notes TEXT,
  archived BOOLEAN NOT NULL DEFAULT false,
  performed_by UUID NOT NULL REFERENCES users
)
-- Conditional NOT NULL rules per FR-152/153/156 enforced by CHECK constraints
-- plus application-layer zod validation (friendlier errors). Buyer contact
-- columns are personal data governed by NFR-207 (see §14a).

audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PK,
  actor_id UUID REFERENCES users,
  action TEXT NOT NULL,                  -- 'asset.update', 'settings.change', ...
  entity_type TEXT NOT NULL,
  entity_id UUID,
  before JSONB, after JSONB,             -- secrets stored as '"[REDACTED]"'
  source_ip INET,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
)  -- append-only; no UPDATE/DELETE grants for the app role

app_settings (
  key TEXT PK,                           -- 'lifecycle_months', 'residual_value',
  value JSONB NOT NULL,                  -- 'notification_intervals',
                                         -- 'workspace_sync_schedule', 'currency', ...
  updated_by UUID REFERENCES users,
  updated_at TIMESTAMPTZ NOT NULL
)  -- non-secret settings only; secrets live in Secrets Manager (Section 13)
   -- 'residual_value' (default 0.00) added per FR-180 #5 / DEC-02
   -- v1.2 keys: 'log_destination' (type + non-secret fields; credentials are
   -- Secrets Manager ARN references — FR-182), 'app_log_retention_days'
   -- (default 90, FR-182 #5), 'idp_config' (non-secret OIDC fields per
   -- provider — FR-180 #6), 'setup_state' (wizard step statuses + action log
   -- reference — FR-183; session-held until the Database step completes)

session (sid TEXT PK, sess JSONB NOT NULL, expire TIMESTAMPTZ NOT NULL)
CREATE INDEX ON session (expire);        -- connect-pg-simple schema
```

### 5.2 Category-Specific Specs (JSONB with zod discriminated union)

Spec fields (FR-103) are stored in `assets.specs` as JSONB rather than four sparse tables. A zod discriminated union keyed on `category` validates the shape on write, so invalid spec payloads never reach the database. Rationale: spec fields are read/written as a unit, never joined or aggregated individually, and adding a field becomes a code change without a migration. Fields used in reports (price, dates, category, status) remain relational columns.

### 5.3 Computed Values

Age, lifecycle end date, and depreciated value (FR-111) are **computed at query time**, never stored (except `book_value_at_decommission`; see below). Depreciation follows the FR-111 formula — `current_value = price − (price − R) × min(months_elapsed, L) / L` — where `L` and `R` are the asset's **effective schedule parameters** resolved per §5.5 (v1.3; previously the two global settings directly). Implemented once as a SQL expression used by list, dashboard, and report queries:

```sql
p.price - (p.price - eff.residual_usd) * LEAST(eff.life_months,
  (EXTRACT(YEAR FROM age(compute_date, p.purchase_date)) * 12
   + EXTRACT(MONTH FROM age(compute_date, p.purchase_date)))) / eff.life_months
-- eff.* from the §5.5 resolution join; compute_date = CURRENT_DATE for live
-- views, a horizon date for FR-135 #4 projections, or the sale/disposal/
-- write-off date when freezing (FR-155)
```

A matching TypeScript implementation exists solely for unit-testing parity (AC-02, AC-12, AC-13 boundary cases); the SQL version is authoritative.

**Book-value freeze (FR-155).** At decommission time the service evaluates this expression with `compute_date` set to the **event date entered in the workflow** — `sale_date` (Sold), `disposal_date` (Disposed), or `writeoff_date` (Written Off) — using the effective schedule parameters (§5.5) and settings in effect at that moment, and stores the result in `book_value_at_decommission`. Later changes to `lifecycle_months`, `residual_value`, or any schedule object/assignment never alter frozen values (AC-12, AC-13). An App Admin correction (FR-154) that changes the event date recomputes and re-freezes the value inside the same audited transaction.

**Lifecycle end date is schedule-independent (DEC-07):** it is always `purchase_date + lifecycle_months` from `app_settings` — the §5.5 resolution feeds valuation only, so notifications (§10) never read schedule parameters.

### 5.4 Status/Assignment Invariants (FR-105)

Enforced in the assets service on every write, inside the write transaction:

| Action | Rule |
|---|---|
| Set `assigned_to` on an `IN_STOCK` asset | Status transitions to `ASSIGNED` automatically |
| Clear `assigned_to` on an `ASSIGNED` asset | Status transitions to `IN_STOCK` automatically |
| `IN_REPAIR` / `LOST_STOLEN` | Assignee may be set or cleared; status unchanged |
| Any write setting `status = DECOMMISSIONED` directly | Rejected — only the decommission workflow (FR-150/156) sets it, and it clears `assigned_to` |
| Assign to a `DECOMMISSIONED` asset | Rejected (409) |

A DB-level CHECK (`status <> 'DECOMMISSIONED' OR assigned_to IS NULL`) backstops the service logic.

### 5.5 Effective Depreciation Schedule Resolution (FR-112) *(new in v1.3)*

Precedence — **asset schedule → category schedule → global defaults** — is resolved in SQL so every consumer (asset list/detail, dashboard, all reports, the freeze) shares one implementation:

```sql
LEFT JOIN depreciation_schedules ds_asset
       ON ds_asset.id = a.depreciation_schedule_id
LEFT JOIN category_schedule_assignments csa ON csa.category = a.category
LEFT JOIN depreciation_schedules ds_cat ON ds_cat.id = csa.schedule_id
CROSS JOIN LATERAL (
  SELECT
    COALESCE(ds_asset.useful_life_months, ds_cat.useful_life_months, $1) AS life_months,
    CASE COALESCE(ds_asset.residual_type, ds_cat.residual_type, 'FIXED_USD')
      WHEN 'PERCENT' THEN p.price *
        COALESCE(ds_asset.residual_value, ds_cat.residual_value, 0) / 100
      ELSE COALESCE(ds_asset.residual_value, ds_cat.residual_value, $2)
    END AS residual_usd,
    COALESCE(ds_asset.name, ds_cat.name, 'Global default') AS schedule_name,
    CASE WHEN ds_asset.id IS NOT NULL THEN 'ASSET'
         WHEN ds_cat.id   IS NOT NULL THEN 'CATEGORY'
         ELSE 'GLOBAL' END AS schedule_source
) eff
-- $1 = lifecycle_months, $2 = residual_value (global fallback, FR-180 #5)
```

Notes:

- **Archived schedules still resolve** for assets/categories that reference them (archive is blocked while referenced, so this is a defensive property, not an expected state).
- `schedule_name`/`schedule_source` surface on the asset detail view (FR-112 #3) and the depreciation report rows (FR-135 #4).
- **Bulk apply** (`POST /assets/bulk/schedule`) runs in one transaction: updates `depreciation_schedule_id` for all selected non-decommissioned assets, counts skipped decommissioned ones, and writes a single audit row with the schedule ID, asset IDs, and counts (FR-112 #6). Clearing (`scheduleId: null`) uses the same path.
- **Category assignment** is an upsert on `category_schedule_assignments` (PK = category enforces one-per-category); clearing deletes the row, reverting the category to global defaults.
- The percentage residual is converted to USD **per asset** at query time (`price × pct / 100`), so a "10% residual" schedule behaves correctly across assets of different purchase prices.

---

## 6. API Design

REST over HTTPS, JSON, versioned under `/api/v1`. OpenAPI spec auto-generated by NestJS and used for contract tests.

### 6.1 Conventions

- Pagination: `?page=1&pageSize=25` (max 100); responses include `{ items, page, pageSize, totalItems }`.
- Sorting/filtering: `?sort=purchaseDate:desc&category=LAPTOP&status=ASSIGNED&purchasedAfter=2023-01-01`. Filter parameters whitelisted per endpoint; unknown parameters rejected (supports FR-135/FR-137).
- Mutations require the CSRF header (Section 7.4).
- All IDs are opaque UUIDs; no sequential IDs or tokens in URLs (NFR-201).

### 6.2 Endpoint Summary

| Method + Path | Roles | Purpose |
|---|---|---|
| `GET /api/v1/auth/login/{google\|microsoft}` | public | Begin OIDC flow (302 to IdP) |
| `GET /api/v1/auth/callback/{idp}` | public | OIDC callback; establishes session |
| `POST /api/v1/auth/logout` | any | Destroy session |
| `GET /api/v1/me` | any | Current user, role, preferences |
| `PATCH /api/v1/me/preferences` | any | Theme, email opt-in (FR-176/177) |
| `GET /api/v1/dashboard/summary` | any | Counts, totals, category values (FR-130) |
| `GET /api/v1/dashboard/charts` | any | Series for FR-131 charts |
| `GET/POST /api/v1/assets` · `GET/PATCH /api/v1/assets/{id}` | GET: any; write: HR/App Admin | Asset CRUD (no DELETE; status changes only); `PATCH` accepts `depreciationScheduleId` (FR-112 single-asset assignment) |
| `POST /api/v1/assets/bulk/schedule` | HR/App Admin | Bulk apply/clear a depreciation schedule (FR-112 #2); returns per-asset applied/skipped result |
| `GET/POST /api/v1/schedules` · `GET/PATCH /api/v1/schedules/{id}` · `POST /api/v1/schedules/{id}/archive` | GET: any; write: App Admin | Depreciation schedule CRUD (FR-112 #1/#6); archive rejected while assigned; response includes usage (category assignments + asset count) |
| `GET/PUT/DELETE /api/v1/settings/category-schedules/{category}` | App Admin | One-per-category schedule assignment (FR-112 #2, FR-180 #7) |
| `POST /api/v1/assets/{id}/attachments` | HR/App Admin | Returns presigned PUT (Section 12) |
| `POST /api/v1/attachments/{id}/download-url` | any | Returns 5-min presigned GET after authz check |
| `DELETE /api/v1/attachments/{id}` | HR/App Admin | Soft delete + S3 delete |
| `GET /api/v1/notifications` · `POST .../{id}/acknowledge` · `POST .../{id}/clear` · `POST .../clear-acknowledged` | GET: any; actions: HR/App Admin | FR-144 |
| `POST /api/v1/assets/{id}/decommission` | HR/App Admin | Sold/Disposed/Written Off workflow (FR-150–153, FR-156) |
| `PATCH /api/v1/decommissions/{id}` | App Admin | Audited corrections (FR-154); event-date changes re-freeze book value (FR-155) |
| `GET /api/v1/reports/{inventory\|value\|age\|depreciation\|warranty\|lifecycle\|assignment\|decommission}` (+ `?format=csv`) | any | FR-135; decommission report omits buyer contact columns for View Only callers (NFR-207). The `depreciation` report returns, per asset, the effective schedule name/source and **projected values at +3/6/12/18/24/36 months** (FR-135 #4, v1.3): the §5.3 expression evaluated once per horizon with `compute_date = run_date + horizon`, per-category subtotals and grand totals per horizon, decommissioned assets excluded |
| `GET /api/v1/employees?query=` | any | "Assigned to" typeahead (active only, FR-172) |
| `GET/PATCH /api/v1/settings/*` · `POST /api/v1/settings/integrations/{provider}/test` · `POST /api/v1/settings/workspace/sync` | App Admin | FR-180 |
| `GET/PATCH /api/v1/settings/users` | App Admin | Role management |
| `GET/PATCH /api/v1/settings/logging` · `POST /api/v1/settings/logging/test` | App Admin | FR-182 destination, retention, test connection |
| `GET/PATCH /api/v1/settings/idp` · `POST /api/v1/settings/idp/{provider}/validate` | App Admin | FR-180 #6 identity providers; live sign-in validation |
| `POST /api/v1/client-errors` | any (rate-limited) | Frontend exception reports (NFR-215 #4) |
| `GET/POST /api/v1/setup/*` | setup token (pre-auth, setup mode only) | First-run wizard: state, step submission, provisioning actions, validate sign-in, completion report (FR-183, §13a) |
| `GET /api/v1/audit` | App Admin | Audit log query |
| `GET /healthz` · `GET /readyz` | ALB only | Liveness / DB readiness |

Secret-bearing settings endpoints accept values on write and return only `{ configured: true, lastFour: "…abcd", updatedAt }` on read (FR-180).

---

## 7. Authentication and Session Design

### 7.1 OIDC Flows

Both providers use **Authorization Code + PKCE** via `openid-client`:

- **Google:** issuer `https://accounts.google.com`, scopes `openid email profile`. Optional `hd` claim check against the company domain (configurable in System Settings) to reject consumer accounts.
- **Microsoft:** issuer `https://login.microsoftonline.com/{tenant_id}/v2.0` with a **configured tenant ID** (not `common`), scopes `openid email profile`. Tenant restriction prevents sign-in from arbitrary Microsoft accounts.

Flow: server generates `state`, `nonce`, and PKCE verifier, stores them in a short-lived pre-auth session, redirects to the IdP. On callback, the server validates `state`, exchanges the code, verifies the ID token (issuer, audience, nonce, signature via JWKS), then upserts the `users` row matched on `(idp, idp_subject)` and **regenerates the session ID** (NFR-201). ID/refresh tokens from the IdP are not persisted; the app maintains its own session.

First-time users get `VIEW_ONLY` (FR-161). Deactivated users (`active=false`) are rejected at callback with a clear message. **Exception (FR-183 #2):** during setup mode, the account completing the wizard's validated sign-in is bound to the setup session and granted `APP_ADMIN` at setup completion.

**Runtime-configurable OIDC (v1.2, FR-180 #6 / FR-183).** Client IDs, client secrets, the Google `hd` restriction, and the Microsoft tenant ID are no longer deployment-time values: they are written by the setup wizard or the Identity Providers settings section (secrets to Secrets Manager, non-secret fields to `app_settings.idp_config`). The auth module holds the `openid-client` issuer/client instances in a cache invalidated on configuration change, so updates take effect without a task restart. At boot with no IdP configured, only setup-mode routes are served. Each provider's settings page exposes the "Validate sign-in" action: a full Authorization Code + PKCE round-trip in a popup against the candidate configuration, reporting specific failures (redirect URI mismatch, invalid secret, wrong tenant, unpublished consent screen).

### 7.2 Session Storage and Cookies

- Server-side sessions in the `session` table; the browser holds only an opaque `sid` in a cookie: `HttpOnly; Secure; SameSite=Lax; Path=/` — no `Domain` attribute (host-only).
- Session payload: `userId`, `role`, `loginAt`, `lastActivityAt`.
- Session secret loaded from Secrets Manager at boot.

### 7.3 Timeouts (NFR-202)

- **Idle:** `SessionGuard` compares `lastActivityAt` on every authenticated request; > 60 minutes → session destroyed, 401 returned. Otherwise `lastActivityAt` is refreshed (rolling).
- **Absolute:** `loginAt` older than 12 hours → session destroyed regardless of activity.
- **Client warning:** the SPA tracks user interaction; at 55 minutes idle it shows a modal ("Stay signed in?"). "Stay signed in" calls `GET /api/v1/me` to refresh the rolling window. On 401, the SPA redirects to the login page.
- Expired rows purged by `connect-pg-simple`'s pruning plus a daily cleanup job.

### 7.4 CSRF

Defense in depth on all state-changing requests:
1. `SameSite=Lax` cookie.
2. **Origin/Referer validation** against the configured application origin.
3. **Custom header requirement:** the SPA sends `X-Requested-With: XMLHttpRequest` on all mutations; the server rejects mutations without it (cross-origin forms cannot set custom headers without a CORS preflight, which the API does not allow — CORS is disabled entirely since the SPA is same-origin).

---

## 8. Authorization Design

Role checks are declarative (`@Roles(...)` decorator) and enforced in `RolesGuard` (FR-165/166). Additional object-level rules:

- Decommissioned assets: write attempts by HR Admins return 403; App Admin corrections route through the audited `PATCH /decommissions/{id}` endpoint (FR-154).
- Attachment downloads: the presigned-URL endpoint verifies the attachment's `scan_status = 'CLEAN'` and the caller's session before signing.
- The database role used by the application has no `DELETE` grant on `audit_log` and no DDL rights; migrations run under a separate role.

---

## 9. Google Workspace Sync (FR-170–172)

- **Client:** `googleapis` Node library, Admin SDK Directory API `users.list`, service account with **domain-wide delegation**, scope `https://www.googleapis.com/auth/admin.directory.user.readonly`, impersonating the delegated admin email configured in System Settings.
- **Sync algorithm (daily cron + "Sync now"):**
  1. Page through `users.list(domain, maxResults=500)`.
  2. Upsert on `google_id`; set `active = !suspended`.
  3. Any local employee absent from the response → `active = false`.
  4. After sync, flag assets where `assigned_to` references an inactive employee; these surface as a dashboard warning card (FR-171). Assignment is **not** auto-cleared — reassignment is a human decision.
- **Failure handling:** sync errors logged and surfaced as a System Settings banner with the last successful sync time; a CloudWatch metric filter alarms if sync fails 3 consecutive days.
- The service account JSON key is stored in Secrets Manager; the upload endpoint writes it there directly and never persists it to the database or logs.

---

## 10. Notification Engine (FR-140–145)

**Daily job (02:00 UTC, cron via `@nestjs/schedule`, wrapped in `pg_advisory_lock`):**

1. Compute per active (non-decommissioned) asset:
   - `warranty_event_date = warranties.end_date` — **skipped when warranty type is `NONE`** (`end_date IS NULL`); such assets never produce warranty notifications (FR-141, AC-11)
   - `lifecycle_event_date = purchases.purchase_date + lifecycle_months` (from settings, DEC-01)
2. For each event date and each **configured** interval offset (`notification_intervals` from settings; defaults 6/3/2/1 months and 0, per FR-142) — if `event_date - offset <= today`, attempt `INSERT ... ON CONFLICT (asset_id, event_type, interval_label) DO NOTHING`. The unique constraint is the dedupe mechanism (FR-145); running the job twice is harmless. This "first evaluation at or after the mark" rule is exactly the semantics AC-03 verifies.
3. For rows inserted in this run, send one **digest email** per admin recipient (HR/App Admins with `emailNotifications: true`) via SES, then stamp `email_sent_at`. Digest format avoids per-asset email noise.

**Catch-up behavior:** because the check is `<= today` rather than `= today`, a missed day (task restart, deploy) still produces the notification on the next run.

**State machine:** `OPEN → ACKNOWLEDGED → CLEARED` (clear also allowed directly from `OPEN`). Acknowledge/clear record actor and timestamp; cleared notifications remain queryable in the App Admin audit view (FR-144). The bell count = `OPEN` notifications; the landing-page panel shows `OPEN` and `ACKNOWLEDGED`.

---

## 11. Frontend Design

### 11.1 Structure and Routing

```
src/
├── app/            # router, providers (QueryClient, ThemeProvider), layout shell
├── components/     # shadcn/ui-derived primitives, DataTable, charts, StatusBadge
├── features/
│   ├── dashboard/  ├── assets/       ├── reports/
│   ├── notifications/  ├── decommission/  ├── settings/  └── profile/
└── lib/            # api client (fetch wrapper w/ CSRF header), formatters
```

React Router v8 (library mode; v8 was current at scaffold time per TEC-003) routes: `/` (dashboard), `/assets`, `/assets/:id`, `/assets/new`, `/reports/:reportKey`, `/settings/*` (guarded client-side by role from `/api/v1/me`; server enforces regardless), `/profile`, `/login`.

### 11.2 Layout (FR-130, FR-175)

- Left sidebar: navigation (Dashboard, Assets, Reports, Notifications, and Settings for App Admins). **Bottom-left user menu**: avatar + name; click opens a popover (shadcn/ui `Popover`) with **User Profile**, **System Settings** (App Admin only), and **Sign out**.
- Header: page title, notification bell with unread count.
- Asset form: category selection first; spec section renders the category's field set (FR-104). Multi-step layout: Details → Specs → Purchase & Warranty → Attachments.

### 11.3 Theming (NFR-211)

Tailwind `darkMode: 'class'` with CSS custom properties. Dark palette (navy-based):

| Token | Light | Dark |
|---|---|---|
| `--background` | `#F8FAFC` | `#0B1220` |
| `--surface` / card | `#FFFFFF` | `#111C33` |
| `--surface-raised` | `#F1F5F9` | `#16233F` |
| `--border` | `#E2E8F0` | `#243452` |
| `--primary` | `#1D4ED8` | `#60A5FA` |
| `--text` | `#0F172A` | `#E2E8F0` |
| `--text-muted` | `#64748B` | `#94A3B8` |

All pairings verified against WCAG 2.1 AA (4.5:1 body text). Theme preference (`light | dark | system`) persists via `PATCH /me/preferences`; on load, an inline pre-hydration script applies the last-known theme from `localStorage` (mirror of the server value) to prevent a flash of the wrong theme. Server value is authoritative and syncs `localStorage` after `/me` resolves (FR-177).

### 11.4 Tables, Filters, Report State

The shared `DataTable` component (TanStack Table) provides column sorting, filter controls, pagination, and CSV export triggering the server-side `?format=csv` endpoint. On the asset list it additionally supports **row multi-select with a bulk-actions bar** (v1.3): "Apply depreciation schedule" / "Clear schedule" for HR/App Admins, calling `POST /assets/bulk/schedule` and surfacing the applied/skipped result (FR-112 #2). Filter and sort state serializes into **URL query parameters** (filter values only — never tokens or IDs of other users' sessions), which satisfies FR-137 (state survives navigation) and allows shareable filtered views; authorization is still enforced server-side on every request.

### 11.5 Visual Indicators (FR-130)

`StatusBadge` component derives severity from computed dates: red = warranty expired or lifecycle complete; amber = within 90 days; green = otherwise. Used consistently in tables, asset detail, and dashboard cards.

### 11.6 Error Handling (NFR-215) *(new in v1.2)*

- **Route-level error boundaries:** each React Router route renders inside an error boundary; on an unexpected rendering or query error it shows a friendly error state with a Retry action and the `traceId`, while the sidebar/header shell stays interactive. No blank pages.
- **Mutation failures preserve input:** forms keep their state on error; the problem-details `type` maps to a registered message catalog (matching the backend catalog, §4.2) rendered inline or as a toast; unknown types fall back to a generic message plus `traceId`.
- **Client-error reporting:** a global `window.onerror`/`unhandledrejection` handler and the boundary `componentDidCatch` post to `/api/v1/client-errors` (debounced, capped per session) so client failures are operator-visible.
- The setup wizard (§13a) uses the same boundary and catalog machinery, with remediation-hint rendering for environment-check failures.

---

## 12. Attachment Pipeline (FR-120–123)

**Upload:**
1. Client calls `POST /assets/{id}/attachments` with filename, content type, size. Server validates type/size/count limits, creates an `attachments` row (`scan_status=PENDING`), and returns a presigned S3 `PUT` URL (5-minute expiry) for key `attachments/{asset_id}/{uuid}`.
2. Client uploads directly to S3 (traffic bypasses the app container, keeping the task small).
3. S3 `ObjectCreated` event triggers the **ClamAV Lambda** (container-image Lambda, ~2 GB memory, ClamAV binary + definitions baked into the image; definitions refreshed by rebuilding the image on a weekly scheduled pipeline). The Lambda also verifies **magic bytes** against the declared content type (FR-123).
4. Lambda tags the S3 object (`scan=clean|infected`) and updates `scan_status` by calling an internal, IAM-authenticated endpoint — or, simpler and chosen here, by writing directly to the database is **not** done (Lambda has no VPC/DB access by design); instead the app polls S3 object tags for `PENDING` attachments via a 5-minute sweep job and updates rows accordingly. Infected files are moved to a quarantine prefix with no read access.
5. UI shows "Scanning…" until `CLEAN`; downloads are blocked otherwise.

**Download:** `POST /attachments/{id}/download-url` → authz check → 5-minute presigned `GET` with `response-content-disposition: attachment` (FR-122). Bucket enforces TLS-only and blocks all public access (INF-307).

**Deletion/purge (NFR-207):** `DELETE /attachments/{id}` soft-deletes the row and deletes the current S3 object immediately. Because the bucket is versioned (INF-307), a lifecycle rule expires **noncurrent versions after 30 days** and removes expired delete markers, so deleted attachment content is fully purged from S3 well inside the 90-day window NFR-207 requires.

---

## 13. Configuration and Secrets (NFR-204)

**Two configuration tiers:**

| Tier | Storage | Examples |
|---|---|---|
| Non-secret settings | `app_settings` table (editable in UI) | lifecycle months, residual value, notification intervals, manufacturer list, sync schedule, log destination type + non-secret fields, app log retention days, IdP non-secret config |
| Secrets | AWS Secrets Manager | DB credentials, session secret, OIDC client secrets, AI provider API keys (OpenAI/Anthropic/Gemini), Workspace service-account key, log-destination credentials (SMB password / S3 keys — FR-182), one-time setup token (FR-183) |

**Runtime loading:** the ECS task definition injects secret **ARNs**, not values, via the `secrets` field; ECS resolves them at task start using the task execution role. Secrets edited through System Settings (FR-180) are written to Secrets Manager by the app's task role (`secretsmanager:PutSecretValue` scoped to the app's ARN prefix) and re-read on demand — no restart needed for AI keys or the Workspace key; DB credential changes require a task restart and are documented as such in the UI.

**Database settings in System Settings:** host, port, database, username, password (write-only), SSL mode, pool size are displayed/edited per FR-180 #2. The password field writes to Secrets Manager; the "Test connection" action opens a throwaway connection with the candidate values before saving.

**Depreciation Schedules (FR-180 #7, v1.3):** the settings section is a management UI over the relational `depreciation_schedules` and `category_schedule_assignments` tables (§5.1) — not `app_settings` keys — using the §6.2 schedule endpoints. It lists each schedule with its usage (category assignments and asset-level count from the archive-guard query), hosts the one-per-category assignment control, and cross-references the FR-180 #5 global lifecycle/residual settings as the fallback. No secrets are involved; changes are audited per FR-181 (bulk assignment audits include asset counts, FR-112 #6).

**AI integrations (FR-180 #1):** v1 stores and validates keys ("Test connection" issues a minimal authenticated request: OpenAI `GET /v1/models`, Anthropic `POST /v1/messages` with a 1-token probe, Gemini `GET /v1beta/models`). No product feature consumes these keys yet; the integration point is a `AiProviderService` interface reserved for future use. Per NFR-207, the test probes carry **no application data** — the interface contract for any future consumer must be reviewed against NFR-207 before transmitting asset, employee, or buyer data to a provider.

---

## 13a. First-Run Setup Workflow (FR-183) *(new in v1.2)*

**Setup mode.** At boot and on relevant state changes, the app evaluates: `no APP_ADMIN user exists OR any required setup step incomplete` (from `setup_state`). While true, a global guard redirects all non-exempt routes (health, auth, `/setup/*`, static assets) to the wizard. Wizard state lives in the pre-auth setup session until the Database step completes, then moves to `app_settings.setup_state`.

**Token gate.** The one-time setup token is generated by the deployment (random 256-bit, stored in Secrets Manager, shown in deploy output/runbook), verified with a constant-time comparison, rate-limited (5 attempts/min via the global throttler), expires 72 h after generation (regenerable by re-running the deployment step), and is deleted from Secrets Manager at setup completion. It gates the setup session only — it is never a login credential (FR-160 holds).

**Step state machine.** Steps: `lets-get-started → environment-check → database → object-storage → logging → sso → workspace? → email? → ai? → review → complete` (deferrable steps skippable, FR-183 #4). Each step record: `status (pending|in_progress|passed|skipped|failed)`, inputs summary (secrets redacted), validation output, actor (`administrator` or `installer`), timestamps. Every transition is appended to the **setup action log** (audit rows with `action='setup.*'` plus a downloadable NDJSON rendering for the completion page).

**Let's Get Started page.** Renders the prerequisite checklist with live detection where possible (DB reachable? schema current? bucket exists? log groups exist? IdP configured?) and captures the mode choice:
- **Guided:** administrator walks each step; the wizard validates and, where authorized by the task role, provisions.
- **Automatic:** administrator supplies temporary elevated privileges — preferred form is an **assumable role ARN** (the task role calls `sts:AssumeRole`; the role's trust policy names the task role); fallback is temporary access keys. Credentials are held in the setup session's server-side memory only — never in the database, Secrets Manager, or logs — and the STS session is capped at the setup-token lifetime.

**Provisioners** (shared by both modes; all idempotent verify-or-create, all actions audited):
- *Database:* verify connectivity + `prisma migrate status`; on consent, `prisma migrate deploy` (same mechanism as the boot entrypoint, §15.3 — on a standard deployment this is a no-op verify).
- *Object storage:* head-bucket probe + write/read/delete probe; on consent/automatic, create bucket with the INF-307 control set (public-access block, SSE-KMS, versioning, TLS-only policy, lifecycle rules).
- *Logging:* verify-or-create log groups (never fail on pre-existing), apply retention to the application group only; S3/SMB destinations validated per FR-182 #3 and folder structure created per FR-182 #4.

**Automatic-mode orchestrator.** A step executor runs the provisioners in order without prompts, recording each action. It **pauses at the SSO step** (provider-console work is human-only), sets state `waiting_for_sso`, and shows the provider setup pages (§7.1). On the first successful "Validate sign-in" it resumes automatically through the remaining steps to completion. Deferrable integrations stay deferred (they also need third-party consoles).

**SSO provider pages.** Per-provider instruction pages (Google Cloud Console OAuth client; Entra app registration) with copyable redirect URL and origin, provider-specific credential fields, and the validate flow from §7.1. At least one provider must validate; the administrator then signs in through it to bind the future App Admin account (FR-183 #2).

**Completion.** Before rendering "Congratulations — Setup is Complete!", the app runs its self-verification suite: DB connectivity + schema version, object-storage probe, logging-destination write, and a check that a validated IdP and bound admin account exist. The page presents: (1) the per-step report (installer vs. administrator actions), (2) the downloadable setup action log, and (3) the **generated runtime IAM policy JSON** — produced by populating the §16 task-role policy template with the ARNs actually created/configured in this run (log groups, bucket, secrets, SES identity when configured) — plus instructions to attach it to the task role and revoke the temporary setup privileges (NFR-205). Completing setup grants `APP_ADMIN` to the bound account, invalidates the setup token, discards any temporary credentials, and exits setup mode.

**Re-runs.** App Admins re-run individual sections from System Settings; these execute the same step components under normal RBAC without re-entering setup mode.

---

## 14. Security Design Details (NFR-200–207)

- **Headers (via helmet + explicit CSP):**
  ```
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self';
    img-src 'self' data: blob:; connect-src 'self' https://<attachments-bucket>.s3.<region>.amazonaws.com;
    frame-ancestors 'none'; base-uri 'self'; form-action 'self'
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  ```
  Vite production builds emit no inline scripts, so no nonces/`unsafe-inline` are needed. `connect-src` includes the S3 bucket origin for direct uploads.
- **XSS:** React output encoding; `dangerouslySetInnerHTML` banned via ESLint rule (`react/no-danger`); no rich-text fields in v1 (notes render as plain text).
- **Container hardening:** multi-stage build (`node:24-alpine` build → `gcr.io/distroless/nodejs24-debian13` runtime), non-root `USER`, read-only root filesystem with a tmpfs mount for `/tmp`, no shell in the runtime image. *(Runtime base moved from debian12 to debian13 by stakeholder-approved change request, 2026-07-17 — see §25.)*
- **Rate limiting:** `@nestjs/throttler` — 300 req/min per session globally; 10 req/min on auth endpoints.
- **Data at rest:** RDS (KMS), S3 (SSE-KMS), Secrets Manager (KMS), CloudWatch Logs (KMS) — all with a customer-managed key.
- **DB transport:** Prisma connection string with `sslmode=verify-full` and the RDS CA bundle baked into the image; `rds.force_ssl=1` parameter group.

### 14a. Privacy and Data Retention (NFR-207)

| Data | Design mechanism |
|---|---|
| Buyer contact details (FR-152) | Serialized only in HR Admin / App Admin responses: the decommission report serializer and its CSV export drop `buyer_email`, `buyer_phone`, `buyer_address` (and `buyer_name` in exports) when the caller's role is View Only. Enforced in the report service, not the UI; covered by a contract test. |
| Decommission records | No automated deletion — retained ≥ 7 years as financial records. The `archived` flag hides them from default views without removing data. Anonymization after the retention period is a manual, audited App Admin correction (FR-154). |
| Employee directory records (FR-170) | Never hard-deleted while referenced by an asset or decommission record; deactivation (`active=false`) is the only lifecycle state change. |
| Deleted attachments | Purged from S3 within ~30 days via the noncurrent-version lifecycle rule (§12), inside NFR-207's 90-day bound. |
| Audit-log source IPs | Retained with the 1-year CloudWatch/audit retention (NFR-206); no separate handling. |
| AI providers | No application data transmitted in v1 (§13). |

---

## 15. Infrastructure Design

### 15.1 Network

| Resource | Value |
|---|---|
| VPC | `10.20.0.0/22`, 2 AZs |
| Public subnets | `10.20.0.0/26`, `10.20.0.64/26` — ALB, single NAT egress (INF-301 as amended 2026-07-17: **dev** = self-managed NAT instance, fck-nat on `t4g.nano`; **prod** = managed NAT Gateway; selected per env via tfvars) |
| Private app subnets | `10.20.1.0/25`, `10.20.1.128/25` — ECS tasks; route 0.0.0.0/0 → NAT |
| Private DB subnets | `10.20.2.0/26`, `10.20.2.64/26` — RDS; **no NAT route** (INF-300) |
| VPC endpoints | S3 gateway (free) in both envs. Interface endpoints (Secrets Manager, ECR api+dkr, CloudWatch Logs): **omitted in dev** — AWS API calls egress via NAT (stakeholder decision 2026-07-17, resolving §22 item 3 for dev); prod decision deferred to the P10-02 stand-up review |

### 15.2 Security Groups (INF-305)

| SG | Inbound | Outbound |
|---|---|---|
| `alb-sg` | 443 from `0.0.0.0/0` (80 open only for the HTTPS redirect listener) | app port to `app-sg` |
| `app-sg` | app port (3000) from `alb-sg` | 5432 to `db-sg`; 443 to VPC endpoints + NAT (IdP/Google API/SES egress) |
| `db-sg` | 5432 from `app-sg` | none |
| `vpce-sg` | 443 from `app-sg` | — |

### 15.3 Compute and Data

- **ECS Fargate:** cluster with one service; task = 0.5 vCPU / 1 GB (INF-303); `desiredCount=1`, deployment `minimumHealthyPercent=100 / maximumPercent=200` (new task healthy before old drains — zero-downtime deploys); circuit breaker with automatic rollback enabled. ECS Exec enabled but gated by IAM and logged.
- **ALB:** HTTPS listener with ACM cert, `ELBSecurityPolicy-TLS13-1-2-2021-06` (INF-302); target group health check `GET /healthz`, healthy threshold 2, interval 15 s; idle timeout 60 s.
- **RDS:** PostgreSQL 18, `db.t4g.micro`, 20 GB gp3 with autoscaling ceiling 50 GB, single-AZ, 7-day automated backups + daily snapshot copy, deletion protection, Performance Insights (free tier), parameter group with `rds.force_ssl=1` (INF-304, NFR-221).
- **Migrations:** container entrypoint runs `prisma migrate deploy` before starting the server, guarded by Prisma's built-in migration lock. Acceptable for a single-task service; revisit if scaled.
- **Estimated monthly cost (us-east-1, approximate):** **dev** (as amended 2026-07-17): NAT instance ~$3 + ALB ~$18 + Fargate ~$18 + RDS ~$13 + S3/SES/Secrets/logs/KMS < $8 ≈ **$55–65/month**. **prod** (at Phase 10, with managed NAT GW ~$33 and the endpoint decision pending): ≈ **$85–115/month**. The former interface-endpoint line (~$22–29/mo) is omitted in dev per the resolved §22 item 3.

---

## 16. Terraform Layout (IAC-400–403)

```
infra/
├── bootstrap/            # state bucket + DynamoDB lock table (applied once, manually)
├── modules/
│   ├── network/          # VPC, subnets, NAT, route tables, VPC endpoints
│   ├── alb/              # ALB, listeners, target group, ACM validation
│   ├── ecs/              # cluster, task def, service, task/execution IAM roles
│   ├── rds/              # instance, subnet group, parameter group
│   ├── s3/               # attachments bucket, policies, lifecycle
│   ├── secrets/          # secret shells (values set out-of-band or random_password)
│   ├── lambda-clamav/    # scanner Lambda, S3 event notification, ECR repo
│   ├── observability/    # log groups, metric filters, alarms, SNS topic
│   └── iam-github-oidc/  # GitHub OIDC provider + deploy roles
├── envs/
│   ├── dev/    (main.tf, backend.tf, dev.tfvars)
│   └── prod/   (main.tf, backend.tf, prod.tfvars)
└── .tflint.hcl, .checkov.yaml
```

- State: S3 backend per env (`env/dev/terraform.tfstate`), SSE-KMS, DynamoDB locking (IAC-401).
- DB master password: ~~`random_password` → `aws_secretsmanager_secret_version`; marked `sensitive`~~ *(amended 2026-07-17, stakeholder approved with P1-06): RDS-managed via `manage_master_user_password` with the secrets CMK — the value never exists in Terraform code, plan, or state.* State bucket access restricted to the deploy role and break-glass admins.
- Two GitHub deploy roles: `gha-app-push` (ECR push + ECS service update + PassRole on task roles only) and `gha-infra-apply` (broader, but bounded by a permissions boundary denying IAM user/key creation) — least privilege per NFR-205.
- Tagging enforced via `default_tags` on the provider (IAC-402).
- **v1.2 task-role additions:** `logs:CreateLogGroup`/`logs:PutRetentionPolicy` scoped to the `/ecs/asset-mgmt/*` prefix (FR-183 CloudWatch provisioning); `secretsmanager` read/put on the log-destination and setup-token ARNs; `sts:AssumeRole` allowed only when the automatic-setup role ARN is supplied (the trust policy of that role names the task role — §13a). The attachments bucket remains Terraform-created (P1-08); the wizard's bucket provisioner normally verifies it, and creates it only under the automatic-mode temporary credentials.
- **Setup-token secret** added to the `secrets` module: generated by `random_password` at apply, surfaced as a Terraform output for the runbook, deleted by the app at setup completion.
- The **generated runtime policy** on the completion page (§13a) is rendered from the same policy template this module maintains, populated with the run's actual ARNs — the template is the single source of truth so IaC-applied and page-generated policies cannot drift.

---

## 17. CI/CD Design

### 17.1 App Pipeline — `.github/workflows/app-ci.yml` (CI-405)

Triggers: `pull_request`, `push: [main]`.

```
jobs:
  lint-sast:      ESLint, tsc --noEmit, semgrep (p/owasp-top-ten + p/typescript), gitleaks
  deps:           npm audit --audit-level=high, trivy fs --scanners vuln .
  unit:           vitest (frontend) + jest (backend), coverage gate ≥80% changed lines
  integration:    jest + Postgres 18 service container, prisma migrate deploy,
                  API contract tests against generated OpenAPI spec
  build:          docker build (multi-stage), tag {git-sha}
  image-scan:     trivy image --severity HIGH,CRITICAL --exit-code 1
  e2e-dast:       docker compose up (app + postgres); Playwright full regression
                  suite (login stubbed via test-only OIDC issuer, asset CRUD,
                  decommission, reports, notifications); then OWASP ZAP baseline
                  scan against the running container (fail on WARN+ per policy file)
  publish:        main only — aws-actions/configure-aws-credentials (OIDC → gha-app-push),
                  push to ECR, write image tag to workflow output/artifact
```

A separate scheduled workflow (weekly) runs the ZAP **full active scan** against the dev environment and rebuilds the ClamAV Lambda image with fresh definitions.

### 17.2 Infra Pipeline — `.github/workflows/infra-cd.yml` (CI-410–412)

Trigger:
```yaml
on:
  workflow_run:
    workflows: ["app-ci"]
    types: [completed]
    branches: [main]
jobs:
  gate:
    if: github.event.workflow_run.conclusion == 'success'
```

```
jobs:
  static:      terraform fmt -check, validate, tflint, checkov
  preflight:   assume gha-infra-apply via OIDC; verify:
               - sts get-caller-identity succeeds with expected role
               - state bucket readable, lock table reachable
               - ACM certificate status == ISSUED
               - ECR image tag (from triggering run) exists
               - referenced Secrets Manager ARNs exist
               - service quota headroom (EIP, VPC) via service-quotas API
  plan:        terraform plan -out=tfplan; plan summary posted to run
  plan-tests:  terraform show -json tfplan | assertions (Terratest):
               - rds publicly_accessible == false, storage_encrypted == true
               - S3 public access block fully enabled
               - SG rules match spec (no 0.0.0.0/0 except ALB 443/80)
               - ALB listener policy == TLS13-1-2-2021-06
  apply:       GitHub Environment 'prod' w/ required reviewer; terraform apply tfplan;
               update ECS service to new image tag; aws ecs wait services-stable
  smoke:       curl https://<domain>/healthz (expect 200);
               openssl s_client verification of TLS 1.3 negotiation;
               on failure: roll back task definition to previous revision, fail run
```

Branch protection on `main`: required status checks (all app-ci jobs), required review, no force-push. GitHub Secrets contain no AWS credentials; both workflows use `id-token: write` OIDC federation only (CI-412, NFR-204).

---

## 18. Observability

- **Logs:** pino structured JSON → stdout → CloudWatch Logs. Two log groups (v1.2; naming derivation v1.5): the **application** group (`<LOG_GROUP_PREFIX>/app` — canonical prod `/ecs/asset-mgmt/app`), retention configurable per FR-182 #5 (default 90 days, applied by the application), and the **audit** group (`<LOG_GROUP_PREFIX>/audit`), fixed 1-year retention (NFR-206). The prefix is injected into the task definition by Terraform (`log_prefix`, dev `/ecs/asset-mgmt-dev`) so application provisioning/export and infrastructure address one group family; local dev falls back to `/asset-mgr/<env>`. Every request logged with `traceId`, user ID, route template, status, latency; levels, redaction, and exception capture per §4.2 (NFR-225); secrets and attachment content never logged.
- **App-level metrics (NFR-226):** EMF-emitted per-route-group latency (p50/p95/p99) and request counts; metric filter on `error`+`fatal` rate with an alarm (NFR-225 #7).
- **Metrics/alarms (SNS → admin email):** ALB 5xx rate > 5% over 5 min; target unhealthy; ECS running count < desired; RDS CPU > 80% (15 min), free storage < 4 GB; app error-rate alarm; metric filters on `notification_job_failed`, `workspace_sync_failed` (3 consecutive), and `log_export_failed` (3 consecutive — NFR-227 #4); Lambda scan errors.
- **Dashboards:** one CloudWatch dashboard: ALB requests/latency/5xx, app-level p95 latency per route group and error rate, ECS CPU/mem, RDS connections/CPU/storage.

**Log export job (FR-182 / NFR-227) *(new in v1.2; layout amended v1.5 per the 2026-07-23 CR)*.** When an external destination is configured, a daily job (00:30 UTC, advisory-locked) rotates the previous UTC day into the administrator-defined log path (required S3 key prefix / SMB base directory), **one folder per log type**: `FilterLogEvents` over the day's window → audit-group events to `audit/<YYYY>/<MM>/audit-YYYY-MM-DD.ndjson.gz`, application-group events split by pino level (`trace`→`debug`, `fatal`→`error`, unparseable→`info`) to `debug|info|warn|error/<YYYY>/<MM>/<type>-YYYY-MM-DD.ndjson.gz` — compressed NDJSON via the S3 SDK (SSE requested) or the SMB client. Idempotence is name-based: a day whose full type-file set exists at the destination is skipped (every type file is written every day, empty when the day had no events of that type — the walk-back terminator); each run walks back from yesterday to the last exported day (bounded by local retention) for catch-up. Failures log at `error`, surface in the Logging settings section with the last successful export time, and feed the `log_export_failed` metric.

---

## 19. Testing Strategy

| Layer | Tooling | Scope |
|---|---|---|
| Unit | Jest (backend), Vitest (frontend) | Depreciation math (boundary months 0, L−1, L, L+1 for default and changed `lifecycle_months`/`residual_value` **and for each schedule parameter source — asset, category, global — including percentage residuals; AC-02, AC-12, AC-13**), notification interval logic (AC-03), warranty-`NONE` schema rules (AC-11), zod schemas, RBAC guard decisions, badge severity, log-redaction rules on secret/PII-bearing payloads (NFR-225 #6), error-type catalog mapping (NFR-215), IAM policy generator output vs. template (FR-183 #8) |
| Integration | Jest + Postgres container | Repository queries, report aggregations vs. seeded fixtures, notification dedupe under repeated job runs (AC-03), warranty-`NONE` and decommissioned-asset notification exclusions (AC-11), session timeout enforcement (AC-05), conditional decommission validation incl. write-off branch (FR-156), book-value freeze vs. settings changes (AC-12), **schedule precedence matrix and bulk-apply with skip reporting (AC-13), schedule archive/delete guards, horizon projections vs. hand-computed fixtures incl. residual-floor and subtotal consistency (AC-14), lifecycle/notification invariance under schedule changes (DEC-07)**, View Only PII redaction on the decommission report (NFR-207), forced-exception log/trace correlation (NFR-225 #2), log-export idempotence and missed-day catch-up against a storage fixture (NFR-227), setup provisioner idempotence (empty vs. pre-provisioned environments — FR-183) |
| Contract | OpenAPI spec assertions | Response shapes, error format, pagination envelope, secret-masking on settings reads |
| E2E / regression | Playwright | Acceptance criteria AC-01…AC-07 from Requirements §14 (AC-08…AC-10 are pipeline/infra evidence; AC-11/AC-12 are integration-level), both themes, all three roles (including negative authz cases at the API level via `request` context), setup wizard in guided and automatic modes (token gate, pause-at-SSO/resume, completion page contents — FR-183), route error boundaries on injected failures (NFR-215) |
| Security | Semgrep, Trivy, gitleaks, ZAP | Every pipeline run (Section 17) |
| Infra | Checkov + Terratest plan assertions + preflight checks | Every infra pipeline run |

Test data: deterministic seed script producing assets across all categories with purchase dates engineered to hit every notification interval and depreciation boundary.

---

## 20. Risks and Tradeoffs

| Item | Tradeoff | Mitigation / revisit trigger |
|---|---|---|
| Single NAT GW, single-AZ RDS | Availability gap acceptable at this scale | Documented upgrade path: second NAT + Multi-AZ toggle in tfvars |
| In-process cron (no worker) | Job pauses briefly during deploys | Catch-up logic (`<= today`) makes missed runs harmless |
| Migrations at container start | Startup coupling | Prisma migration lock; move to a pipeline step if service scales past 1 task |
| Specs in JSONB | No DB-level constraints on spec fields | zod validation at the boundary; fields never aggregated in SQL |
| ClamAV Lambda polling via S3 tags | Up to 5-min scan-status latency in UI | Acceptable; switch to EventBridge → app webhook if latency matters later |
| Interface VPC endpoints ~$22/mo | Cost vs. keeping AWS API traffic private | Resolved 2026-07-17: omitted in dev (NAT-only egress); prod decided at P10-02 review |
| Self-managed NAT instance in dev (INF-301 as amended) | ~$3/mo vs. ~$33/mo managed NAT GW; trade: self-patched AMI, instance can fail without auto-replacement | Dev-only; prod uses managed NAT GW; tfvars toggle makes swapping trivial |
| Temporary elevated credentials in automatic setup (§13a) | High-privilege surface exists during setup | Session-memory only, STS session capped at token lifetime, every action audited, revocation instructions + least-privilege policy on the completion page; explicit P10-01 security-review item |
| SMB log destination from private subnets | Requires VPN/DX/peering reachability outside app control | "Test connection" is the validation gate; documented as an FR-182 #6 prerequisite; S3/CloudWatch paths unaffected |
| Wizard provisioning overlaps IaC-created resources | Drift/conflict risk between §13a provisioners and Terraform | All provisioners are verify-or-create idempotent; bucket creation only under automatic-mode credentials; policy template shared between §16 and the generator |

---

## 21. Open Items for Review

1. ~~Confirm the Microsoft Entra tenant ID~~ *(v1.2: the tenant ID is now runtime input via the setup wizard / Identity Providers settings — FR-183/FR-180 #6)* — confirm whether guest accounts in the tenant should be permitted.
2. ~~Confirm the application domain name for ACM/Route 53 and the SES sending identity.~~ **Resolved (stakeholder, 2026-07-17): domain is `avroassets.com` (Route 53 hosted zone `Z0694811WPAM4YV8TQ17`); SES sending identity is `no-reply@avroassets.com`.** Usage plan: apex `avroassets.com` = static marketing/sign-up page hosted in S3 — **a separate project, out of scope for this repo (stakeholder, 2026-07-17)**; `app.avroassets.com` = prod app (login at `/login`); `test.app.avroassets.com` = test env; `dev.app.avroassets.com` = dev AWS deployment. SES identity/DKIM provisioning lands with the notifications work (Phase 6).
3. ~~Decision needed: keep interface VPC endpoints or route AWS API calls through NAT (Section 15.3).~~ **Resolved for dev (stakeholder, 2026-07-17): NAT-only egress, no interface endpoints; dev also uses a self-managed NAT instance per amended INF-301.** The prod endpoint/NAT posture is decided at the P10-02 stand-up review.
4. ~~Confirm finance sign-off on straight-line/36-month/$0-residual depreciation.~~ **Closed by DEC-02:** residual value is a configurable App Admin setting defaulting to $0.00; a future finance-mandated change is configuration, not code.
5. Confirm whether the weekly ZAP active scan targets a persistent dev environment or an ephemeral one spun up for the scan.

---

## 22. Changelog — v1.0 → v1.1

Alignment with Requirements v1.1 (see its §16 for the requirement-side rationale):

1. **Header/§1/§2** — rebased on Requirements v1.1; stack table noted as normative per TEC-002/DEC-05.
2. **§5.1 `warranties`** — `start_date`/`end_date` nullable with a CHECK enforcing the FR-110 rule: dates required unless `warranty_type = 'NONE'`, forbidden when it is (AC-11).
3. **§5.1 `decommissions`** — added `WRITTEN_OFF` type and fields (`writeoff_date`, `writeoff_circumstances`, `incident_report_ref`, `remote_wipe_performed`) per FR-156; `sale_price`/`disposal_cost` non-negativity CHECKs; `book_value_at_decommission` comment corrected from "frozen at time of action" to the FR-155 semantics (computed as of the sale/disposal/write-off date, frozen at decommission, re-frozen on audited date corrections).
4. **§5.1 `app_settings`** — added `residual_value` key (DEC-02).
5. **§5.3** — depreciation SQL parameterized on `lifecycle_months` and `residual_value` (previously hard-coded 36/0 despite the surrounding text); added the book-value freeze procedure.
6. **§5.4 (new)** — FR-105 status/assignment invariants with a DB-level backstop CHECK.
7. **§6.2** — decommission endpoint covers the write-off branch; corrections endpoint re-freezes book value; decommission report redacts buyer contact for View Only (NFR-207).
8. **§10** — warranty events skipped for type `NONE`; interval offsets read from settings rather than hard-coded; AC-03 semantics called out.
9. **§12** — noncurrent-version lifecycle rule so deleted attachments purge from the versioned bucket within NFR-207's window.
10. **§13** — explicit no-application-data guarantee for AI provider probes (NFR-207).
11. **§14a (new)** — privacy and retention design table (NFR-207).
12. **§17.1** — labeled CI-405 (ID assigned in Requirements v1.1).
13. **§19** — test scope updated to AC-01…AC-12 with per-layer mapping; boundary cases generalized from fixed month 36 to configurable `L`.
14. **§21** — item 4 closed by DEC-02; item 2 narrowed by DEC-03.

---

## 23. Changelog — v1.1 → v1.2

Rebase on Requirements v1.5 (see its §17–§20 for requirement-side rationale). The v1.3 requirements storage change and its v1.4 reversal (DEC-06) net to **no schema change** — §5 stands as designed, now explicitly confirmed by FR-184.

1. **Header/§1** — rebased on Requirements v1.5.
2. **§2** — added the SMB client (`@marsaud/smb2`, pure-JS for the distroless runtime) and EMF app-level metrics rows.
3. **§3** — process model lists the log-export job among in-process cron jobs.
4. **§4.1** — new `setup/` and `logging/` modules.
5. **§4.2** — error format extended with the stable business-error `type` catalog and field-level validation errors (NFR-215); new logging bullet (levels, logger-enforced redaction, request latency + EMF metrics, slow-request/slow-query warns, exception/trace correlation — NFR-225/226); client-error intake endpoint (NFR-215 #4).
6. **§5.1 `app_settings`** — new keys: `log_destination`, `app_log_retention_days`, `idp_config`, `setup_state`.
7. **§6.2** — new endpoints: logging settings, identity-provider settings + validate, client errors, token-gated `setup/*`.
8. **§7.1** — FR-183 #2 first-App-Admin exception; runtime-configurable OIDC with cache invalidation (no restart), boot behavior with no IdP configured, and the "Validate sign-in" flow.
9. **§11.6 (new)** — frontend error boundaries, input preservation, error-message catalog, client-error reporting.
10. **§13** — configuration tiers extended (log-destination fields/credentials, IdP config, setup token).
11. **§13a (new)** — full setup-workflow design: setup mode + token gate, step state machine and action log, Let's Get Started with guided/automatic modes, temporary-credential handling (session memory, STS, capped lifetime), idempotent provisioners (schema, bucket, log groups/destination), automatic-mode orchestrator with pause-at-SSO/resume, SSO provider pages, self-verification, completion page with report/output log/generated least-privilege IAM policy, System Settings re-runs.
12. **§18** — split app/audit log groups with configurable app retention (FR-182 #5); EMF latency metrics and error-rate alarm; `log_export_failed` alarm; log-export job design (NDJSON.gz, name-based idempotence, catch-up).
13. **§16** — task-role additions (scoped log-group provisioning, log-destination/setup-token secret access, conditional `sts:AssumeRole`); setup-token secret in the `secrets` module; shared policy template feeding both IaC and the completion-page policy generator.
14. **§19** — test scope additions: redaction and error-catalog units, policy-generator unit, export idempotence/catch-up and provisioner-idempotence integration, wizard-mode and error-boundary E2E.
15. **§20** — new risk rows: temporary setup credentials, SMB reachability, wizard/IaC provisioning overlap.
16. **§21** — item 1 narrowed (tenant ID is now runtime input; guest policy remains open).

---

## 24. Changelog — v1.2 → v1.3

Rebase on Requirements v1.6 (FinOps — see its §21 for requirement-side rationale).

1. **Header/§1** — rebased on Requirements v1.6.
2. **§5.1** — new `depreciation_schedules` table (unique name, method CHECK-limited to `STRAIGHT_LINE` but extensible, useful life 1–120 months, residual as `FIXED_USD` or `PERCENT` with a type-conditional value CHECK, archived flag) and `category_schedule_assignments` (category PK enforces FR-112's one-per-category rule); nullable `depreciation_schedule_id` FK + index added to `assets` for asset-level overrides.
3. **§5.3** — the depreciation expression's `L`/`R` now come from the §5.5 effective-schedule resolution instead of raw settings parameters; `compute_date` gains the horizon-date use; freeze semantics extended to schedule changes (never re-price frozen values, AC-13); explicit DEC-07 note that lifecycle end date remains schedule-independent.
4. **§5.5 (new)** — effective-schedule resolution join (asset → category → global via COALESCE, per-asset percentage-to-USD residual conversion, `schedule_name`/`schedule_source` exposure), bulk-apply transaction design with skip counting and single audit row, category-assignment upsert semantics, archive-guard rules.
5. **§6.2** — asset `PATCH` accepts `depreciationScheduleId`; new endpoints: `POST /assets/bulk/schedule`, schedule CRUD + archive (with usage in responses), `settings/category-schedules/{category}`; depreciation report gains effective schedule name/source per row and fixed-horizon projections (+3/6/12/18/24/36 months) with per-category subtotals and grand totals.
6. **§11.4** — asset-list `DataTable` gains row multi-select and a bulk-actions bar for schedule apply/clear.
7. **§13** — Depreciation Schedules settings section (management UI over the relational tables, usage visibility, one-per-category control, FR-180 #5 fallback cross-reference).
8. **§19** — unit scope: boundary tests per parameter source incl. percentage residuals (AC-13); integration scope: precedence matrix, bulk-apply skip reporting, archive guards, horizon-projection fixtures with residual floor and subtotal consistency (AC-14), lifecycle/notification invariance (DEC-07).

---

## 25. Changelog — v1.3 → v1.4

Rebase on Requirements v1.7 (stack modernization — see its §22). Version updates only; no architectural, schema-shape, or API changes.

1. **Header/§1** — rebased on Requirements v1.7.
2. **§2** — backend framework **NestJS 11 on Node.js 24 LTS**; ORM **Prisma 7** (pure-TypeScript engine, `@prisma/adapter-pg` driver adapter, `moduleFormat` pinned to the NestJS build format); frontend **React 19**; UI **Tailwind CSS 4**; validation **zod 4**. Rationale columns note TEC-003.
3. **§3 diagram** — Postgres 16 → 18.
4. **§5.1** — schema targets **PostgreSQL 18**; UUID PK default changes from `gen_random_uuid()` to native **`uuidv7()`** (time-ordered UUIDs → sequential index locality; PostgreSQL 18 feature). No column, constraint, or table changes.
5. **§11.1** — router is **React Router** in library mode, latest stable per TEC-003 (v8 at scaffold; route table unchanged).
6. **§14** — container images: `node:24-alpine` build stage → `gcr.io/distroless/nodejs24-debian13` runtime. *(Originally specified as debian12; changed to debian13 by stakeholder-approved change request, 2026-07-17: at P0-06 scaffold time the debian12 base shipped `libssl3` 3.0.18 with 6 unpatched HIGH/CRITICAL OpenSSL CVEs — incl. CVE-2026-31789, CRITICAL — failing the CI image-scan gate, while the debian13 base scanned clean. debian13 is current Debian stable, consistent with TEC-003.)*
7. **§15.3** — RDS engine version PostgreSQL 18 (`db.t4g.micro` and all other parameters unchanged).
8. **§19** — integration suite runs against a **Postgres 18** service container.
9. All PostgreSQL-specific mechanisms the design depends on (CITEXT, partial/expression indexes, advisory locks, `ON CONFLICT` dedupe, `connect-pg-simple` sessions) are unchanged in PostgreSQL 18.

---

## 26. Changelog — v1.4 → v1.5

Rebase on Requirements v1.8 (stakeholder CR 2026-07-23 — unified log directory; see its §23). §18 amendments only; no schema or API-shape changes beyond the required log-path fields already carried by FR-182 #2.

1. **Header/§1** — rebased on Requirements v1.8.
2. **§18 Logs** — group names are derived from the deployment-injected `LOG_GROUP_PREFIX` (Terraform `log_prefix`) as `<prefix>/app` and `<prefix>/audit`; canonical prod values unchanged (`/ecs/asset-mgmt/*`), dev `/ecs/asset-mgmt-dev/*`, local fallback `/asset-mgr/<env>/*`. This closes the previously flagged mismatch where the application provisioned/exported `/asset-mgr/<env>/application|audit` while the awslogs driver and task-role policy used `/ecs/asset-mgmt*`.
3. **§18 Log export job** — per-type destination layout under the required administrator-defined log path: `audit/`, plus application events split by pino level into `debug/`, `info/`, `warn/`, `error/`; file names `<type>-YYYY-MM-DD.ndjson.gz`; every type file written every day (empty files are the walk-back terminator). Catch-up, SSE, failure alarming unchanged.
4. **§16 (informative)** — the ECS task definition passes `LOG_GROUP_PREFIX = var.log_prefix` to the container; the shared runtime-policy template's log statements were already scoped to `log_prefix` and are unchanged.