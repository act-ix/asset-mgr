# Asset Management Application — Requirements Document

**Document version:** 1.8
**Status:** Baseline for implementation
**Date:** 2026-07-23
**Supersedes:** v1.7
**Audience:** Development team, DevOps, security reviewer, business stakeholders

**Revision summary (v1.7 → v1.8):** amends the external-logging layout per stakeholder change request (2026-07-23): all exported logs land in **one administrator-defined directory** ("log path" — now a **required** input for S3/SMB destinations, captured in the setup wizard's Logging step and editable in System Settings), with **each log type in its own folder** — `audit/` plus application events split by pino level into `debug/`, `info/`, `warn/`, `error/` — and the daily rotation job (NFR-227) depositing each day's files into that structure. FR-182 #2/#4, NFR-227 #2, and the FR-183 Logging step are amended; the FR-182 #4 `asset-mgr/<environment>/application|audit` structure is superseded. Additionally resolves the log-group naming mismatch: the application derives its CloudWatch group names (`<prefix>/app`, `<prefix>/audit`) from the deployment-injected `LOG_GROUP_PREFIX` (Terraform's `log_prefix`), so app and infrastructure address a single group family. Full changelog in §23.

**Revision summary (v1.6 → v1.7):** modernizes the committed stack to the most recent stable releases per stakeholder change request, and records the policy as **TEC-003 (new)**: pin to the latest stable release of each component at development start (Node.js on the latest **LTS** line; PostgreSQL on the latest major supported by Amazon RDS). Concrete changes in TEC-002: **Node.js 20 LTS → 24 LTS**, **NestJS 10 → 11**, **Prisma 5 → 7** (pure-TypeScript engine with the `@prisma/adapter-pg` driver adapter), **PostgreSQL 16 → 18** on RDS, **React 18 → 19**, **Tailwind CSS → 4**, **zod → 4**, Terraform floor raised from ≥ 1.7 to ≥ 1.12. DEC-05 and DEC-06 amended to reference TEC-003 rather than hard-coding versions. No functional requirements change. Full changelog in §22.

**Revision summary (v1.5 → v1.6):** adds FinOps fundamentals per stakeholder change request. **FR-112 (new)** introduces **depreciation schedules as first-class objects** (name, method, useful life, residual value) that App Admins manage in System Settings and that can be applied to a **single asset**, to **multiple assets via bulk update**, or to an **entire asset category** (at most one schedule per category — e.g., "company-wide, all laptops follow the industry-standard laptop schedule"), with a defined precedence: asset-level assignment → category schedule → the FR-180 #5 global defaults. FR-111's valuation formula now reads its parameters from the **effective schedule**; lifecycle completion (FR-140) remains governed by the global lifecycle duration (DEC-01 intact — schedules govern valuation only). **FR-135 #4** gains **projected asset values at fixed horizons — 3, 6, 12, 18, 24, and 36 months** — computed per asset with its effective schedule's math, with per-category subtotals and grand totals. New decision DEC-07; new acceptance criteria AC-13/AC-14. Full changelog in §21.

**Revision summary (v1.4 → v1.5):** extends the first-run setup workflow (FR-183): a **"Let's Get Started"** entry page lists the prerequisites the administrator must have ready and offers two modes — **Guided setup** (administrator performs/verifies prerequisites, wizard validates each step) or **Automatic setup** (administrator grants the installer temporary elevated AWS privileges and it performs every automatable action itself, pausing exactly once at the SSO step — which requires provider-console actions only a human can perform — then resuming to completion once at least one of Google/Microsoft is validated). A closing **"Congratulations — Setup is Complete!"** page, shown after the application verifies its own configuration end-to-end, presents a per-step report of what was done, a downloadable output log, and a generated least-privilege IAM role policy JSON containing only the permissions required to run the app post-installation, with instructions to revoke the temporary setup privileges. Full changelog in §20.

**Revision summary (v1.3 → v1.4):** reverses the v1.3 storage change after cost review (DEC-06): the data model returns to **normalized relational storage on a single engine — PostgreSQL 16 on RDS** (TEC-002 Database row reinstated as a Constraint; Prisma 5 reinstated; DynamoDB and MySQL out of scope), with JSONB retained only for category-specific asset specs. Retained from v1.3: the files-exclusively-in-S3 rule, the setup wizard's Object-storage step (identify or auto-create the bucket), and the Database setup step — now PostgreSQL configuration with consent-based schema initialization. Full changelog in §19.

**Revision summary (v1.2 → v1.3):** changes the data-storage architecture per stakeholder change request: FR-184 mandates that all data, metadata, and tags are stored as JSON documents in separate per-entity tables, with the database engine selected at installation — **AWS DynamoDB (default)** or **RDS PostgreSQL** — including automatic deployment/configuration by the app (with administrator consent and sufficient credentials); all files (images, PDFs, documents) remain exclusively in S3, with the administrator either identifying an existing bucket at setup or authorizing the app to create one automatically. TEC-002's database and ORM rows are superseded accordingly; FR-183 gains required Database and Object-storage steps; INF-304 and FR-180 #2 become engine-conditional. Full changelog in §18.

**Revision summary (v1.1 → v1.2):** adds application error-handling and logging requirements per stakeholder request: NFR-215 (graceful application error handling and user-facing error states), NFR-225 (application event, warning, and exception logging with levels and an error-rate alarm), NFR-226 (performance logging and latency metrics), FR-182 (System Settings — external logging destination: CloudWatch default, SMB, or S3 with write-only credentials, folder provisioning, and a 90-day-default local retention setting when no destination is configured), NFR-227 (daily log rotation/export to the configured destination with catch-up, idempotence, and failure alarming), and FR-183 (first-run setup workflow: pre-authentication setup mode gated by a one-time token, required logging-destination step, mandatory SSO establishment via provider-specific setup pages with console instructions and live sign-in validation, first App Admin bootstrap, deferrable Workspace/SES/AI steps). FR-161 gains the FR-183 bootstrap exception; FR-180 gains #6 (Identity Providers settings section). Audit logging was already covered by NFR-206 and is unchanged. Full changelog in §17.

**Revision summary (v1.0 → v1.1):** resolves all P0 conflicts identified in review (notification-action roles, fixed vs. configurable lifecycle duration, warranty type `None` vs. required warranty dates, decommission book-value math), converts §2 from a recommendation into decided technology constraints, adds per-requirement priority and verification metadata, assigns IDs to the previously unnumbered §12.1 pipeline stages, maps every §14 acceptance criterion to requirement IDs, converts §15 open questions into normative decisions (DEC-01…DEC-05), and adds privacy/retention/operability requirements (NFR-207, NFR-223, NFR-224). Full changelog in §16.

**Metadata conventions used throughout:**

- **Priority:** `Must` (required for launch) or `Should` (required unless descoped by explicit stakeholder decision).
- **Verify:** the verification method — `Unit test`, `Integration test`, `API test`, `E2E test` (Playwright), `Inspection` (code/config/console review), `Demonstration`, `Analysis`, or `Pipeline evidence` (CI run history) — plus the acceptance criterion (`AC-xx`, §14) that provides the evidence where one exists.
- **Design:** the section of Design Document v1.4 (`D§n`) that implements the requirement, where a specific mapping exists.

---

## Table of Contents

- [1. Purpose and Scope](#1-purpose-and-scope)
- [2. Technology Constraints and Committed Stack](#2-technology-constraints-and-committed-stack)
- [3. Functional Requirements — Asset Management](#3-functional-requirements--asset-management)
  - [3.1 Asset Record](#31-asset-record)
  - [3.2 Purchase and Warranty Information](#32-purchase-and-warranty-information)
  - [3.2a Depreciation Schedules — FinOps](#32a-depreciation-schedules--finops-new-in-v16)
  - [3.3 Attachments](#33-attachments)
- [4. Dashboards and Landing Page](#4-dashboards-and-landing-page)
- [5. Reporting](#5-reporting)
- [6. Notifications and Alerting](#6-notifications-and-alerting)
- [7. Decommissioning](#7-decommissioning)
- [8. Identity, Access, and User Features](#8-identity-access-and-user-features)
  - [8.1 Authentication](#81-authentication)
  - [8.2 Role-Based Access Control](#82-role-based-access-control)
  - [8.3 Google Workspace User Import](#83-google-workspace-user-import)
  - [8.4 User Menu, Profile, and Preferences](#84-user-menu-profile-and-preferences)
  - [8.5 System Settings (App Admin only)](#85-system-settings-app-admin-only)
- [9. Non-Functional Requirements](#9-non-functional-requirements)
  - [9.1 Security](#91-security)
  - [9.2 User Experience](#92-user-experience)
  - [9.3 Reliability and Operations](#93-reliability-and-operations)
- [10. AWS Deployment Architecture](#10-aws-deployment-architecture)
- [11. Terraform Requirements](#11-terraform-requirements)
- [12. CI/CD Pipelines (GitHub Actions)](#12-cicd-pipelines-github-actions)
  - [12.1 Application Pipeline (`app-ci.yml`)](#121-application-pipeline-app-ciyml)
  - [12.2 Infrastructure Pipeline (`infra-cd.yml`)](#122-infrastructure-pipeline-infra-cdyml)
- [13. Data Model Summary (Entities) — Informative](#13-data-model-summary-entities--informative)
- [14. Acceptance Criteria](#14-acceptance-criteria)
- [15. Decisions (formerly Open Questions)](#15-decisions-formerly-open-questions)
- [16. Changelog — v1.0 → v1.1](#16-changelog--v10--v11)
- [17. Changelog — v1.1 → v1.2](#17-changelog--v11--v12)
- [18. Changelog — v1.2 → v1.3](#18-changelog--v12--v13)
- [19. Changelog — v1.3 → v1.4](#19-changelog--v13--v14)
- [20. Changelog — v1.4 → v1.5](#20-changelog--v14--v15)
- [21. Changelog — v1.5 → v1.6](#21-changelog--v15--v16)
- [22. Changelog — v1.6 → v1.7](#22-changelog--v16--v17)
- [23. Changelog — v1.7 → v1.8](#23-changelog--v17--v18)

---

## 1. Purpose and Scope

This document defines the functional, non-functional, security, infrastructure, and delivery requirements for an internal asset management application. The application tracks physical corporate devices (smartphones, tablets, laptops, desktops), their purchase and warranty details, assignment to employees, depreciation, lifecycle status, and decommissioning.

**In scope:** Asset CRUD, dashboards, reporting, notifications, decommissioning workflows, SSO, RBAC, Google Workspace user import, admin settings, AWS deployment, CI/CD.

**Out of scope (v1):** Software license tracking, barcode/RFID scanning, mobile native apps, multi-tenancy, procurement workflows, CSV bulk import of assets.

**Expected load:** 3–5 concurrent users. Infrastructure shall be sized accordingly (see Section 10).

---

## 2. Technology Constraints and Committed Stack

The v1.0 document listed the stack as "recommended" while using normative "shall" language, and left the backend open between Node.js and Python. Design Document v1.0 §2 committed the stack; v1.1 promotes those choices to requirements (see DEC-05, §15). Rows marked **Constraint** are non-negotiable business/architecture constraints; rows marked **Decided** are committed implementation choices that require a change request to alter.

**TEC-001** All components shall be open source unless otherwise noted (AWS managed services excepted).
> *Priority: Must · Verify: Inspection — dependency license review.*

**TEC-002** The stack shall be:

| Layer | Technology | Kind |
|---|---|---|
| Frontend | React 19+ with TypeScript, Vite | Decided (v1.7 tracks latest stable) |
| UI framework | Tailwind CSS 4 + shadcn/ui | Decided |
| Charts | Recharts (latest stable) | Decided |
| Backend | Node.js 24 LTS (active LTS) with NestJS 11 (TypeScript) | Decided (DEC-05 as amended v1.7; supersedes the v1.0 Node-or-Python option) |
| ORM / migrations | Prisma 7 (pure-TypeScript engine, `@prisma/adapter-pg` driver adapter), versioned schema migrations | Decided (v1.7 supersedes Prisma 5) |
| Database | PostgreSQL 18 on AWS RDS, external to the container — single engine, normalized relational schema (FR-184, DEC-06) | Constraint (v1.7 tracks latest RDS-supported major; the v1.3 DynamoDB option remains withdrawn — see §19) |
| Auth | OpenID Connect via Google Identity and Microsoft Entra ID; `openid-client` | Constraint (protocol/IdPs) / Decided (library) |
| File storage | AWS S3 with SSE-KMS | Constraint |
| Container | Single Docker image, multi-stage build, non-root user, distroless runtime base; deployed on ECS Fargate | Constraint |
| IaC | Terraform ≥ 1.12 (developed on 1.15.x) | Constraint |
| CI/CD | GitHub Actions | Constraint |

> *Priority: Must · Verify: Inspection — repository and infrastructure review. · Design: D§2.*

**TEC-003** *(new in v1.7)* **Version-currency policy.** The project pins to the **most recent stable release** of each stack component at development start (Node.js: most recent **LTS** line; PostgreSQL: most recent major supported by Amazon RDS). Concrete baselines as of the v1.7 revision: Node.js 24 LTS, NestJS 11, Prisma 7, PostgreSQL 18 (RDS), React 19, Vite (latest stable), Tailwind CSS 4, TanStack Query v5, zod 4, TypeScript (latest stable, strict). Minor/patch updates are routine maintenance; a major-version change after the scaffold lands requires a change request.
> *Priority: Must · Verify: Inspection — `package.json`, Dockerfile base images, and Terraform provider constraints match the baseline.*

---

## 3. Functional Requirements — Asset Management

### 3.1 Asset Record

**FR-100** The system shall support the following asset categories: `Smartphone`, `Tablet`, `Laptop`, `Desktop`.
> *Priority: Must · Verify: API test — creation accepted for each of the four categories and rejected for any other value. · Design: D§5.1.*

**FR-101** Every asset record shall include the following common fields:

| Field | Type | Required | Notes |
|---|---|---|---|
| Asset ID | Auto-generated (UUID + human-readable tag, e.g., `AST-000123`) | Yes | Immutable |
| Category | Dropdown (4 categories above) | Yes | Drives conditional spec fields |
| Manufacturer | Dropdown (see FR-102) | Yes | Includes "Other" with free-text field |
| Model | Text | Yes | |
| Model number / SKU | Text | No | |
| Serial number | Text | Yes | Unique constraint |
| Asset tag | Text | No | Physical label if used |
| **Assigned to** | Dropdown, populated from Google Workspace user import (FR-170) | No | Nullable = unassigned; label must read "Assigned to" |
| Status | Enum: `In Stock`, `Assigned`, `In Repair`, `Lost/Stolen`, `Decommissioned` | Yes | Transitions governed by FR-105 |
| Notes | Long text | No | |
| Created / updated timestamps and user | Auto | Yes | Audit fields |

> *Priority: Must · Verify: API test — required-field validation and serial-number uniqueness (friendly 409 on duplicate). · Design: D§5.1.*

**FR-102** The Manufacturer field shall be a dropdown menu. The list shall be filterable by category and shall include at minimum:

- **Smartphones:** Apple, Samsung, Google, Motorola, OnePlus, Xiaomi, Sony, Nokia (HMD)
- **Tablets:** Apple, Samsung, Microsoft, Lenovo, Amazon, Google
- **Laptops:** Apple, Dell, HP, Lenovo, Microsoft, ASUS, Acer, MSI, Razer, Framework, Samsung
- **Desktops:** Dell, HP, Lenovo, Apple, ASUS, Acer, Intel (NUC), custom-built ("Other")

App Admins shall be able to add, edit, or deactivate manufacturer entries in System Settings. Deactivated manufacturers shall be hidden from new asset creation but retained on existing assets.
> *Priority: Must · Verify: Integration test — seed list present; deactivation hides from new-asset dropdown, retains on existing records. · Design: D§5.1 (`manufacturers`).*

**FR-103** Category-specific specification fields:

**Smartphones and Tablets:**
| Field | Type |
|---|---|
| Operating system | Dropdown: iOS, iPadOS, Android, Windows, Other |
| OS version | Text |
| Storage capacity (GB) | Number |
| RAM (GB) | Number |
| Screen size (inches) | Decimal |
| IMEI (phones; IMEI 2 optional for dual SIM) | Text |
| Cellular carrier | Text |
| Phone number (if applicable) | Text |
| Cellular capability (tablets) | Boolean |
| MAC address (Wi-Fi) | Text |
| Color | Text |
| Battery health % (optional) | Number |

**Laptops and Desktops:**
| Field | Type |
|---|---|
| Operating system | Dropdown: Windows, macOS, Linux, ChromeOS, Other |
| OS version | Text |
| CPU (make/model) | Text |
| CPU cores | Number |
| RAM (GB) | Number |
| Storage type | Dropdown: SSD, NVMe, HDD, Hybrid |
| Storage capacity (GB) | Number |
| GPU (dedicated, if any) | Text |
| Screen size (laptops, inches) | Decimal |
| Display resolution | Text |
| MAC address (Wi-Fi / Ethernet) | Text |
| Hostname | Text |
| TPM present | Boolean |
| Disk encryption enabled | Boolean |

> *Priority: Must · Verify: Unit test — category-keyed schema validation accepts valid and rejects invalid payloads per category, including unknown fields. · Design: D§5.2.*

**FR-104** The asset form shall show/hide spec fields dynamically based on selected category, without losing already-entered common-field input when the category changes.
> *Priority: Must · Verify: E2E test — category switch swaps spec fields and preserves common fields. · Design: D§11.2.*

**FR-105** *(new in v1.1)* Status and assignment shall be kept consistent: setting "Assigned to" on an `In Stock` asset shall transition status to `Assigned`; clearing the assignee of an `Assigned` asset shall transition it to `In Stock`; `In Repair` and `Lost/Stolen` assets may be assigned or unassigned; a `Decommissioned` asset shall have no assignee (FR-150 clears it).
> *Priority: Must · Verify: Integration test — each transition rule, including rejection of assignment on decommissioned assets.*

### 3.2 Purchase and Warranty Information

**FR-110** Every asset shall capture:

| Field | Type | Required |
|---|---|---|
| Purchase price (USD) | Currency (≥ 0) | Yes |
| Purchase date | Date (not in the future) | Yes |
| Purchase location / vendor | Text | Yes |
| Purchase order / invoice number | Text | No |
| Payment method | Dropdown: Corporate card, PO, Reimbursement, Other | No |
| Condition at purchase | Dropdown: New, Refurbished, Open Box, Used | Yes |
| Current condition | Dropdown: Excellent, Good, Fair, Poor, Non-functional | Yes |
| Warranty type | Dropdown: Manufacturer, Extended, AppleCare, Dell ProSupport, None, Other | Yes |
| Warranty start date | Date | Yes, **unless** warranty type is `None` (then omitted) — defaults to purchase date |
| Warranty end date | Date (≥ start date) | Yes, **unless** warranty type is `None` (then omitted) |
| Warranty provider contact | Text | No |
| Warranty terms notes | Long text | No |

*(v1.1 resolution: v1.0 required warranty start/end dates unconditionally while offering warranty type `None`. When warranty type is `None`, start and end dates shall be absent, and no warranty-expiration notifications shall be generated for the asset — see FR-141.)*
> *Priority: Must · Verify: API test — `None` accepted without dates and rejected with dates; other types rejected without dates; end ≥ start enforced (AC-11). · Design: D§5.1 (`purchases`, `warranties`).*

**FR-111** The system shall compute and display per asset:

- **Age** (purchase date to today)
- **Lifecycle end date** = purchase date + global lifecycle duration months (see FR-140; always the FR-180 #5 global setting — depreciation schedules do not alter lifecycle completion, DEC-01/DEC-07)
- **Depreciated value** (straight-line, computed monthly), parameterized by the asset's **effective depreciation schedule** (FR-112): useful life `L` in months and residual value `R`:
  `current_value = purchase_price − (purchase_price − R) × min(months_elapsed, L) / L`
  which equals `R` once `months_elapsed ≥ L`. When no schedule applies, `L` and `R` are the FR-180 #5 global settings (defaults 36 months / $0.00), under which this reduces to the v1.0 formula `max(0, purchase_price × (36 − months_elapsed) / 36)`.

*(v1.1 resolution: v1.0 hard-coded 36 months and $0 here while FR-180 #5 made the duration editable. v1.6: the parameters now resolve through the FR-112 schedule precedence; the global settings remain the fallback and the defaults are the confirmed accounting treatment per DEC-02.)*
> *Priority: Must · Verify: Unit test — boundary months 0/L−1/L/L+1 for global-default, category-schedule, and asset-schedule parameter sources; SQL and application implementations agree on a property table (AC-02, AC-12, AC-13). · Design: D§5.3, D§5.5.*

### 3.2a Depreciation Schedules — FinOps *(new in v1.6)*

**FR-112 — Depreciation schedules as assignable objects.**

1. **Schedule object.** App Admins shall be able to create, edit, and archive **depreciation schedules** in System Settings (FR-180 #7). Each schedule has: a unique name (e.g., "Industry Standard — Laptops"), an optional description, a depreciation method (**straight-line** is the only method in v1; the object carries the method field so additional methods are additive), a **useful life** in months (1–120), and a **residual value** expressed either as a fixed USD amount (≥ 0) or as a percentage of purchase price (0–100%).
2. **Assignment targets.** A schedule may be applied to:
   - a **single asset** (from the asset detail/edit view — HR Admin or App Admin);
   - **multiple assets via bulk update** — the asset list shall support selecting multiple assets and applying (or clearing) a schedule in one action (HR Admin or App Admin), reported per asset (applied / skipped-decommissioned);
   - an **entire asset category** — at most **one schedule per category** (Smartphone, Tablet, Laptop, Desktop), managed in System Settings (App Admin only). Assigning a schedule to a category replaces that category's previous schedule assignment.
3. **Precedence (effective schedule).** For each asset, the effective valuation parameters resolve in order: **asset-level schedule** (if assigned) → **category schedule** (if assigned) → **global defaults** (FR-180 #5). The asset detail view shall display which schedule (or fallback) is in effect and its source.
4. **Valuation only.** Schedules parameterize the FR-111 depreciated-value formula everywhere it is used (dashboards, reports, projections). They do **not** change lifecycle completion (FR-140), notification timing (FR-141/142), or the meaning of frozen book values.
5. **Recompute and freeze semantics.** Assigning, changing, or removing a schedule (at any level) immediately changes computed current values for affected **non-decommissioned** assets; frozen book values on existing decommission records are never altered (FR-155). Decommission freezes performed after a schedule is in effect use the effective schedule's parameters as of the event date.
6. **Lifecycle and integrity rules.** A schedule that is assigned (to any asset or category) cannot be deleted — only archived after its assignments are removed or migrated; archiving is blocked while assignments exist. All schedule CRUD and assignment changes (including bulk operations, with asset counts) are audited per FR-181.

> *Priority: Must · Verify: API/integration test — schedule CRUD with validation bounds; single, bulk, and category assignment paths; precedence resolution matrix (asset > category > global); bulk apply skips decommissioned assets; archive blocked while assigned; frozen book values unchanged after schedule changes (AC-13). · Design: D§5.5, D§6.2, D§13.*

### 3.3 Attachments

**FR-120** HR Admins and App Admins shall be able to upload attachments to any asset: warranty documents, receipts, photos of item condition, and other files.
> *Priority: Must · Verify: API test — upload permitted for HR/App Admin, rejected for View Only. · Design: D§12.*

**FR-121** Allowed types: PDF, PNG, JPG/JPEG, HEIC, DOCX, XLSX, TXT, CSV. Maximum file size: 25 MB. Maximum 20 attachments per asset.
> *Priority: Must · Verify: API test — 26 MB request and 21st attachment rejected before presigning; disallowed type rejected.*

**FR-122** Attachments shall be stored in S3 with server-side encryption. Downloads shall use short-lived (≤ 5 minutes) pre-signed URLs generated server-side after authorization checks. Object keys shall be non-guessable (UUID-based) and never derived from user input.
> *Priority: Must · Verify: Integration test — presigned URL expires (rejected after 6 minutes); key format inspected. · Design: D§12.*

**FR-123** Uploaded files shall be validated by content type (magic bytes, not extension alone) and scanned with ClamAV before being marked available. Files that are infected or fail validation shall be quarantined and never downloadable.
> *Priority: Must · Verify: Integration test — EICAR file quarantined and blocked; magic-byte mismatch marked failed. · Design: D§12.*

---

## 4. Dashboards and Landing Page

**FR-130** After authentication, users shall land on a dashboard page showing:
- Total asset count and total current (depreciated) value, plus total original purchase value
- Asset counts and values **by category** (cards or donut chart)
- Status breakdown (In Stock / Assigned / In Repair / etc.)
- A notifications panel (see Section 6) showing warranty expirations and lifecycle completions; acknowledge/clear controls appear only for roles permitted to use them (FR-144/FR-165 — the panel is read-only for View Only users)
- Visual indicators: color-coded badges (red for expired warranty or completed lifecycle, amber for expiring within 90 days, green otherwise)

> *Priority: Must · Verify: E2E test — dashboard renders all elements from the seed fixture; View Only sees no acknowledge/clear controls. · Design: D§11.2, D§11.5.*

**FR-131** Dashboard charts shall include at minimum:
- Asset value over time (line chart, original vs. depreciated)
- Assets by category (donut/bar)
- Age distribution histogram
- Upcoming expirations timeline (next 6 months)

> *Priority: Must · Verify: Integration test — chart series match hand-computed values on the seed fixture. · Design: D§6.2 (`/dashboard/charts`).*

**FR-132** Dashboard tiles shall be clickable, navigating to a pre-filtered asset list.
> *Priority: Should · Verify: E2E test — category card opens `/assets` with the filter applied.*

---

## 5. Reporting

**FR-135** The system shall provide standard reports, each with sortable columns, multi-criteria filters (category, manufacturer, status, assigned user, date ranges, value ranges), and CSV export:

1. **Asset inventory report** — all fields, current status
2. **Asset value report** — purchase value, current depreciated value, totals per category and grand total
3. **Average device age report** — average age per category and overall
4. **Depreciation schedule report** — per-asset monthly depreciation table and projected value at future dates, computed with each asset's **effective depreciation schedule** (FR-112); includes **projected asset values at fixed horizons of 3, 6, 12, 18, 24, and 36 months from the report run date** *(v1.6)* — per asset, with per-category subtotals and a portfolio grand total per horizon, each horizon evaluated with the FR-111 formula using the asset's effective schedule parameters (values floor at the schedule's residual value; decommissioned assets excluded); chart of portfolio value over time, and the effective schedule name shown per asset row
5. **Warranty status report** — expired, expiring within 30/60/90/180 days (assets with warranty type `None` listed separately as "no warranty")
6. **Lifecycle report** — devices past or approaching the configured lifecycle duration (FR-140)
7. **Assignment report** — assets by assigned employee
8. **Decommission report** — sold/disposed/written-off assets with sale price, disposal cost, or write-off loss; realized gain/loss vs. frozen book value (FR-155/FR-156)

*(v1.1: #4 and #6 no longer hard-code "36 months"/"3-year"; they follow the configured lifecycle duration. v1.6: #4 gains the fixed projection horizons and effective-schedule math per FR-112.)*
> *Priority: Must · Verify: Integration test — each report validated against seed fixtures, including projected horizon values hand-computed for assets on asset-level, category-level, and global-fallback schedules (AC-14); API test — filter parameters whitelisted. · Design: D§6.2.*

**FR-136** Each report shall include at least one relevant visualization (chart or graphic) alongside the tabular data.
> *Priority: Should · Verify: Demonstration — reviewer walkthrough of all eight reports.*

**FR-137** Report state (applied filters and sorts) shall be preserved when navigating away and back within a session.
> *Priority: Should · Verify: E2E test — filter/sort state survives navigate-away-and-back. · Design: D§11.4 (URL-serialized state).*

---

## 6. Notifications and Alerting

**FR-140** All devices reach **lifecycle completion at the configured lifecycle duration after purchase date** (global setting per FR-180 #5; default 36 months).

*(v1.1 resolution: v1.0 stated a fixed 36 months here while FR-180 #5 made the duration editable. The setting is authoritative; 36 months is the default. Per DEC-01, the duration is global — not per-category — in v1.)*
> *Priority: Must · Verify: Integration test — changing the setting shifts lifecycle end dates in reports and notifications (AC-12). · Design: D§10.*

**FR-141** The system shall generate notifications for two event types:
- **Warranty expiration** (based on warranty end date; **no warranty-expiration notifications are generated for assets with warranty type `None`** — FR-110)
- **Lifecycle completion** (based on purchase date + configured lifecycle duration)

Decommissioned assets shall not generate new notifications.
> *Priority: Must · Verify: Integration test — fixture with warranty `None` and a decommissioned asset produces no corresponding notifications (AC-11). · Design: D§10.*

**FR-142** Pre-emptive notifications shall be generated at the configured intervals before, and at the time of, the event (defaults: **6 months, 3 months, 2 months, 1 month, and at the event date**; editable per FR-180 #5). A scheduled job shall evaluate **daily**. Generation rule: a notification for interval `I` is created on the first evaluation on or after `event_date − I`; evaluations missed due to downtime or backdated data are caught up on the next run (an interval already in the past when an asset is entered still generates its notification once).
> *Priority: Must · Verify: Integration test — job run twice over a fixture engineered for every interval yields identical row counts; a "missed day" scenario still produces the notification (AC-03). · Design: D§10.*

**FR-143** Notifications shall be delivered:
- In-app: notification panel on the landing page and a bell icon with open-notification count in the header
- Email (via AWS SES, per DEC-03) to HR Admins and App Admins as a per-run digest; email notifications shall be toggleable per user in the profile page. Only HR Admin and App Admin roles receive notification email; the toggle has no effect for View Only users.

> *Priority: Must · Verify: Integration test — opted-out admin receives nothing; digest contains asset tag, event type, event date (AC-03 for in-app). · Design: D§10.*

**FR-144** HR Admins and App Admins shall be able to **acknowledge** individual notifications and **clear** them (individually or bulk "clear all acknowledged"). Acknowledgment records the acting user and timestamp. Cleared notifications remain queryable in an audit view for App Admins. View Only users can view notifications but cannot acknowledge or clear them.

*(v1.1 resolution: v1.0 said "Users shall be able to acknowledge…", conflicting with the FR-165 role matrix that denies these actions to View Only. The role matrix is authoritative.)*
> *Priority: Must · Verify: API test — acknowledge/clear rejected for View Only; actor and timestamp recorded; cleared rows queryable by App Admin (AC-03). · Design: D§10 (state machine).*

**FR-145** Duplicate suppression: each asset/event/interval combination generates at most one notification, enforced by a uniqueness constraint (not application logic alone).
> *Priority: Must · Verify: Integration test — repeated job runs produce no duplicates (AC-03). · Design: D§5.1 (unique constraint), D§10.*

---

## 7. Decommissioning

**FR-150** HR Admins and App Admins shall be able to decommission an asset via a guided workflow. Decommissioning sets status to `Decommissioned`, **freezes the asset's book value** (see FR-155), removes the asset from active dashboards and totals (it remains in decommission and audit reports), and clears the "Assigned to" field.
> *Priority: Must · Verify: Integration test — decommissioned asset excluded from dashboard totals, book value frozen, assignee cleared. · Design: D§5.1 (`decommissions`), D§8.*

**FR-151** Decommission type shall be **Sold** or **Disposed**, plus the **Written Off** variant defined in FR-156 for `Lost/Stolen` assets.
> *Priority: Must · Verify: API test — any type outside these three rejected.*

**FR-152** If **Sold**, capture:

| Field | Required |
|---|---|
| Buyer name | Yes |
| Buyer contact info (email, phone, address) | Yes (at least one) |
| Sale price (USD, ≥ 0) | Yes |
| Sale date | Yes |
| Condition at sale | Yes |
| Parts/accessories included (multi-select + free text: charger, case, keyboard, monitor, etc.) | Yes |
| Sales transaction number | No |
| Notes about buyer or sale | No |
| Receipt/bill-of-sale upload | No |

Buyer contact information is personal data subject to NFR-207.
> *Priority: Must · Verify: API test — sold record without any buyer contact rejected (AC-07).*

**FR-153** If **Disposed**, capture:

| Field | Required |
|---|---|
| Disposal company name | Yes |
| Disposal company contact info | No |
| Disposal date | Yes |
| Condition at disposal | Yes |
| Disposal cost (USD, ≥ 0; may be 0.00) | Yes |
| Data destruction handling | Yes — Enum: `Destroyed in-house before disposal`, `Destroyed by disposal vendor`, `Storage device removed and retained`, `No data storage present` |
| Certificate of destruction received | Boolean |
| Disposal services invoice number | No |
| Receipt/invoice/certificate upload | No |
| Notes | No |

> *Priority: Must · Verify: API test — required-field validation per branch.*

**FR-154** Decommissioned assets shall be read-only except to App Admins, who may correct records with an audited change log. Deletion of decommissioned assets is not permitted; App Admins may archive them.
> *Priority: Must · Verify: API test — HR Admin write to a decommissioned asset returns 403; App Admin correction produces an audit row. · Design: D§8.*

**FR-155** **Book value and gain/loss** *(v1.1 clarification — resolves the v1.0 ambiguity between "book value at sale date" in FR-155 and "finalizes depreciation" at decommission time in FR-150)*:

- At the moment of decommissioning, the system shall compute the book value using the FR-111 formula **as of the sale date (Sold) or disposal date (Disposed)** entered in the workflow, and freeze that value on the decommission record. Subsequent edits to settings or dates do not retroactively change the frozen value; App Admin corrections to the sale/disposal date recompute and re-freeze it as part of the audited correction (FR-154).
- The decommission report (FR-135 #8) shall show, for **sold** assets: realized gain/loss = `sale price − frozen book value`; for **disposed** assets: the frozen book value written off and the disposal cost, reported as separate columns, with total loss = `frozen book value + disposal cost`.

> *Priority: Must · Verify: Integration test — gain/loss computed against the frozen value; later lifecycle-setting change does not alter it (AC-07). · Design: D§5.1 (`book_value_at_decommission`), D§5.3.*

**FR-156** *(new in v1.1)* Assets with status `Lost/Stolen` have no sale or disposal event; they shall be removable from active totals via a **write-off** variant of the decommission workflow capturing: write-off date (required), circumstances/notes (required), police or incident report reference (optional), and whether remote wipe was performed/confirmed (required for devices with storage). Written-off assets appear in the decommission report with loss = frozen book value at write-off date, and follow FR-154 rules.
> *Priority: Should · Verify: API/integration test — write-off path validates required fields and freezes book value.*

---

## 8. Identity, Access, and User Features

### 8.1 Authentication

**FR-160** The application shall support single sign-on via **Google** and **Microsoft** using OpenID Connect (Authorization Code flow with PKCE). No local passwords shall be stored.
> *Priority: Must · Verify: E2E test — both flows complete; Inspection — no password storage anywhere in schema. · Design: D§7.1.*

**FR-161** First-time sign-ins create a user record with the **View Only** role by default. Role elevation requires an App Admin. Deactivated users shall be rejected at sign-in. *(v1.2: one exception — the user who completes the first-run setup workflow becomes the first App Admin; see FR-183 #2.)*
> *Priority: Must · Verify: Integration test — new user gets View Only; deactivated user rejected at callback. · Design: D§7.1.*

### 8.2 Role-Based Access Control

**FR-165** Three roles at launch:

| Capability | View Only | HR Admin | App Admin |
|---|---|---|---|
| View dashboards, assets, reports, notifications | ✔ | ✔ | ✔ |
| Create/edit assets, upload attachments | ✖ | ✔ | ✔ |
| Apply/clear depreciation schedule on assets (single or bulk — FR-112) | ✖ | ✔ | ✔ |
| Assign/unassign devices | ✖ | ✔ | ✔ |
| Decommission assets | ✖ | ✔ | ✔ |
| Acknowledge/clear notifications | ✖ | ✔ | ✔ |
| Export reports | ✔ | ✔ | ✔ |
| System Settings (all sections) | ✖ | ✖ | ✔ |
| Manage user roles/permissions | ✖ | ✖ | ✔ |

This matrix is the **authoritative** statement of role capabilities; any narrative requirement that appears to grant broader access (e.g., v1.0 FR-144) is subordinate to it.
> *Priority: Must · Verify: API test — negative-case matrix per role per endpoint group (AC-01). · Design: D§8.*

**FR-166** All authorization checks shall be enforced server-side on every API endpoint, deny-by-default. UI-level hiding of controls is not sufficient.
> *Priority: Must · Verify: API test — direct endpoint calls bypass the UI and are rejected (AC-01); Inspection — undecorated routes fail startup. · Design: D§4.2, D§8.*

### 8.3 Google Workspace User Import

**FR-170** The application shall import **active users** from the company's Google Workspace directory (Admin SDK Directory API, domain-wide delegation with a service account, read-only scope `admin.directory.user.readonly`). Imported fields: full name, primary email, org unit (optional), employee status. Per DEC-04, this import is the **sole** source of the "Assigned to" list; application sign-in accounts (including Microsoft SSO users) are not merged into it.
> *Priority: Must · Verify: Integration test — fixture-driven sync; Inspection — scope configuration. · Design: D§9.*

**FR-171** The import shall run on a schedule (daily, configurable) and on demand via a "Sync now" button in System Settings. Suspended/deleted Workspace users shall be marked inactive; assets assigned to inactive users shall be flagged on the dashboard for reassignment (assignment is not auto-cleared). Sync failures shall be surfaced in System Settings with the last successful sync time, and alerting shall fire after 3 consecutive failed daily syncs (NFR-222).
> *Priority: Must · Verify: Integration test — suspended upstream user becomes inactive and their assets are flagged. · Design: D§9.*

**FR-172** The "Assigned to" dropdown shall list only active imported employees, searchable by name or email.
> *Priority: Must · Verify: API test — inactive employees excluded from the typeahead. · Design: D§6.2 (`/employees`).*

### 8.4 User Menu, Profile, and Preferences

**FR-175** A menu shall be anchored in the **bottom-left** of the navigation sidebar for logged-in users, showing the user's avatar and name. Clicking it opens a popover with links to:
- **User Profile**
- **System Settings** (visible only to App Admins)
- Sign out

> *Priority: Must · Verify: E2E test — menu contents per role; View Only gets 403 at the settings route. · Design: D§11.2.*

**FR-176** The User Profile page shall allow users to view their account details (name, email, role — read-only) and adjust preferences:
- **Dark mode toggle** (light / dark / follow system)
- Email notification opt-in/out (effective only for HR Admin and App Admin roles, per FR-143)

> *Priority: Must · Verify: E2E test — preference changes persist (AC-06). · Design: D§6.2 (`/me/preferences`).*

**FR-177** Preferences shall be persisted server-side per user and shall survive logout, new sessions, and new browsers.
> *Priority: Must · Verify: E2E test — preference set in one browser context is active after login in another (AC-06). · Design: D§11.3.*

### 8.5 System Settings (App Admin only)

**FR-180** System Settings shall include the following sections:

1. **AI Integrations** — API key fields for **OpenAI**, **Anthropic**, and **Google Gemini**. Keys shall be write-only in the UI (masked after save, never returned in full by the API) and stored in AWS Secrets Manager, not the database. Include a "Test connection" action per provider.
2. **Database** — PostgreSQL connection configuration, first captured in the setup wizard's Database step (FR-183) and editable here: host, port, database name, username, password (write-only), SSL mode (default `require`), connection pool size, and a "Test connection" action. Credentials shall be stored in AWS Secrets Manager.
3. **Google Workspace Integration** — fields required for directory sync: service account JSON key upload (write-only), delegated admin email, domain, sync schedule, and "Sync now."
4. **User Management** — list of application users with role assignment (View Only / HR Admin / App Admin), and deactivation.
5. **Application Settings** — session timeout display (fixed at 60 min for v1), **lifecycle duration** (global, default 36 months, editable — DEC-01), **residual value for depreciation** (global, default $0.00, editable — DEC-02, new in v1.1), **notification intervals** (default 6/3/2/1 months + at event, editable), manufacturer list management, currency (USD default).
6. **Identity Providers** *(new in v1.2)* — the Google and Microsoft OIDC configuration established during first-run setup (FR-183 #3), editable afterwards: per-provider enable/disable (at least one provider must remain enabled and validated), client ID, client secret (write-only), Google hosted-domain restriction, Microsoft tenant ID, and the same provider setup instructions and "Validate sign-in" action as the wizard's provider pages.
7. **Depreciation Schedules** *(new in v1.6)* — management UI for FR-112 schedule objects (create/edit/archive with name, description, method, useful life, residual value as USD or percentage) and the **per-category schedule assignment** (one schedule per category, clearable back to the global defaults). Shows, per schedule, where it is applied (category assignments and asset-level assignment count). The FR-180 #5 global lifecycle/residual settings remain the fallback and are cross-referenced from this section.

> *Priority: Must · Verify: API/contract test — saved secrets never returned by any API; setting changes take effect in computations (AC-12); disabling the last enabled identity provider is rejected; category schedule assignment enforces one-per-category (AC-13). · Design: D§13.*

**FR-181** All System Settings changes shall be written to an audit log (who, what, when, old value → new value; secrets logged as "changed" only, never values).
> *Priority: Must · Verify: Integration test — settings change produces an audit row; secret change logged without values. · Design: D§4.2.*

**FR-182 — External logging destination** *(new in v1.2)*. System Settings shall include a **Logging** section (App Admin only) that configures where application and audit logs are shipped for long-term storage:

1. **Destination type** selector: `Default Logging — CloudWatch` (default), `SMB file share`, or `AWS S3 bucket`. The destination is first selected as a **required step of the first-run setup workflow (FR-183)** and remains editable here afterwards.
2. **SMB:** selecting SMB opens a dialog capturing host, share name, **log path (base directory — required, v1.8)**, domain (optional), username, and password (write-only). **S3:** selecting S3 opens a dialog capturing bucket name, region, **log path (key prefix — required, v1.8)**, and credentials — the user may **reuse the deployment's task role or AWS credentials captured earlier in setup (FR-183)**, supply an IAM role ARN the task role may assume, or enter a separate access key ID + secret access key (write-only).
3. Destination credentials shall be stored in AWS Secrets Manager (never the database), masked after save, and never returned in full by any API — the same rules as FR-180 #1/#2. A **"Test connection"** action shall verify reachability, authentication, and write permission by writing and removing a probe file/object.
4. *(amended v1.8 — stakeholder CR 2026-07-23)* On successful configuration — and on any export run that finds them missing — the system shall create the destination folder structure: **all logs live under the single administrator-defined log path, with one folder per log type** — `<log path>/<type>/<YYYY>/<MM>/` for `type` ∈ `audit`, `debug`, `info`, `warn`, `error` (audit-group events file under `audit/`; application events file by pino level, with `trace` folding into `debug` and `fatal` into `error`; events without a parseable level default to `info`).
5. **Local retention (destination = `None`):** the section shall expose a retention setting, in days, for the application CloudWatch log group — default **90 days**. This setting governs application logs only; the audit CloudWatch log group remains at NFR-206's 1-year retention, and audit rows remain in the append-only `audit_log` table per NFR-206/NFR-207 regardless of log-group retention.
6. Network reachability of an SMB endpoint from the private app subnets (site-to-site VPN, Direct Connect, or peering) is an infrastructure prerequisite outside the application; the "Test connection" action is the validation gate and shall present a clear failure message when the host is unreachable.
7. All changes in this section are audited per FR-181 (credential values logged as "changed" only). Rotation/export behavior is specified in NFR-227.

> *Priority: Must · Verify: Contract test — destination credentials write-only and masked on read; Integration test — "Test connection" passes against a reachable fixture and fails cleanly against an unreachable one; first export creates the folder structure. · Design: D§13, D§18.*

**FR-183 — First-run setup workflow** *(new in v1.2)*. The application shall provide a guided setup UI that collects every configuration item requiring user input before the app is operational:

1. **Setup mode.** On a fresh deployment — defined as no App Admin existing or one or more required setup steps incomplete — the application enters setup mode: all routes except health endpoints, authentication, and the setup wizard redirect to the wizard. Setup progress is held in the setup session until the Database step completes, and persisted in the database from that point on, so an interrupted setup resumes where it left off.
2. **Access bootstrap.** Because SSO itself is configured *inside* the wizard, wizard access during setup mode is **pre-authentication**, gated solely by a **one-time setup token**: high-entropy, generated at deployment (stored in Secrets Manager and surfaced in the deployment output/runbook, never in the repository), rate-limited on entry attempts, and expiring if unused (72 hours; regenerable by re-running the deployment step). After the administrator configures and validates an identity provider in the SSO step (#3), they complete a live sign-in through it within the wizard; that account is bound to the setup session and, on setup completion, becomes the first **App Admin** — the sole exception to FR-161's View Only default, recorded in the audit log. The token is invalidated on completion.
3. **Wizard steps**, each validated before the user can proceed (using the same "Test connection" semantics as FR-180/FR-182):
   - **Let's Get Started** *(required, first page — new in v1.5)*: an introductory guide listing everything the administrator must have completed or available on their side for installation to succeed — a reachable RDS instance and database credentials, Secrets Manager access from the task role, an S3 bucket (or permission for the app to create one), access to the Google Cloud and/or Microsoft Entra admin consoles for SSO, and, for the deferrable integrations, Google Workspace super-admin access and an SES-verifiable domain — each item shown with a live detected status where the application can check it. The page then offers a choice of setup mode:
     - **Guided setup** — the administrator completes or verifies each prerequisite themselves and walks every step below, with per-step validation.
     - **Automatic setup** — the administrator grants the installer **temporary elevated AWS privileges** (an IAM role ARN the task role may assume, or temporary credentials, entered write-only) and the installer performs every automatable action itself per #7.
   - **Environment check** *(read-only, required)*: verifies Secrets Manager access and task-role permissions, and reports which backing services (database, S3) are already reachable; failures show remediation hints rather than raw errors (NFR-215).
   - **Database** *(required)*: PostgreSQL connection configuration per FR-180 #2 (host, port, database name, username, password, SSL mode) with "Test connection" validation. If the schema is absent or out of date (e.g., the administrator points at a fresh database), the wizard asks permission to **initialize or upgrade it automatically** by running the versioned migrations (FR-184 #3); if declined, it lists the migration steps for out-of-band execution and re-validates. Provisioning the RDS instance itself remains an infrastructure (Terraform) action, stated explicitly in the UI. Completing this step moves in-session setup state into the database.
   - **Object storage — S3** *(required)*: the administrator either **identifies an existing S3 bucket** for all file/object storage (attachment images, photos, PDFs, receipts, certificates — FR-120–123, FR-184 #2) or **authorizes the application to create and configure one automatically** where credentials allow, applying the INF-307 controls (block public access, SSE-KMS, versioning, TLS-only policy, lifecycle rules). Credential options mirror FR-182 #2 (reuse the deployment's task role or credentials entered earlier, or enter separate ones); a probe write/read/delete validates the bucket before proceeding.
   - **Logging destination** *(required)*: the user must select one of — **Default Logging (CloudWatch)**, where the application dynamically provisions or verifies its CloudWatch log groups and applies the configured retention on installation (idempotent with any groups pre-created by Terraform); **AWS S3**, capturing bucket, region, and the **required log path (key prefix)**, with the credential options of FR-182 #2 including reuse of credentials entered earlier in setup; or **SMB**, capturing host, share, the **required log path (base directory)**, and authentication per FR-182 #2. *(v1.8: for external destinations the administrator **must define the log path** — the single directory all per-type log folders live under.)* Folder/log-group provisioning per FR-182 #4 runs on step completion.
   - **Single sign-on** *(required)*: the administrator shall establish **at least one** SSO provider — Google or Microsoft. The step presents the two providers as a selection; choosing one navigates to a **dedicated, provider-specific setup page** containing:
     - **Step-by-step configuration instructions** for that provider's console — Google: creating an OAuth 2.0 client in Google Cloud Console (consent screen, application type, authorized origins); Microsoft: creating an app registration in the Microsoft Entra admin center (supported account types, client secret creation) — including the **deployment-specific values the administrator must paste into the provider console**, displayed with copy buttons: the application's redirect/callback URL and origin.
     - **The input fields required to configure that provider in the application** — Google: client ID, client secret (write-only), optional hosted-domain (`hd`) restriction; Microsoft: tenant ID, client ID, client secret (write-only).
     - A **"Validate sign-in"** action that performs a live end-to-end OIDC Authorization Code + PKCE flow against the entered configuration and reports success or a specific failure (bad redirect URI, invalid client secret, wrong tenant, consent screen not published).
     At least one provider must validate successfully before the step is complete; the second provider may be configured here as well or deferred to System Settings (FR-180 #6). The administrator then signs in through a validated provider to bind their account per #2.
   - **Google Workspace import** *(deferrable)*: service-account key upload, delegated admin email, domain, and an initial sync trigger (FR-170/FR-180 #3).
   - **Email — SES** *(deferrable)*: sending identity confirmation and a test send (FR-143/DEC-03).
   - **AI integrations** *(optional)*: provider keys per FR-180 #1.
   - **Review & finish**: summary of all choices; completing this step exits setup mode and displays the completion page (#8). Every value remains editable afterwards in System Settings (FR-180/FR-182).
4. **Deferred steps** shall surface as System Settings banners naming the feature that remains unavailable (e.g., no assignment list until Workspace sync is configured; no email digests until SES is configured).
5. All setup inputs follow the established secret-handling rules (write-only, Secrets Manager, masked reads — FR-180, NFR-204), and each completed step writes an audit row (FR-181, actor = the bootstrapping user).
6. App Admins may re-run individual wizard sections from System Settings for reconfiguration; re-running never re-enters global setup mode.
7. **Automatic setup mode** *(new in v1.5)*. When granted temporary elevated privileges on the Let's Get Started page, the installer shall complete every automatable step without further administrator input — verify or initialize the database schema (FR-184 #3), create and configure the S3 object-storage bucket with the INF-307 controls, provision CloudWatch log groups and the default logging configuration (FR-182/FR-183), and write all generated secrets to Secrets Manager — **pausing exactly once, at the Single sign-on step**, because creating the OAuth client / app registration in the Google Cloud or Microsoft Entra console is an action only the administrator can perform. The wizard shall prompt the administrator to complete **at least one (or both)** of the Google/Microsoft integrations via the provider setup pages, and upon successful "Validate sign-in" shall **resume automatically** and run all remaining steps through to the completion page. Rules for the temporary privileges: used only for the setup session; never written to the database or to logs; discarded — and any assumed role session invalidated — at setup completion or token expiry; every action performed with them is recorded in the setup action log and audit log (FR-181). Deferrable integrations (Workspace, SES, AI keys) also require third-party console input and remain deferrable in automatic mode.
8. **Completion page** *(new in v1.5)*. After all required steps have completed and the application has verified its own configuration end-to-end (database connectivity and schema version, object-storage probe write/read/delete, logging-destination write, and a validated SSO sign-in), the wizard shall display a **"Congratulations — Setup is Complete!"** page containing:
   - a **report of everything that was done**, per step, distinguishing installer-performed actions from administrator-performed actions;
   - a **downloadable output log** of all setup actions with timestamps and outcomes (also retained in the audit log);
   - an **exact IAM role policy JSON for runtime operation**, generated from the resources actually created or configured during setup (the specific log-group, bucket, secret, and — when configured — SES-identity ARNs) and containing **only the permissions the application needs after installation**, with instructions to attach it to the task role and **revoke the temporary elevated privileges** granted for setup, so post-install runtime privilege matches NFR-205's least-privilege requirement.

> *Priority: Must · Verify: E2E test — fresh deployment walks the wizard to completion in guided mode for each logging option and for each SSO provider path (Google-only, Microsoft-only), asserting the provider setup page shows instructions, copyable redirect URL/origin, and the correct field set per provider; automatic mode completes all automatable steps against a fixture account, pauses at the SSO step, resumes on "Validate sign-in", and renders the completion page with the action report, downloadable log, and a policy JSON whose statements reference only the ARNs created during that run; an invalid, expired, or reused setup token is rejected; non-setup routes redirect during setup mode. Integration test — CloudWatch option provisions log groups idempotently against both empty and Terraform-provisioned environments; "Validate sign-in" fails cleanly on a wrong client secret; completing setup grants App Admin to the bootstrapping user exactly once and discards the temporary setup credentials (subsequent use fails). Inspection — generated policy JSON reviewed against the NFR-205/D§16 least-privilege baseline. · Design: D§7, D§13.*

**FR-184 — Data storage model** *(new in v1.3; revised in v1.4 per DEC-06)*.

1. **Normalized relational storage on a single engine.** All application data, metadata, and tags shall be stored in **PostgreSQL 18** (TEC-002) in **separate, normalized per-entity tables** (the §13 entity list: users, workspace employees, manufacturers, assets, purchases, warranties, attachment metadata, notifications, decommissions, audit log, settings), using typed columns and database-level constraints — uniqueness, checks, and foreign keys — per Design §5. The sole JSON exception is the category-specific asset spec fields, stored as a JSONB column and validated by application schemas (D§5.2).
2. **Files never in the database.** All binary content — images, photos, PDFs, office documents, receipts, certificates, and uploads of any kind — shall be stored exclusively in **S3** (FR-120–123). The database holds only each file's metadata row (S3 key, filename, content type, size, scan status). The S3 bucket is identified or auto-created during setup per the FR-183 Object-storage step.
3. **Schema initialization at setup.** The FR-183 Database step captures and validates the PostgreSQL connection (FR-180 #2). Migrations normally run at container start (Design D§15.3), so on a standard deployment the schema already exists and the step verifies the schema version. If the schema is absent or out of date — e.g., the administrator points the application at a fresh database — the wizard shall ask permission to initialize or upgrade it automatically by running the versioned migrations (idempotent, audited per FR-181); if permission is declined, the wizard lists the migration steps for out-of-band execution and re-validates.
4. **No alternative engines in v1.** DynamoDB and MySQL support are out of scope (DEC-06); the data layer shall not abstract over multiple engines.

> *Priority: Must · Verify: Integration test — setup Database step passes against a current schema (no-op verify), initializes an empty database after consent, and lists steps on declined consent; Inspection — schema review confirms normalized tables and constraints per Design §5. · Design: D§5, D§15.3.*

---

## 9. Non-Functional Requirements

### 9.1 Security

**NFR-200 — OWASP Top 10.** The application shall be developed and tested against the current OWASP Top 10. Specific controls:

| Risk | Control |
|---|---|
| Injection | Parameterized queries via ORM only; no string-built SQL. Input validation on all endpoints (schema validation with zod). |
| Broken access control | Server-side RBAC on every route; object-level authorization checks; deny by default. |
| XSS | React's default output encoding; strict Content-Security-Policy (no `unsafe-inline`); `X-Content-Type-Options: nosniff`; sanitization of any rich text; no `dangerouslySetInnerHTML`. |
| Cryptographic failures | TLS 1.3 in transit; KMS encryption at rest (RDS, S3, Secrets Manager). |
| Security misconfiguration | Hardened container (non-root, read-only root filesystem, no shell in prod image); security headers (HSTS, CSP, Referrer-Policy, frame-ancestors 'none'). |
| Vulnerable components | Automated dependency scanning in CI (Section 12); Dependabot enabled. |
| SSRF | No user-supplied URLs fetched server-side; egress restricted by security groups. |

> *Priority: Must · Verify: Pipeline evidence — Semgrep/ZAP/Trivy gates (AC-08); Inspection — security review checklist. · Design: D§14.*

**NFR-201 — Sessions.** Session identifiers and tokens shall **never appear in URLs**. Sessions shall use server-side session storage referenced by an opaque ID in a cookie with `HttpOnly`, `Secure`, `SameSite=Lax` (or `Strict`) attributes. CSRF protection required on all state-changing requests. Sessions shall not be reusable across browsers or users; session ID shall be rotated on login.
> *Priority: Must · Verify: E2E test — cookie attributes asserted; copied URL in another browser prompts login (AC-04). · Design: D§7.2, D§7.4.*

**NFR-202 — Idle timeout.** Users shall be logged out after **1 hour of inactivity**. The UI shall warn at 55 minutes with an option to extend. Absolute session lifetime: 12 hours.
> *Priority: Must · Verify: Integration test with clock manipulation — request at 59 min extends, 61 min returns 401 (AC-05). · Design: D§7.3.*

**NFR-203 — Encryption.**
- In transit: TLS 1.3 at the ALB (ACM certificate); TLS enforced ALB→container; TLS required for all RDS connections (`rds.force_ssl = 1`).
- At rest: RDS storage encryption (KMS), S3 SSE-KMS, Secrets Manager (KMS), encrypted EBS/ephemeral storage.

> *Priority: Must · Verify: Pipeline evidence — plan-tests assert encryption flags; smoke test verifies TLS 1.3 negotiation (AC-10). · Design: D§14, D§15.*

**NFR-204 — Secrets.** No credentials in source code, container images, Terraform state values committed to Git, or GitHub repository files. All application secrets in **AWS Secrets Manager**; ECS task retrieves them at runtime via task execution role. CI/CD authenticates to AWS using **GitHub OIDC federation with STS temporary credentials** — no long-lived AWS access keys anywhere. `gitleaks` runs in CI to block accidental secret commits.
> *Priority: Must · Verify: Pipeline evidence — gitleaks gate (AC-08); Inspection — no AWS keys in GitHub Secrets. · Design: D§13, D§17.*

**NFR-205 — Zero trust.** Every request authenticated and authorized; no network-location-based trust; least-privilege IAM roles scoped per function; security groups permit only required flows (ALB→app port, app→RDS 5432, app→S3/Secrets Manager via VPC endpoints where practical).
> *Priority: Must · Verify: Pipeline evidence — SG plan assertions (AC-10); Inspection — IAM policy review. · Design: D§15, D§16.*

**NFR-206 — Audit logging.** Authentication events, role changes, asset create/update/delete, decommissioning, settings changes, and attachment access shall be logged with user, timestamp, and source IP. Logs ship to CloudWatch Logs with 1-year retention. The audit log shall be append-only for the application (no update/delete grants).
> *Priority: Must · Verify: Integration test — audited actions produce rows; DB role cannot delete from the audit table. · Design: D§4.2, D§5.1, D§18.*

**NFR-207 — Data privacy and retention** *(new in v1.1)*. Personal data held by the system is limited to: employee directory data (name, email, org unit — FR-170), application user accounts, buyer contact details on sold-asset records (FR-152), and audit-log source IPs. Rules:

| Data | Access | Retention |
|---|---|---|
| Buyer contact details (FR-152) | Visible to HR Admin and App Admin only (not View Only report exports — the decommission report shall omit buyer contact columns for View Only) | Retained with the decommission record ≥ 7 years (financial record), then eligible for anonymization |
| Employee directory records | All authenticated users (assignment lists/reports) | Inactive employees retained while referenced by any asset or decommission record |
| Decommission and audit records | Per FR-154 / NFR-206 | Decommission records ≥ 7 years; audit log 1 year (NFR-206) |
| Attachments | Per FR-122 authorization | Deleted attachments purged from S3 within 90 days of soft-delete |

No personal data shall be sent to third-party AI providers (the FR-180 #1 keys are stored for future use only; no v1 feature transmits application data to them).
> *Priority: Must · Verify: API test — View Only decommission export omits buyer contact; Inspection — retention configuration and AI-integration code path.*

### 9.2 User Experience

**NFR-210** Responsive layout supporting desktop (primary) and tablet widths. Sidebar navigation, consistent page structure, breadcrumbs on detail pages.
> *Priority: Must · Verify: Demonstration — review at desktop and tablet widths.*

**NFR-211** **Theming:** a light mode and a **sleek navy-blue-based dark mode** (dark navy surfaces, e.g., base `#0B1220`–`#12203A` range, with accessible contrast). Both themes shall meet **WCAG 2.1 AA** contrast ratios. Theme toggle per FR-176.
> *Priority: Must · Verify: E2E test — automated contrast scan (axe-core) on representative pages in both themes. · Design: D§11.3.*

**NFR-212** Forms shall provide inline validation, clear error messages, and unsaved-change warnings. Destructive actions (decommission, delete attachment) require confirmation dialogs.
> *Priority: Must · Verify: E2E test — unsaved-change warning and confirmation dialogs exercised.*

**NFR-213** Tables shall support pagination, column sorting, and text search. Empty states shall include guidance and a primary action.
> *Priority: Must · Verify: E2E test — table interactions on asset list and one report. · Design: D§11.4.*

**NFR-214** Page loads under 2 seconds and API responses under 500 ms (p95, measured at the ALB) at expected load (3–5 concurrent users).
> *Priority: Should · Verify: Analysis — ALB latency metrics reviewed during acceptance; E2E timing assertions on dashboard load.*

**NFR-215 — Application error handling** *(new in v1.2)*. The application shall handle errors gracefully at every layer so that no failure produces a blank page, a raw exception, or a silent loss of user input:

1. **API error contract.** All API errors shall be returned in the RFC 7807 problem-details format (`type`, `title`, `status`, `detail`, `traceId`). Stack traces, SQL fragments, internal file paths, and dependency error text shall never be returned to clients. Validation failures shall include machine-readable field-level errors so the UI can render inline messages next to the offending inputs (NFR-212). *(Promotes Design D§4.2 from a design decision to a requirement.)*
2. **Expected business errors** (e.g., duplicate serial number, invalid status transition, disallowed attachment type, decommissioned-asset write) shall be distinguishable from unexpected faults by stable `type` values and shall be presented to users as actionable, plain-language messages — never generic "something went wrong" text.
3. **Frontend error boundaries.** The SPA shall implement route-level error boundaries: an unexpected rendering or data-fetch failure shows a friendly error state with a retry action and the `traceId` for support reference, while the navigation shell remains usable. Failed mutations shall preserve the user's form input.
4. **Frontend error reporting.** Unhandled frontend exceptions and error-boundary activations shall be reported to a backend endpoint and logged server-side (NFR-225) with the `traceId`, so client-side failures are visible to operators without user reports.
5. **Degraded-dependency behavior.** Failures of non-critical dependencies (email send, attachment scan status sweep, Workspace sync) shall not fail the primary user action; they shall be logged as warnings/errors (NFR-225) and surfaced per FR-171/NFR-222 where applicable.

> *Priority: Must · Verify: API test — 4xx/5xx responses match the problem-details contract and contain no stack traces; E2E test — injected API failure renders the error boundary with retry and `traceId`; Integration test — reported client error produces a server log entry. · Design: D§4.2, D§11.*

### 9.3 Reliability and Operations

**NFR-220** Health check endpoint (`/healthz`) for ALB target group; readiness check verifying DB connectivity.
> *Priority: Must · Verify: Integration test — `/readyz` returns 503 without DB; pipeline smoke test hits `/healthz`. · Design: D§4.1.*

**NFR-221** RDS automated backups (7-day retention) plus daily snapshots. Recovery objectives: RPO ≤ 24 h, RTO ≤ 4 h, demonstrated by a restore drill before launch (see NFR-223 runbook).
> *Priority: Must · Verify: Demonstration — documented backup/restore drill meeting RPO/RTO. · Design: D§15.3.*

**NFR-222** Structured JSON application logs to stdout → CloudWatch Logs. CloudWatch alarms on ECS task health, ALB 5xx rate, RDS CPU/storage, notification-job failure, and Workspace-sync failure (3 consecutive days), delivered to an administrator-monitored channel.
> *Priority: Must · Verify: Demonstration — forced task kill triggers the ECS alarm; Inspection — alarm inventory. · Design: D§18.*

**NFR-223 — Operational readiness** *(new in v1.1)*. Before production launch there shall be: an operations runbook covering deploy, rollback, alarm response, secret rotation (including the Workspace service-account key), and database restore; and an admin guide covering settings, roles, and the decommission workflow. Deployments shall be zero-downtime (new task healthy before old drains) with automatic rollback on failed health checks.
> *Priority: Must · Verify: Demonstration — a team member not involved in writing executes a rollback from the runbook alone. · Design: D§15.3.*

**NFR-224 — Maintenance cadence** *(new in v1.1)*. Dependency updates via Dependabot flow through the full pipeline; the ClamAV scanner image is rebuilt weekly for fresh definitions; a weekly scheduled security scan (ZAP full active scan and Trivy re-scan of the deployed image) runs against the dev environment; findings of HIGH/CRITICAL severity shall be triaged within one week.
> *Priority: Should · Verify: Pipeline evidence — scheduled workflow history; Inspection — triage records.*

**NFR-225 — Application event, warning, and exception logging** *(new in v1.2)*. Extends NFR-222 (which governs log shipping and alarms) by specifying log content. Application logs shall:

1. Use structured JSON with standard severity levels (`debug`, `info`, `warn`, `error`, `fatal`); the minimum emitted level shall be configurable per environment (default `debug` in dev, `info` in prod) without a code change.
2. Capture every unhandled exception and unhandled promise rejection at `error`/`fatal` with the full stack trace, and correlate it to the client-facing response: the `traceId` in the log entry shall match the `traceId` in the returned problem-details body (NFR-215).
3. Capture warnings for degraded but non-fatal conditions, including: external-call retries and timeouts (SES, S3, Secrets Manager, Google APIs), email delivery failures, attachment scan-sweep anomalies, and rejected sign-in attempts (deactivated user, foreign tenant, failed token validation).
4. Log every scheduled job run (notification sweep, Workspace sync, session cleanup, scan-status sweep) at `info` with outcome, duration, and processed-item counts; job failures at `error` (these feed the NFR-222 metric filters).
5. Include on every entry: timestamp, level, `traceId` (where request-scoped), authenticated user ID (never session IDs), route or job name, and message.
6. Never contain secrets, session identifiers, OIDC tokens, attachment content, or buyer contact details (NFR-207); redaction shall be enforced by the logging layer, not caller discipline.
7. Feed a CloudWatch metric on application `error`+`fatal` rate with an alarm to the administrator-monitored channel (extends the NFR-222 alarm inventory).

> *Priority: Must · Verify: Integration test — forced exception emits one `error` entry whose stack trace and `traceId` match the problem-details response; log-redaction unit test on a payload containing secret-like and PII fields; Inspection — alarm and metric-filter configuration. · Design: D§4.2, D§18.*

**NFR-226 — Performance logging and metrics** *(new in v1.2)*. To make NFR-214's targets observable continuously (not only at acceptance):

1. Every API request shall be logged with latency (ms), HTTP status, and route template (not raw URLs), enabling per-route latency analysis from logs alone.
2. Application-level latency metrics (p50/p95/p99 per route group) shall be published to CloudWatch (metric filters or embedded metric format) and shown on the NFR-222 CloudWatch dashboard alongside the ALB metrics.
3. Requests exceeding a configurable slow-request threshold (default 1 s) and database queries exceeding a slow-query threshold (default 500 ms) shall be logged at `warn` with enough context to identify the endpoint/query.
4. Scheduled jobs shall record duration and item counts (NFR-225 #4) so job-runtime growth is visible before it becomes a failure.

> *Priority: Must · Verify: Integration test — request log entries carry latency/status/route; a request stalled past the threshold produces a `warn` entry; Inspection — dashboard shows app-level p95 per route group. · Design: D§18.*

**NFR-227 — Log rotation and export to external destination** *(new in v1.2)*. Governs the behavior behind the FR-182 configuration:

1. Logs are always emitted to stdout → CloudWatch Logs per NFR-222 regardless of destination configuration. The external destination is an additional long-term store fed by export; it never replaces CloudWatch as the live transport (the container filesystem is read-only and holds no log files).
2. *(amended v1.8 — stakeholder CR 2026-07-23)* When an external destination is configured, a **daily rotation job** (scheduled after UTC midnight, advisory-locked like other jobs) shall export the previous UTC day's events into the FR-182 #4 per-type folder structure under the administrator-defined log path: audit-group events as `audit/<YYYY>/<MM>/audit-YYYY-MM-DD.ndjson.gz`, and application-group events **split by level** into `debug/`, `info/`, `warn/`, `error/` folders as `<type>/<YYYY>/<MM>/<type>-YYYY-MM-DD.ndjson.gz` — all compressed NDJSON.
3. **Catch-up and idempotence:** each run exports every day since the last successful export (bounded by the log-group retention window) that lacks a file at the destination; file names are deterministic per day, and a day already present at the destination is skipped, so repeated runs produce no duplicates.
4. **Failure handling:** export failures are logged at `error` (NFR-225), surfaced in the FR-182 Logging section with the last successful export time, and alarmed after 3 consecutive failed daily runs (extends the NFR-222 alarm inventory; mirrors the FR-171 sync-failure semantics).
5. **Security:** S3 exports shall request server-side encryption on write; exported content inherits NFR-225 #6's redaction guarantees (no secrets, session identifiers, or tokens). Audit-log exports contain personal data (source IPs — NFR-207) and the destination is therefore part of the audit record's storage; the retention obligations of NFR-206/NFR-207 extend to exported copies.
6. **Retention interplay:** with an external destination configured, the application log group's local retention remains at its configured value (FR-182 #5 default when previously set, otherwise 90 days); the exported files provide retention beyond that window. Audit availability shall remain ≥ 1 year across local + exported copies (NFR-206).

> *Priority: Must · Verify: Integration test — fixture day exported exactly once across two runs; a missed day is caught up on the next run; a forced failure surfaces in the Logging section and increments the alarm metric. · Design: D§13, D§18.*

---

## 10. AWS Deployment Architecture

Sized lean for 3–5 users; aligned to the AWS Well-Architected Framework.

```
Internet
   │
[Route 53] ──> [ALB, public subnets ×2, ACM cert, TLS 1.3 policy, HTTP→HTTPS redirect]
                    │
             [ECS Fargate service — single container/task]
             (private app subnets ×2, egress via NAT Gateway)
                    │
             [RDS PostgreSQL 18 — separate private DB subnets ×2]
                    
Supporting: S3 (attachments), Secrets Manager, ECR, CloudWatch,
SES (email), KMS, VPC endpoints (S3 gateway, Secrets Manager/ECR interface — optional cost tradeoff)
```

**INF-300** VPC with 2 AZs: public subnets (ALB, NAT Gateway), private **app** subnets (ECS tasks), and **separate** private **database** subnets (RDS). DB subnets have no route to the NAT Gateway.
> *Priority: Must · Verify: Pipeline evidence — plan assertion: DB route table has no 0.0.0.0/0 route. · Design: D§15.1.*

**INF-301** Single NAT egress path (cost-appropriate for this scale; documented as an availability tradeoff). *(Amended by stakeholder-approved change request, 2026-07-17: the **dev** environment uses a **self-managed NAT instance** (e.g., fck-nat on `t4g.nano`, ~$3/mo) to minimize pre-launch cost; **prod** uses a managed **NAT Gateway**. The single-egress-point availability tradeoff is unchanged in both.)*
> *Priority: Must · Verify: Inspection — Terraform review. · Design: D§15.1.*

**INF-302** ALB with an **ACM-issued certificate**, TLS 1.3 security policy (`ELBSecurityPolicy-TLS13-1-2-2021-06`), HTTP→HTTPS redirect.
> *Priority: Must · Verify: Pipeline evidence — smoke test negotiates TLS 1.3; HTTP returns 301. · Design: D§15.3.*

**INF-303** ECS Fargate: 1 task, **0.5 vCPU / 1 GB RAM** (scale to 2 tasks max via target tracking if needed). Image pulled from ECR with image scanning enabled.
> *Priority: Must · Verify: Inspection — task definition review. · Design: D§15.3.*

**INF-304** RDS PostgreSQL 18: `db.t4g.micro`, 20 GB gp3, storage encryption, `rds.force_ssl=1`, deletion protection, single-AZ to start (Multi-AZ documented as an upgrade path). Not publicly accessible.
> *Priority: Must · Verify: Pipeline evidence — plan assertions on `publicly_accessible` and encryption (AC-10). · Design: D§15.3.*

**INF-305** Security groups: ALB SG allows 443 from the internet; app SG allows app port from ALB SG only; DB SG allows 5432 from app SG only. No SSH; use ECS Exec (audited) if shell access is ever required.
> *Priority: Must · Verify: Pipeline evidence — SG plan assertions (AC-10). · Design: D§15.2.*

**INF-306** IAM: distinct task role (S3 prefix-scoped, Secrets Manager ARN-scoped, SES send) and task execution role. All roles least-privilege.
> *Priority: Must · Verify: Inspection — policy review; negative test that the task role cannot read out-of-scope secrets. · Design: D§16.*

**INF-307** S3 attachment bucket: block public access, bucket policy enforcing TLS, SSE-KMS, versioning, lifecycle rule to Infrequent Access at 90 days.
> *Priority: Must · Verify: Pipeline evidence — public-access-block plan assertion; unauthenticated GET returns 403.*

---

## 11. Terraform Requirements

**IAC-400** All AWS infrastructure defined in Terraform (≥ 1.7), organized as modules: `network`, `alb`, `ecs`, `rds`, `s3`, `iam`, `dns-acm`, `observability`, `secrets` (plus the scanner Lambda module per Design D§16).
> *Priority: Must · Verify: Inspection — repository layout review. · Design: D§16.*

**IAC-401** Remote state in S3 with encryption and DynamoDB state locking; state bucket bootstrapped separately. No secrets in state where avoidable; secret **values** created out-of-band or via `random_password` written directly to Secrets Manager.
> *Priority: Must · Verify: Inspection — backend config and state access policy review. · Design: D§16.*

**IAC-402** Environments (`dev`, `prod`) via separate `tfvars`/workspaces. Consistent tagging: `Project`, `Environment`, `ManagedBy=terraform`, `CostCenter`.
> *Priority: Must · Verify: Inspection — `default_tags` and env layout review.*

**IAC-403** `terraform fmt`, `validate`, `tflint`, and **Checkov** (or tfsec) must pass in CI before plan/apply.
> *Priority: Must · Verify: Pipeline evidence — required status checks on the infra workflow.*

---

## 12. CI/CD Pipelines (GitHub Actions)

### 12.1 Application Pipeline (`app-ci.yml`)

**CI-405** *(ID new in v1.1; stages unchanged from v1.0)* The application pipeline shall be triggered on pull requests and pushes to `main`. Stages, all required to pass:

1. **Lint & static analysis:** ESLint, TypeScript checks, **Semgrep** (SAST), **gitleaks** (secret scanning).
2. **Dependency scanning:** `npm audit` plus **Trivy** or **Grype** against the lockfile.
3. **Unit tests:** Vitest (frontend), Jest (backend); coverage threshold ≥ 80% on changed code.
4. **Integration tests:** backend tests against a PostgreSQL service container; API contract tests.
5. **Regression tests (full suite):** Playwright end-to-end suite covering critical flows (login, asset CRUD, decommission, reports, notifications) on every deployment build.
6. **Build:** multi-stage Docker build; image tagged with Git SHA.
7. **Container & dynamic security scanning:** **Trivy** image scan (fail on HIGH/CRITICAL); **OWASP ZAP baseline scan** against the container started in the workflow (a full ZAP active scan runs on a weekly schedule per NFR-224).
8. **Publish:** on `main` only — push image to ECR using GitHub OIDC → STS temporary credentials.

> *Priority: Must · Verify: Pipeline evidence — required status checks; a deliberately broken control (removed header, fake secret) fails the corresponding gate (AC-08). · Design: D§17.1.*

### 12.2 Infrastructure Pipeline (`infra-cd.yml`)

**CI-410** A **separate** workflow triggered via `workflow_run` **only after a successful completion of the application pipeline** on `main` (build and all tests green). It shall not run on app pipeline failure.
> *Priority: Must · Verify: Pipeline evidence — run history shows no infra run after a failed app run (AC-09). · Design: D§17.2.*

**CI-411** Stages:

1. **Static checks:** `terraform fmt -check`, `terraform validate`, `tflint`, Checkov.
2. **Environment pre-flight tests** — validate that each planned action will succeed in the target AWS account: verify OIDC role assumption and required IAM permissions, remote state accessibility and lock, ACM certificate status, target ECR image tag exists, referenced Secrets Manager ARNs exist, and AWS service quota headroom (e.g., VPC/EIP limits).
3. **Plan:** `terraform plan -out` posted to the run summary (and PR when applicable).
4. **Automated plan tests:** Terratest (or `terraform test`) assertions against plan output — e.g., RDS not public, encryption flags set, SG rules match spec.
5. **Apply:** gated by a GitHub Environment with required reviewer approval for `prod`; applies the plan artifact, then updates the ECS service to the new image tag and waits for service stability.
6. **Post-deploy smoke test:** hit `/healthz` through the ALB; verify HTTP 200 and TLS 1.3 negotiation; roll back the ECS task definition on failure.

> *Priority: Must · Verify: Pipeline evidence — each plan assertion demonstrated to fail on a deliberately broken plan. · Design: D§17.2.*

**CI-412** Both pipelines authenticate to AWS exclusively via **GitHub OIDC federation** assuming scoped IAM roles (separate roles for app push vs. infra apply). No AWS keys stored in GitHub Secrets. GitHub Secrets hold only non-AWS values that cannot be federated, and branch protection plus required status checks are enforced on `main`.
> *Priority: Must · Verify: Inspection — GitHub Secrets inventory and branch protection settings; Pipeline evidence — OIDC role assumption in run logs (AC-08). · Design: D§16, D§17.*

---

## 13. Data Model Summary (Entities) — *Informative*

> **This section is informative, not normative.** The authoritative schema is Design Document v1.1 §5 (Prisma-managed PostgreSQL DDL). Where this summary and the design schema differ, the design governs. It is retained as an orientation aid only. *(v1.4: FR-184/DEC-06 confirm normalized relational storage per this list, matching the design DDL; category-specific specs remain the sole JSONB usage per D§5.2.)*

- `users` (id, email, name, role, active, source [google/microsoft], preferences)
- `workspace_employees` (id, name, email, org_unit, active, last_synced_at)
- `assets` (common fields, FKs to category, manufacturer, assigned employee)
- `asset_specs` (per-category spec fields — implemented as JSONB on `assets` per Design D§5.2)
- `purchases` (price, date, vendor, condition, PO number, payment method)
- `warranties` (type, start, end, provider, notes; absent when warranty type is `None`)
- `depreciation_schedules` (name, description, method, useful-life months, residual type + value, archived — FR-112) with a per-category assignment (one per category) and an optional per-asset assignment FK on `assets`
- `attachments` (asset FK, s3_key, filename, content_type, size, uploaded_by, scan_status)
- `notifications` (asset FK, event_type, interval, status, acknowledged_by/at, cleared_at)
- `decommissions` (type, sold/disposed/write-off detail fields per FR-152/153/156, frozen book value, receipts)
- `audit_log` (actor, action, entity, before/after, timestamp, ip)
- `settings` (non-secret configuration; secret references point to Secrets Manager ARNs)

---

## 14. Acceptance Criteria

Each criterion now carries an ID, the requirement IDs it verifies, and the verification method. Criteria AC-02 and AC-03 were rewritten in v1.1 to remove conflicts with configurable settings (AC-02) and with daily-evaluation/catch-up semantics (AC-03). AC-11 and AC-12 are new.

| ID | Criterion | Verifies | Method |
|---|---|---|---|
| AC-01 | A View Only user cannot reach any create/edit/decommission endpoint (verified by API test, not just UI). | FR-165, FR-166 | API test |
| AC-02 | With default settings (36-month lifecycle, $0 residual), an asset purchased 37 months ago shows $0 current value, a completed lifecycle notification, and appears in the lifecycle report. | FR-111, FR-140, FR-141, FR-135 #6 | Integration + E2E test |
| AC-03 | Warranty notifications are generated on the first daily evaluation at or after each configured interval mark (default 6/3/2/1 months and at expiration), exactly once per asset/event/interval, and can be acknowledged and cleared by an HR Admin or App Admin. | FR-141, FR-142, FR-143, FR-144, FR-145 | Integration test |
| AC-04 | Session cookie is `HttpOnly`/`Secure`; no token appears in any URL; a copied URL opened in another browser prompts for login. | NFR-201 | E2E test |
| AC-05 | A user idle for 60 minutes is logged out; activity at minute 59 extends the session. | NFR-202 | Integration test (clock manipulation) |
| AC-06 | Dark mode preference set in one browser is active after logging in from a different browser. | FR-176, FR-177 | E2E test |
| AC-07 | Decommissioning as "Sold" requires buyer contact info and computes gain/loss against the book value frozen as of the sale date. | FR-152, FR-155 | API + integration test |
| AC-08 | ZAP baseline scan, Semgrep, Trivy, and gitleaks all pass with zero unaddressed HIGH/CRITICAL findings before any image reaches ECR. | CI-405, NFR-200, NFR-204 | Pipeline evidence |
| AC-09 | The infrastructure pipeline does not start when the application pipeline fails. | CI-410 | Pipeline evidence |
| AC-10 | RDS is unreachable from the internet and from the ALB security group; only the app security group can connect on 5432 over TLS. | INF-304, INF-305, NFR-203, NFR-205 | Pipeline evidence + inspection |
| AC-11 | An asset saved with warranty type `None` has no warranty dates and never generates a warranty-expiration notification; a non-`None` warranty without dates is rejected. | FR-110, FR-141 | API + integration test |
| AC-12 | Changing the lifecycle duration setting (e.g., 36 → 24 months) shifts lifecycle end dates, lifecycle notifications, and depreciation in reports for non-decommissioned assets, while frozen book values on existing decommission records are unchanged. | FR-180 #5, FR-111, FR-140, FR-155 | Integration test |
| AC-13 *(new in v1.6)* | With a category schedule on Laptops (e.g., 48 months / 10% residual) and an asset-level schedule on one laptop, the asset-level schedule wins on that asset, the category schedule applies to other laptops, non-laptop assets use the global defaults; a bulk apply to a mixed selection updates every non-decommissioned asset and reports skipped ones; deleting an assigned schedule is rejected; frozen book values are unchanged throughout; lifecycle end dates and notifications are unaffected by any schedule assignment. | FR-112, FR-111, FR-140, FR-155, FR-180 #7 | API + integration test |
| AC-14 *(new in v1.6)* | The depreciation schedule report returns projected values at 3/6/12/18/24/36-month horizons that match hand-computed FR-111 results for at least one asset on each parameter source (asset schedule, category schedule, global fallback), including an asset that reaches its residual floor mid-horizon; per-category subtotals and the grand total equal the sum of their rows; decommissioned assets are excluded. | FR-135 #4, FR-112, FR-111 | Integration test |

---

## 15. Decisions (formerly Open Questions)

The v1.0 open questions are closed as follows. Each decision is normative; the affected requirements were updated in place in this revision. Reversing any decision requires a change request against this baseline.

**DEC-01 — Lifecycle duration is a single global setting in v1.** Per-category lifecycle durations are out of scope for v1 (backlog candidate). FR-140/FR-180 #5 reference the one global setting, default 36 months. *(Closes Q1.)*

**DEC-02 — Depreciation is straight-line to a configurable global residual value, default $0.00.** The residual value is an App Admin setting (FR-180 #5) so a future finance-mandated change is configuration, not code. The $0 default is the confirmed v1 accounting treatment; if finance sign-off (Design open item 4) changes it, only the setting changes. *(Closes Q2.)*

**DEC-03 — Email is sent directly through AWS SES** using a company-owned sending identity (subdomain of the application domain) configured during environment stand-up; no corporate mail relay is used in v1. If IT later mandates a relay, that is a change request. *(Closes Q3.)*

**DEC-04 — The "Assigned to" list comes solely from the Google Workspace directory import (FR-170).** Microsoft SSO sign-in accounts are authentication identities only and are not matched into or merged with the assignment list. *(Closes Q4.)*

**DEC-05 — The backend stack is Node.js LTS + NestJS + Prisma** *(amended v1.7: versions now track TEC-003 — Node.js 24 LTS, NestJS 11, Prisma 7)*, as committed in Design Document v1.0 §2. The v1.0 "Node or Python" option and all Python-specific alternatives are removed from §2. *(Closes the §2 technology ambiguity.)*

**DEC-06 — Single relational engine: PostgreSQL on RDS** *(new in v1.4; amended v1.7: major version tracks TEC-003, currently PostgreSQL 18)*. The v1.3 change request (JSON-document storage with DynamoDB as the default engine and a dual-engine repository layer) is reversed after cost review. Rationale: the domain is predominantly relational — eight filtered, sorted, aggregated reports; dashboard rollups; transactional decommissioning with frozen book values; constraint-enforced uniqueness and dedupe — and the dual-engine data layer added an estimated 10–15 engineer-days plus a permanent duplicated-testing burden. Data is stored in normalized per-entity tables per Design §5, with JSONB used only for category-specific asset specs (D§5.2). **MySQL was considered and rejected:** Prisma supports it, but the design depends on PostgreSQL-specific features (CITEXT, partial/expression indexes, advisory locks for job coordination, `ON CONFLICT` dedupe semantics, the Postgres-backed session store), and a second relational engine would recreate the dual-engine cost without benefit at this scale. Retained from v1.3: files exclusively in S3 (FR-184 #2), the wizard's Object-storage step, and consent-based schema initialization in the wizard's Database step (FR-184 #3). Reversing this decision requires a change request. *(Closes the v1.3 storage question.)*

**DEC-07 — Depreciation schedules govern valuation only; lifecycle stays global** *(new in v1.6)*. FR-112 schedules parameterize the depreciated-value computation (FR-111, reports, dashboards, book-value freezes) but do **not** alter lifecycle completion (FR-140) or notification timing — those remain driven by the single global lifecycle duration per DEC-01. Rationale: valuation useful life is a finance concern that legitimately differs by asset class; operational refresh cadence is a fleet-policy concern the business manages as one number, and making the FR-140 clock schedule-dependent would silently change notification behavior whenever finance retunes a schedule. If per-category *lifecycle* durations are later required, that is a separate change request against DEC-01. Straight-line remains the only depreciation method in v1 (extending DEC-02: the schedule object carries a method field so additional methods are additive, not structural).

---

## 16. Changelog — v1.0 → v1.1

### P0 conflict resolutions

1. **Notification action roles (FR-144 vs. FR-165).** v1.0 FR-144 granted acknowledge/clear to "Users" while the FR-165 matrix denied both to View Only. Resolved: FR-144 now names HR Admin and App Admin; FR-165 is declared the authoritative capability matrix; FR-130's dashboard panel is explicitly read-only for View Only.
2. **Fixed vs. configurable lifecycle (FR-111/FR-140/FR-135 #4, #6 vs. FR-180 #5).** v1.0 hard-coded 36 months / "3-year" in four places while FR-180 #5 made the duration editable. Resolved: the global setting is authoritative (default 36); FR-111's formula, FR-140, and FR-135 #4/#6 are parameterized. Notification intervals (FR-142) received the same treatment (configurable, defaults 6/3/2/1/0). DEC-01 fixes the setting as global-only for v1. New AC-12 verifies the behavior.
3. **Warranty type `None` vs. required warranty dates (FR-110).** v1.0 required warranty start/end unconditionally while offering type `None`. Resolved: dates are required unless type is `None`, in which case they are omitted and FR-141 generates no warranty notifications for the asset. New AC-11 verifies both directions.
4. **Decommission book-value math (FR-150 vs. FR-155).** v1.0 said depreciation is "finalized" at decommission time but gain/loss uses "book value at sale date," leaving the valuation date ambiguous when they differ. Resolved: book value is computed as of the entered sale/disposal date and frozen on the decommission record at decommission time; audited date corrections re-freeze it. Disposed assets now report written-off book value and disposal cost as separate figures. AC-07 rewritten accordingly. **Design impact:** the comment on `book_value_at_decommission` in Design D§5.1 ("frozen at time of action") updated to "computed as of sale/disposal date, frozen at decommission time" — applied in Design v1.1.

### Technology prescription (§2)

- Retitled from "Technology Stack (Recommended)" to "Technology Constraints and Committed Stack"; every row classified as Constraint or Decided; the Node-or-Python option resolved to Node/NestJS/Prisma per Design v1.0 (DEC-05); Python-specific alternatives removed; IDs TEC-001/TEC-002 assigned.

### Metadata and traceability

- Every requirement now carries **Priority** and **Verify** metadata, with a **Design** cross-reference where a specific mapping exists.
- §12.1 pipeline stages, previously unnumbered (design and task documents could only cite "CI §12.1"), assigned **CI-405**.
- §14 acceptance criteria assigned IDs **AC-01…AC-12** and mapped to the requirement IDs they verify, with methods. AC-02 pinned to default settings; AC-03 reworded from "exactly at the marks" to first-evaluation-at-or-after semantics, matching FR-142's daily evaluation and catch-up behavior.
- §13 explicitly marked **informative**, with Design §5 declared the authoritative schema (v1.0 mixed a normative-looking data model into the requirements; the `asset_specs` row also contradicted the design's JSONB approach — now annotated).
- §15 converted from open questions to closed decisions **DEC-01…DEC-05**.

### New requirements

- **FR-105** — status/assignment consistency rules (the v1.0 `Assigned` status and nullable "Assigned to" field had no defined invariant).
- **FR-156** *(Should)* — write-off decommission path for `Lost/Stolen` assets, which previously had no route out of active totals (FR-151 offered only Sold/Disposed, both inapplicable).
- **NFR-207** — data privacy and retention: buyer PII access restriction and 7-year decommission retention, employee-record retention, attachment purge window, and a no-data-to-AI-providers guarantee.
- **NFR-223** — operational readiness: runbook, admin guide, zero-downtime deploys with automatic rollback.
- **NFR-224** *(Should)* — maintenance cadence: Dependabot flow, weekly ClamAV definition rebuild, weekly scheduled scans, one-week HIGH/CRITICAL triage.

### Clarifications (non-conflict)

- FR-101: the "Assigned to" row's cross-reference corrected from FR-160 (SSO) to FR-170 (Workspace import).
- FR-102: deactivated manufacturers hidden from new assets, retained on existing ones (matches design/tasks).
- FR-110: purchase price ≥ 0; purchase date not in the future; warranty end ≥ start (previously only in the design DDL).
- FR-141: decommissioned assets generate no new notifications.
- FR-143: bell count defined as open notifications; email digest semantics stated; email opt-in effective only for admin roles (View Only users never receive notification email), aligning FR-176 with FR-143.
- FR-152/FR-153: sale price ≥ 0; disposal cost ≥ 0 and may be 0.00; buyer contact flagged as personal data (NFR-207).
- FR-135 #5: warranty report lists `None`-type assets separately.
- FR-145: dedupe must be a uniqueness constraint, not application logic alone.
- FR-161: deactivated users rejected at sign-in (was only in the design).
- FR-171: sync-failure surfacing and 3-consecutive-day alert threshold promoted from the design into the requirement.
- NFR-214: "at expected load" made measurable (p95 at the ALB, 3–5 concurrent users).
- Out-of-scope list: CSV bulk import added (per task P10-06).

---

## 17. Changelog — v1.1 → v1.2

Stakeholder-requested additions (2026-07-16) covering application error handling and logging. Audit logging was reviewed and found already covered by NFR-206 (append-only audit log with actor, timestamp, source IP, 1-year retention); it is unchanged in this revision.

### New requirements

- **NFR-215 — Application error handling.** Promotes the RFC 7807 problem-details contract from Design D§4.2 into a requirement; adds stable error `type` values distinguishing business errors from faults, route-level frontend error boundaries with retry and `traceId` display, server-side reporting of unhandled frontend exceptions, form-input preservation on failed mutations, and non-fatal handling of degraded dependencies.
- **NFR-225 — Application event, warning, and exception logging.** Specifies log content on top of NFR-222's shipping/alarm rules: severity levels with per-environment configuration, unhandled-exception capture with stack traces correlated to the client-facing `traceId`, warning coverage for degraded conditions and rejected sign-ins, per-job outcome/duration logging, mandatory entry fields, logging-layer redaction of secrets and PII (NFR-207), and an application error-rate metric and alarm.
- **NFR-226 — Performance logging and metrics.** Per-request latency/status/route logging, app-level p50/p95/p99 CloudWatch metrics on the NFR-222 dashboard, configurable slow-request (1 s) and slow-query (500 ms) warning thresholds, and job-duration tracking — making NFR-214 continuously observable rather than acceptance-time only.
- **FR-182 — External logging destination.** New System Settings "Logging" section (App Admin only): destination type `None`/`SMB`/`S3` with credential dialogs (write-only, stored in Secrets Manager, "Test connection" action), automatic creation of the destination folder structure, a local CloudWatch retention setting (default 90 days, application log group only) when no destination is configured, and an explicit note that SMB network reachability from the private app subnets is an infrastructure prerequisite.
- **NFR-227 — Log rotation and export.** Daily advisory-locked job exporting the previous UTC day's application and audit log events from CloudWatch to the FR-182 destination as compressed NDJSON, with catch-up for missed days, name-based idempotence, failure surfacing plus a 3-consecutive-failure alarm, server-side encryption on S3 writes, and audit-retention obligations (NFR-206/NFR-207) extended to exported copies. CloudWatch remains the live log transport in all cases (the container filesystem is read-only).
- **FR-183 — First-run setup workflow.** Guided setup UI covering all configuration requiring user input: setup mode on fresh deployments; pre-authentication access via a one-time, expiring, rate-limited setup token; required steps — environment check, logging destination (CloudWatch default with dynamic log-group provisioning, S3 with credential reuse, or SMB), and **SSO establishment**, where the administrator must configure at least one of Google or Microsoft via a dedicated provider-specific setup page (step-by-step provider-console instructions with copyable redirect URL/origin, provider-appropriate credential fields, and a live "Validate sign-in" action), then sign in through a validated provider to become the first App Admin; deferrable steps (Workspace sync, SES, AI keys) with System Settings banners; per-section re-run for App Admins; full compliance with the existing secret-handling and audit rules.
- **FR-180 #6 — Identity Providers settings section.** The wizard-established OIDC configuration becomes editable in System Settings (enable/disable per provider with at least one always enabled and validated, credentials write-only, same instructions and validation action as the wizard).

### Resolution notes

- The FR-182 #5 90-day retention default applies to the **application** log group only. The audit log group keeps NFR-206's fixed 1-year retention, and the append-only `audit_log` table is unaffected — so the new setting cannot shorten audit-event availability below the NFR-206 floor.
- **First-App-Admin bootstrap (FR-183 #2 vs. FR-161/FR-160).** v1.1 had no path to the first App Admin (first sign-ins get View Only; elevation requires an existing App Admin — previously handled informally at data-load time, P10-06), and since SSO is now configured *inside* the wizard, requiring SSO login to reach the wizard would be circular. Resolved: during setup mode the wizard is reachable pre-authentication, gated by a one-time high-entropy setup token (expiring, rate-limited, generated at deployment, stored in Secrets Manager, invalidated on completion); the administrator configures and validates an SSO provider within the wizard, signs in through it, and that account becomes App Admin on setup completion. FR-161 cites this as its sole exception. No local passwords are introduced (FR-160 holds — the token gates the wizard, it is not a login credential).
- **Dynamic CloudWatch provisioning vs. IaC-managed log groups (FR-183 vs. P1-10/D§18).** Terraform creates log groups in the observability module; the setup wizard's "Default Logging" step must be idempotent — verify-or-create, never fail on pre-existing groups, and apply retention via the application only to the application log group (audit group retention stays IaC/NFR-206-controlled).

### Impact on other baselines

- **Design v1.1:** D§4.2 (error format) and D§18 (observability) already implement most of NFR-215/225; D§18 needs the app-level latency metrics, slow-request/slow-query thresholds, error-rate alarm, the client-error reporting endpoint, and the log-export job added. D§13 (settings/secrets) gains the logging destination configuration, its Secrets Manager entries, and the setup-token mechanism; D§7 (auth) gains the setup-mode bootstrap flow and runtime-configurable OIDC clients (v1.1 assumed OIDC client secrets provisioned at deployment; they are now written by the wizard/FR-180 #6, and the OIDC client must reload configuration without a task restart); frontend error boundaries extend D§11, and the setup wizard with its per-provider instruction pages is a new D§11 surface. An SMB client library must be selected (pure-JS, compatible with the distroless runtime). The FR-183 CloudWatch step requires `logs:CreateLogGroup`/`PutRetentionPolicy` added to the task role (D§16), scoped to the app's log-group prefix.
- **Tasks v1.1:** P0-07 (error format, logging, tracing) absorbs the NFR-215 #1/#2 and NFR-225 scope; NFR-226 metrics extend P0-07 and P1-10 (observability module); frontend error boundaries and client-error reporting extend P0-03/P3-05; FR-182/NFR-227 add scope to P8-04 (settings — integrations) and a new export-job task in Phase 8; FR-183 adds a setup-wizard task in Phase 8 (UI + setup mode + token bootstrap + provider setup pages) with touchpoints in P3-02/P3-03 (OIDC configuration moves from deployment-time to wizard/settings-driven) and P10-02/P10-06 (prod stand-up and initial role assignment simplify — the wizard replaces the informal first-admin step and the manual "configure prod OIDC clients" item). The Microsoft Entra tenant-ID external blocker (Design open item 1) narrows: the tenant ID becomes wizard input, so only the guest-account policy decision remains pre-launch. Estimated impact ≤ 10 days total for the v1.2 additions.

---

## 18. Changelog — v1.2 → v1.3

Stakeholder change request (2026-07-16) altering the data-storage architecture. This revision supersedes a former **Constraint** row of TEC-002 and therefore carries design impact well beyond additive scope; the affected baselines must be rebased before the impacted phases start.

### Changed requirements

- **TEC-002** — the Database row changes from the constraint "PostgreSQL 16 on AWS RDS" to **selected at installation: AWS DynamoDB (default) or PostgreSQL 16 on RDS**, with all entity data stored as JSON documents in separate per-entity tables. The ORM row splits: Prisma 5 for the PostgreSQL option, AWS SDK v3 DynamoDB Document Client for the DynamoDB option, both behind a common repository interface.
- **FR-180 #2** — the Database settings section becomes engine-conditional (PostgreSQL connection fields or DynamoDB region/prefix/capacity/credentials).
- **FR-183** — two new required wizard steps: **Database** (engine selection, configuration, "Test connection", and consent-based automatic deployment when the storage is absent) and **Object storage — S3** (identify an existing bucket or authorize automatic creation with INF-307 controls applied). Setup-state persistence is deferred until the Database step completes.
- **INF-304** — applies only when PostgreSQL is selected; DynamoDB equivalents noted (KMS encryption, PITR, IAM-restricted access).
- **§13** — annotated: entities are JSON documents in per-entity tables on either engine.

### New requirements

- **FR-184 — Data storage model and database selection.** JSON-document storage in separate per-entity tables on both engines; files (images, PDFs, documents, receipts, certificates) exclusively in S3 with only metadata documents in the database; engine selection at installation (DynamoDB default); consent-based automatic provisioning (DynamoDB tables/indexes/PITR created by the app; PostgreSQL schema/tables on an existing instance — the RDS instance itself stays an IaC action); engine-independent invariants (uniqueness, dedupe, atomicity, append-only audit) enforced behind a common repository interface with a shared contract test suite; engine choice fixed post-setup, migration out of scope.

### Resolution notes

- **DEC-05 partially superseded.** The backend stack (Node 20 / NestJS 10) stands; the "Prisma 5" element of DEC-05 now applies to the PostgreSQL path only.
- **Constraint mechanics preserved on both engines.** Requirements that assumed PostgreSQL mechanisms remain normative but their enforcement is engine-mapped by FR-184 #5: FR-145's "uniqueness constraint, not application logic alone" is satisfied by DynamoDB condition-expression writes (engine-level, not application-level); NFR-206's append-only audit log is enforced by IAM deny on DynamoDB; FR-110/FR-105 DB CHECK backstops exist only on PostgreSQL — on DynamoDB the zod validation layer is the sole enforcement point, making its test coverage load-bearing.
- **Sessions and locks are engine-dependent.** The v1.1 design's Postgres-backed sessions (`connect-pg-simple`) and advisory-lock job coordination apply to the PostgreSQL path; the DynamoDB path requires a DynamoDB session store and a lock-item (conditional-write with TTL) coordination mechanism.

### Impact on other baselines

- **Design v1.1:** D§5 (schema) requires rework to JSON-document tables and a dual-engine repository layer; D§5.3's SQL depreciation expression is PostgreSQL-only — reports and dashboards on DynamoDB compute aggregations in the application layer, which materially changes D§6 (report queries), and the eight FR-135 reports' filter/sort/aggregation behavior must be re-designed for the DynamoDB path (likely per-entity scans with application-side aggregation at this data volume). D§7.2 sessions, D§10's `ON CONFLICT` dedupe, and the advisory-lock pattern all need DynamoDB equivalents. D§15/D§16: DynamoDB tables, VPC endpoint, and task-role policies (including `dynamodb:CreateTable` etc. for FR-184 #4, scoped to the app's table prefix) when DynamoDB is selected.
- **Tasks v1.1:** P4-01 (schema migration) splits into per-engine data-layer tasks plus the shared repository contract suite; P4-05 (depreciation SQL + parity tests) becomes the PostgreSQL variant plus an application-layer implementation used by the DynamoDB path; P7-01/P7-03 (dashboard/report queries) gain DynamoDB implementations; P3-01 (sessions) and all advisory-lock jobs (P5-03, P6-01, P8-03, NFR-227 export) gain engine-conditional coordination; P1-05 (RDS module) becomes conditional and a DynamoDB Terraform module is added. Rough estimate: **+10–15 engineer-days** beyond the ≤ 10 days already noted for v1.2, dominated by the dual-engine repository and report layers.

> **Note (v1.4):** this section is retained for the historical record only. The v1.3 storage change was reversed by DEC-06 before any implementation began; see §19. The dual-engine impacts above are void.

---

## 19. Changelog — v1.3 → v1.4

Stakeholder decision (2026-07-16) reversing the v1.3 storage change after cost review. No implementation had begun, so the reversal is documentation-only.

### Changed requirements

- **TEC-002** — the Database row is reinstated as the v1.1 **Constraint**: PostgreSQL 16 on AWS RDS, single engine, normalized relational schema. The ORM row is reinstated: Prisma 5 with versioned migrations. DEC-05 applies in full again.
- **FR-184** — revised from "data storage model and database selection" to "data storage model": normalized relational per-entity tables with typed columns and database-level constraints per Design §5; JSONB only for category-specific asset specs (D§5.2). Retained from v1.3: files exclusively in S3 with metadata-only rows in the database (#2), and consent-based schema initialization in the setup wizard (#3) — clarified to interact correctly with migrate-at-boot (D§15.3): on a standard deployment the step verifies the schema version; auto-initialization applies only when the administrator points at a fresh or out-of-date database. Engine selection and dual-engine invariant mapping are removed (#4: DynamoDB and MySQL out of scope).
- **FR-183** — the Database step becomes PostgreSQL configuration with "Test connection" and the FR-184 #3 consent flow; the Object-storage (S3) step is unchanged from v1.3.
- **FR-180 #2** — reverted to PostgreSQL-only connection fields (still first captured in the wizard).
- **INF-304** and the **§13** annotation — reverted to single-engine form.

### New decisions

- **DEC-06** — single relational engine (PostgreSQL 16 on RDS); JSON-document storage and DynamoDB withdrawn; MySQL considered and rejected (PostgreSQL-specific feature reliance: CITEXT, partial/expression indexes, advisory locks, `ON CONFLICT` semantics, Postgres-backed sessions; a second relational engine recreates the dual-engine cost without benefit at this scale).

### Impact on other baselines

- **Design v1.1:** §5 (relational schema), §5.3 (SQL depreciation), §7.2 (sessions), and §10 (`ON CONFLICT` dedupe) stand as designed — the v1.3 rework listed in §18 is cancelled. Remaining new design impact vs. v1.1 is the v1.2 list (§17) plus: the wizard's Database and Object-storage steps (D§11/D§13), schema-verify/consent-initialize logic alongside migrate-at-boot (D§15.3), and S3 bucket auto-creation permissions on the task role when the administrator chooses app-managed bucket creation (D§16, scoped like the CloudWatch provisioning grants).
- **Tasks v1.1:** the v1.3 task impacts are cancelled; P4-01, P4-05, P7-01/P7-03, P3-01, and P1-05 proceed as originally scoped. The setup-wizard task (Phase 8, from v1.2) grows to include the Database and Object-storage steps. Net v1.4 impact beyond the v1.2 estimate: **≈ 1–2 engineer-days**.

---

## 20. Changelog — v1.4 → v1.5

Stakeholder-requested extension of the first-run setup workflow (2026-07-16). Declared the final requirements change before the design and task baselines are rebased.

### Changed requirements

- **FR-183 #3** — new first wizard page, **"Let's Get Started"**: a prerequisites guide (RDS instance and credentials, Secrets Manager access, S3 bucket or creation permission, SSO console access, and — for deferrable integrations — Workspace super-admin access and an SES-verifiable domain), each with live detected status where checkable, plus the choice between **Guided setup** and **Automatic setup**.
- **FR-183 #7 (new)** — **Automatic setup mode**: temporary elevated AWS privileges (assumable role ARN or temporary credentials, write-only) let the installer perform every automatable action — schema init, bucket creation with INF-307 controls, log-group and logging provisioning, secret writes — pausing exactly once at the SSO step (provider-console actions are human-only), prompting for at least one of Google/Microsoft, then resuming automatically to completion. Temporary privileges: session-scoped, never persisted or logged, discarded and invalidated at completion or token expiry, all actions recorded in the setup action log and audit log. Deferrable integrations remain deferrable (they too need third-party console input).
- **FR-183 #8 (new)** — **"Congratulations — Setup is Complete!" page**, shown only after end-to-end self-verification (DB connectivity and schema version, object-storage probe, logging write, validated SSO sign-in): per-step report distinguishing installer vs. administrator actions, downloadable output log (also in the audit log), and a **generated least-privilege IAM role policy JSON** scoped to the exact ARNs created/configured during setup, with instructions to attach it to the task role and revoke the temporary setup privileges (NFR-205 alignment).

### Resolution notes

- **Temporary-privilege boundary.** The elevated credentials are a setup-time-only surface: FR-183 #7's handling rules (write-only entry, no persistence, no logging, discard-and-invalidate, full action audit) keep NFR-204 intact — no long-lived elevated credentials exist anywhere after setup, and the completion page's policy JSON is the mechanism for returning the runtime to least privilege.
- **Pause point is exactly one.** Only SSO requires mid-setup human action in automatic mode; Workspace/SES/AI need third-party input too but are deferrable by design (FR-183 #4), so they do not pause the flow.

### Impact on other baselines

- **Design v1.1:** the setup wizard design (new D§11/D§13 surface, from v1.2) gains the Let's Get Started page, the automatic-mode orchestrator (step executor + action log + pause/resume state machine), the self-verification suite behind the completion page, and the IAM-policy generator (template from D§16's task-role policy, populated with the run's actual ARNs). The temporary-privilege path needs an explicit security-review checklist entry (P10-01 scope).
- **Tasks v1.1:** the Phase 8 setup-wizard task grows again (automatic mode, completion page, policy generator — estimate **+2–3 engineer-days** beyond v1.4) and its E2E coverage extends to the automatic-mode pause/resume path. P10-02 (prod stand-up) simplifies further: automatic mode covers most of the manual configuration checklist; the runbook (P10-04) documents both modes and the temporary-privilege revocation step.

---

## 21. Changelog — v1.5 → v1.6

Stakeholder change request (2026-07-16) adding FinOps fundamentals: assignable depreciation schedules and horizon-based projected value reporting.

### New requirements

- **FR-112 — Depreciation schedules as assignable objects** (new §3.2a). Schedule objects (unique name, description, method — straight-line only in v1 with an extensible method field, useful life 1–120 months, residual as fixed USD or percentage of purchase price) managed by App Admins in System Settings; applicable to a single asset, to multiple assets via bulk update (HR/App Admin, decommissioned assets skipped and reported), or to an entire category with at most one schedule per category (App Admin). Effective-parameter precedence: asset schedule → category schedule → FR-180 #5 global defaults, with the source displayed on the asset detail view. Valuation-only semantics (DEC-07); immediate recompute for non-decommissioned assets with frozen book values untouched (FR-155); delete blocked while assigned (archive after unassignment); full audit including bulk counts (FR-181).

### Changed requirements

- **FR-111** — the depreciated-value parameters now resolve through the FR-112 effective schedule; the FR-180 #5 global settings remain the fallback. Lifecycle end date explicitly stays on the global lifecycle duration (DEC-01/DEC-07). Verification extended to all three parameter sources (AC-13).
- **FR-135 #4 — depreciation schedule report** — gains **projected asset values at fixed horizons of 3, 6, 12, 18, 24, and 36 months from the report run date**, computed per asset with its effective schedule's math (residual floor respected, decommissioned assets excluded), with per-category subtotals and grand totals per horizon, and the effective schedule name per row (AC-14).
- **FR-165** — role matrix row added: apply/clear depreciation schedules on assets (single or bulk) is an HR Admin + App Admin capability; schedule CRUD and category assignment remain App Admin (System Settings).
- **FR-180** — new **#7 Depreciation Schedules** settings section (schedule CRUD, per-category assignment, usage visibility); #5 cross-referenced as the fallback.
- **§13** — informative entity list gains `depreciation_schedules` with the per-category assignment and the per-asset assignment FK.

### New decisions and acceptance criteria

- **DEC-07** — schedules govern valuation only; lifecycle completion and notifications stay on the single global duration (DEC-01 intact). Straight-line remains the only v1 method.
- **AC-13** — precedence matrix (asset > category > global), bulk-apply behavior with skip reporting, delete-while-assigned rejection, frozen-value and lifecycle invariance.
- **AC-14** — horizon projections match hand-computed values for each parameter source including a residual-floor case; subtotals/grand totals consistent; decommissioned assets excluded.

### Resolution notes

- **DEC-01 not reopened.** DEC-01 ruled out per-category *lifecycle* durations; FR-112 introduces per-category *valuation* parameters. The two clocks are now explicitly separate (DEC-07): FR-140's lifecycle completion and FR-141/142 notifications never read schedule parameters.
- **AC-02 unaffected.** AC-02's expected values hold because they are stated for default settings with no schedules assigned; the global fallback reproduces prior behavior exactly, so v1.6 is backward-compatible for existing data (no schedules assigned = v1.5 semantics).
- **Freeze semantics extended, not changed.** FR-155's frozen-value rule is untouched; the freeze simply evaluates the effective schedule at decommission time, and schedule changes never re-price frozen records (mirrors the existing lifecycle-setting rule in AC-12).

### Impact on other baselines

- **Design v1.2:** D§5 gains a `depreciation_schedules` table, a one-per-category assignment (category-unique), and a nullable schedule FK on `assets`; D§5.3's SQL expression resolves `L`/`R` per asset via the precedence join (new D§5.5); D§6.2 gains schedule CRUD/assignment endpoints, a bulk-apply endpoint, and horizon parameters on the depreciation report; D§13 gains the settings section. Rebased as Design v1.3.
- **Tasks v1.2:** new Phase 4 task for the schedule schema/API/resolution logic; P4-05 boundary tests extend to schedule sources; P7-03 report work gains the horizon projections; P8-05 gains the settings section; bulk-update UI extends P4-06; P9-01 seed fixtures gain schedule cases. Estimated **+5–6 engineer-days**. Rebased as Tasks v1.3.

---

## 22. Changelog — v1.6 → v1.7

Stakeholder change request (2026-07-17): use the most recent stable version of every stack technology.

### New requirements

- **TEC-003 — Version-currency policy** (new, §2). The project pins to the most recent stable release of each stack component at development start: Node.js on the latest **LTS** line (not the odd-numbered Current line), PostgreSQL on the latest major version supported by Amazon RDS. Minor/patch updates are routine maintenance; major-version changes after the scaffold lands require a change request.

### Changed requirements

- **TEC-002** — versions modernized to the July 2026 baselines: **Node.js 24 LTS** (was 20 LTS), **NestJS 11** (was 10), **Prisma 7** with the pure-TypeScript engine and `@prisma/adapter-pg` driver adapter (was Prisma 5), **PostgreSQL 18 on RDS** (was 16; RDS supports 18.x as of 2026), **React 19** (was 18), **Tailwind CSS 4**, **zod 4**, Terraform floor raised to **≥ 1.12** (developed on 1.15.x; was ≥ 1.7). Recharts and TanStack Query v5 remain current.
- **FR-184 #1, §10 diagram, INF-304** — PostgreSQL references updated from 16 to 18.

### Amended decisions

- **DEC-05** — no longer hard-codes versions; the backend stack (Node.js LTS + NestJS + Prisma) now takes its versions from TEC-003. Substance unchanged.
- **DEC-06** — the single-relational-engine decision stands; the PostgreSQL major version now tracks TEC-003 (currently 18). All rationale (JSONB-only exception, MySQL/DynamoDB rejection) unchanged. Note: the PostgreSQL-specific features DEC-06 relies on (CITEXT, partial/expression indexes, advisory locks, `ON CONFLICT`) are all present and unchanged in 18; PostgreSQL 18 additionally offers native `uuidv7()`, which the design may adopt for new PK defaults.

### Non-changes

- No functional requirement, acceptance criterion, or notification/depreciation semantic changes. AC-01…AC-14 are unaffected.
- The historical changelogs (§16–§21) retain their original version references as written.

### Impact on other baselines

- **Design v1.3:** §2 technology table, §5.1 schema heading, §10 container hardening (build/runtime images → `node:24-alpine` / distroless `nodejs24`), §15.3 RDS spec, and §19 integration-suite Postgres version updated. Rebased as Design v1.4.
- **Tasks v1.3:** P0-02 (NestJS 11), P0-03 (React 19), P0-04 (`node:24-alpine`, Postgres 18 compose), P1-05 (RDS PostgreSQL 18) updated; estimates unchanged. Rebased as Tasks v1.4.
- **Test plan v1.1:** integration-suite container version reference updated to Postgres 18. Rebased as Test plan v1.2.

---

## 23. Changelog — v1.7 → v1.8

Stakeholder change request (2026-07-23): unified log directory with per-type folders, a required log path, and daily rotation into it.

### Changed requirements

- **FR-182 #2** — the SMB base path and S3 key prefix are renamed **log path** and become **required** (were optional): every external destination must name the single directory logs are sent to.
- **FR-182 #4** — destination folder structure superseded: `<log path>/<type>/<YYYY>/<MM>/` for `type` ∈ `audit`, `debug`, `info`, `warn`, `error` (was `<base>/asset-mgr/<environment>/application|audit/<YYYY>/<MM>/`). Application events file by pino level (`trace`→`debug`, `fatal`→`error`, unparseable→`info`); audit-group events file under `audit/`.
- **NFR-227 #2** — daily rotation exports per-type files `<type>/<YYYY>/<MM>/<type>-YYYY-MM-DD.ndjson.gz` into that structure (was two files, `application-…`/`audit-…`). Catch-up, idempotence, failure alarming (#3–#6) unchanged; every type file is written every day (empty when no events), preserving the name-based walk-back terminator.
- **FR-183 Logging step** — the wizard **requires the log path** for S3 (key prefix) and SMB (base directory) destinations before the step can be validated.

### Implementation notes (informative)

- Resolves the flagged log-group naming mismatch: the application now derives its CloudWatch group names (`<prefix>/app`, `<prefix>/audit`) from the deployment-injected `LOG_GROUP_PREFIX` (Terraform's `log_prefix`, canonical prod value `/ecs/asset-mgmt` per D§18), so provisioning, export, and the generated runtime IAM policy address the same group family the awslogs driver writes to. Locally the prefix falls back to `/asset-mgr/<env>`.

### Non-changes

- CloudWatch remains the always-on live transport (NFR-227 #1); the audit group's fixed 1-year retention and the application group's settings-driven retention (FR-182 #5) are unchanged; write-only credential handling (FR-182 #3) is unchanged.

### Impact on other baselines

- **Design v1.4:** §18 log-export job layout and group-name derivation updated. Rebased as Design v1.5.
- **Test plan v1.2:** FR-182/NFR-227 rows updated to the per-type evidence. Rebased as Test plan v1.3.
