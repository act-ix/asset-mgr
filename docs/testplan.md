# Asset Management Application — Test Plan & Traceability Matrix

**Document version:** 1.2
**Status:** Baseline for implementation
**Based on:** Requirements Document v1.7, Design Document v1.4, Task Breakdown v1.4
**Date:** 2026-07-17

**Revision summary (v1.1 → v1.2):** rebased on the v1.7/v1.4/v1.4 baselines (stack modernization, TEC-003). Integration suite container updated to Postgres 18 (§3); new TEC-003 traceability row (§5.1). No test-case or AC changes.

**Revision summary (v1.0 → v1.1):** rebased on the v1.6/v1.3/v1.3 baselines (FinOps). New rows: AC-13, AC-14 (§4) and FR-112 (§5.2); FR-111, FR-135, and FR-180 rows extended for schedule parameter sources, horizon projections, and the Depreciation Schedules settings section.
**Audience:** Development team, reviewers, release approver

---

## Table of Contents

- [1. Purpose and Scope](#1-purpose-and-scope)
- [2. How to Read and Maintain This Document](#2-how-to-read-and-maintain-this-document)
- [3. Suite Locations (planned repository layout)](#3-suite-locations-planned-repository-layout)
- [4. Acceptance Criteria Matrix (AC-01…AC-14)](#4-acceptance-criteria-matrix-ac-01ac-14)
- [5. Requirement Traceability Matrix](#5-requirement-traceability-matrix)
  - [5.1 Technology (TEC)](#51-technology-tec)
  - [5.2 Asset Management (FR-100…FR-123)](#52-asset-management-fr-100fr-123)
  - [5.3 Dashboards and Reporting (FR-130…FR-137)](#53-dashboards-and-reporting-fr-130fr-137)
  - [5.4 Notifications (FR-140…FR-145)](#54-notifications-fr-140fr-145)
  - [5.5 Decommissioning (FR-150…FR-156)](#55-decommissioning-fr-150fr-156)
  - [5.6 Identity, Access, Users (FR-160…FR-177)](#56-identity-access-users-fr-160fr-177)
  - [5.7 Settings, Logging Destinations, Setup, Storage (FR-180…FR-184)](#57-settings-logging-destinations-setup-storage-fr-180fr-184)
  - [5.8 Security NFRs (NFR-200…NFR-207)](#58-security-nfrs-nfr-200nfr-207)
  - [5.9 UX and Error-Handling NFRs (NFR-210…NFR-215)](#59-ux-and-error-handling-nfrs-nfr-210nfr-215)
  - [5.10 Reliability, Operations, Logging NFRs (NFR-220…NFR-227)](#510-reliability-operations-logging-nfrs-nfr-220nfr-227)
  - [5.11 Infrastructure and IaC (INF-300…INF-307, IAC-400…IAC-403)](#511-infrastructure-and-iac-inf-300inf-307-iac-400iac-403)
  - [5.12 CI/CD (CI-405…CI-412)](#512-cicd-ci-405ci-412)
- [6. Non-Automatable Verification (Inspection / Demonstration / Analysis)](#6-non-automatable-verification-inspection--demonstration--analysis)
- [7. M5 Release-Record Procedure (feeds P10-05)](#7-m5-release-record-procedure-feeds-p10-05)
- [8. Maintenance](#8-maintenance)

---

## 1. Purpose and Scope

This document provides the **inverse view** the other baselines do not: for every requirement and acceptance criterion, which concrete test (or evidence artifact) proves it, where that test lives, and its current status. It is the working checklist during Phase 9 and becomes the **evidence index for the M5 release record** (task P10-05).

**What this document deliberately does *not* repeat** (single source of truth elsewhere):

| Topic | Authoritative source |
|---|---|
| Test layer strategy, tooling, scope per layer | Design §19 |
| CI gating, required checks, coverage threshold (≥ 80% changed code) | Requirements CI-405, Design §17.1 |
| Test-suite build-out tasks and estimates | Tasks P9-01…P9-06 |
| Acceptance criteria definitions | Requirements §14 (AC-01…AC-14) |
| Per-requirement verification methods | Requirements `Verify:` metadata (mirrored here) |

## 2. How to Read and Maintain This Document

- **One row per requirement** (and one per acceptance criterion in §4). The `Test / evidence reference` column starts as `—` and is filled in by the PR that lands the covering test or produces the evidence. **A PR that claims to satisfy a requirement must update its row** — reviewers enforce this (it mirrors the Definition of Done rule that the reviewer, not the author, verifies acceptance criteria).
- **Status values:** `Planned` (no test yet) · `In progress` (partial coverage) · `Automated` (test exists and is green in CI) · `Evidence` (non-automatable; artifact attached/linked) · `Descoped` (Should-priority item explicitly dropped by stakeholder decision).
- `(S)` after a requirement ID marks **Should** priority — descope candidates; everything else is Must.
- **Verification methods** follow the requirements doc: `Unit`, `Integration`, `API` (incl. contract), `E2E` (Playwright), `Pipeline` (CI run history / plan assertions), `Inspection`, `Demonstration`, `Analysis`.
- Requirements verified by `Inspection`/`Demonstration`/`Analysis` can never reach `Automated`; their terminal state is `Evidence` (see §6).

## 3. Suite Locations (planned repository layout)

| Suite | Tooling | Planned location | Runs in |
|---|---|---|---|
| Backend unit | Jest | `app/src/**/*.spec.ts` | app-ci `unit` |
| Frontend unit | Vitest | `app/src/**/*.test.tsx` | app-ci `unit` |
| Integration | Jest + Postgres 18 container | `app/test/integration/` | app-ci `integration` |
| API / contract | Jest + generated OpenAPI spec | `app/test/contract/` | app-ci `integration` |
| E2E / regression | Playwright | `app/e2e/` | app-ci `e2e-dast` |
| Security scans | Semgrep, gitleaks, Trivy, ZAP | pipeline-defined | app-ci (per CI-405) |
| Infra plan tests | Terratest / `terraform test` | `infra/test/` | infra-cd `plan-tests` |
| Seed fixtures | deterministic seed script (P9-01) | `app/test/fixtures/` | all DB-backed suites |

## 4. Acceptance Criteria Matrix (AC-01…AC-14)

| AC | Verifies | Method | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| AC-01 | FR-165, FR-166 | API | Integration/contract · P9-02 | — | Planned |
| AC-02 | FR-111, FR-140, FR-141, FR-135 #6 | Integration + E2E | P9-02, P9-03 | — | Planned |
| AC-03 | FR-141…FR-145 | Integration | P6-01 tests · P9-02 | P6-01 (2026-07-22): generation-side coverage (per-interval marks, twice-run identical counts, missed-day catch-up, DB-constraint dedupe) in `notification-generation.integration.ts`. P6-02 (2026-07-22): digest + opt-out in `notification-digest.integration.ts`. P6-03 (2026-07-22): acknowledge/clear state machine in `notifications-api.integration.ts`. AC-03 fully covered | Done |
| AC-04 | NFR-201 | E2E | P9-03 | — | Planned |
| AC-05 | NFR-202 | Integration (clock) | P3-04 tests · P9-02 | P3-04 (2026-07-19): server-side 59/61-min integration tests. P3-05 (2026-07-19): `app/e2e/session-ux.e2e.ts` (browser clock: 55-min warning modal, "Stay signed in" extends via `/me`, 60-min timeout redirect, global 401 redirect) | Partial |
| AC-06 | FR-176, FR-177 | E2E | P9-03 | P3-09 (2026-07-19): server-side half — preference set via one agent returned to a second agent with a separate cookie jar (`me.integration.ts`). P8-06 (2026-07-22): UI half — theme change patches `/me/preferences`, applies immediately, mirrors to localStorage; stale mirror corrected to the server value after `/me` (`profile.e2e.ts`). Full cross-browser E2E against the compose stack lands P9-03 | Partial |
| AC-07 | FR-152, FR-155 | API + Integration | P8-01 tests · P9-02 | P8-01 (2026-07-22): SOLD without any buyer contact rejected; gain/loss basis frozen per FR-155 and re-frozen only on audited date correction (`decommissions.integration.ts`). E2E three-branch walkthrough lands P8-02/P9-03 | Partial |
| AC-08 | CI-405, NFR-200, NFR-204 | Pipeline | P0-06/P9-04 run history | app-ci run 29600977241 (green, trivial PR #1) · run 29600976610 (red — gitleaks caught planted key, PR #2); ZAP/full evidence completes at P9-04 | Partial (P0-06 done 2026-07-17) |
| AC-09 | CI-410 | Pipeline | P2-02 run history | infra-cd run 29626152708 skipped after failed app-ci run 29626116541 (gate job); green chain: app-ci 29626305355 → infra-cd 29626437529 (apply + smoke green) | Done (P2-02, 2026-07-17) |
| AC-10 | INF-304/305, NFR-203/205 | Pipeline + Inspection | P9-05 plan tests + review | — | Planned |
| AC-11 | FR-110, FR-141 | API + Integration | P4-04/P6-01 tests · P9-02 | P4-01 (2026-07-21): DB-level warranty-`NONE` CHECK (`core-schema.integration.ts`). P4-04 (2026-07-21): full API validation matrix (`assets.integration.ts`). P6-01 (2026-07-22): notification-skip half — `NONE` fixtures generate no warranty rows (`notification-generation.integration.ts`) | Done |
| AC-12 | FR-180 #5, FR-111, FR-140, FR-155 | Integration | P8-05 tests · P9-02 | P8-01 (2026-07-22): freeze-invariance half — frozen book value unchanged after lifecycle/residual settings changes (`decommissions.integration.ts`). P8-05 (2026-07-22): settings-shift half — lifecycle 36→24 through the real `PUT /settings/application` moves the depreciation schedule table (report runs to month 24, value 0.00) and the lifecycle notification event date (job catch-up generates purchase+24 mo), while a decommission frozen under 36/$0 is byte-identical after the change (`settings-application.integration.ts`) | Pass |
| AC-13 | FR-112, FR-111, FR-140, FR-155, FR-180 #7 | API + Integration | P4-09 tests · P9-02 (precedence matrix, bulk skip, archive guard, invariance) | P4-09 (2026-07-21): precedence matrix, bulk skip, archive guard, lifecycle invariance in `schedules.integration.ts`. P8-01 (2026-07-22): freeze invariance — frozen book values unchanged by later schedule/settings changes (`decommissions.integration.ts`). P6-01 (2026-07-22): notification invariance — lifecycle end always from the global setting regardless of schedules (`notification-generation.integration.ts`). P8-05 (2026-07-22): settings-section UI for assignment/archive (`settings.e2e.ts`) | Pass |
| AC-14 | FR-135 #4, FR-112, FR-111 | Integration | P7-03 tests · P9-02 (horizon values per parameter source; residual floor; subtotals) | P7-03 (2026-07-22): `app/test/integration/reports-api.integration.ts` — hand-computed horizon values verified for one asset per parameter source (global L=12/R=$200, category L=12/R=$100, asset-level L=24/R=$100), residual-floor case (asset fully floored at +36 across all sources), effective schedule name/source asserted per row, per-category subtotals and grand totals equal row sums per horizon. P9-02 re-verifies on the deterministic seed | Pass |

## 5. Requirement Traceability Matrix

### 5.1 Technology (TEC)

| Req | Method | AC | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| TEC-001 | Inspection | — | P10-01 (license review) | — | Planned |
| TEC-002 | Inspection | — | P10-01 (repo/infra review) | — | Planned |
| TEC-003 | Inspection | — | P10-01 (`package.json`, Dockerfile base images, Terraform constraints match the version baseline) | — | Planned |

### 5.2 Asset Management (FR-100…FR-123)

| Req | Method | AC | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| FR-100 | API | — | Contract · P4-04 | P4-04 (2026-07-21): `app/test/contract/assets.contract.ts` — OpenAPI (generated from the runtime zod schemas, `app/openapi.json`) declares all asset routes/params/status codes, no DELETE anywhere; live responses validate against documented schemas; artifact-currency check. CRUD behavior in `app/test/integration/assets.integration.ts` | Done |
| FR-101 | API | — | Contract · P4-04 (serial 409) | P4-01 (2026-07-21): `app/test/integration/core-schema.integration.ts` — serial UNIQUE and `AST-` sequence enforced at the DB level. P4-04 (2026-07-21): `app/test/integration/assets.integration.ts` — duplicate serial → friendly 409 `asset/duplicate-serial`; required-field validation (strict zod); `manufacturerOther` required iff manufacturer is Other; tag renders `AST-\d{6}` | Done |
| FR-102 | Integration | — | P4-02 (seed, deactivation) | P4-02 (2026-07-21): `app/test/integration/manufacturers.integration.ts` — full FR-102 seed present with category tags; dropdown filters by category ('Other' last); deactivation hides from dropdown, retains on existing asset, still manageable in settings; App Admin-only writes (View Only + HR 403); duplicate 409; strict param/body validation; create/update audited | Done |
| FR-103 | Unit | — | P4-03 (spec unions, per category) | P4-03 (2026-07-21): `app/src/assets/spec-schemas.spec.ts` — valid/minimal/invalid payloads per category; unknown and cross-category fields rejected (strict); IMEI required for phones (15-digit, `imei2` optional); OS/storage dropdowns per category; MAC/battery/cores bounds; discriminated-union routing | Done |
| FR-104 | E2E | — | P4-07 · P9-03 | P4-07 (2026-07-21): `app/e2e/asset-form.e2e.ts` — multi-step create flow (Details → Specs → Purchase & Warranty → Attachments placeholder) submits valid payloads for all four categories; category switch swaps spec fields without losing common-field input; edit flow loads record and PATCHes; inline validation blocks step progress and marks fields; unsaved-changes warning with discard. Manufacturer "Other" free-text and dynamic spec fields exercised. Broader UI coverage lands P9-03 | In progress (P9-03 remaining) |
| FR-105 | Integration | — | P4-04 (each transition rule) | P4-04 (2026-07-21): `app/test/integration/assets.integration.ts` — D§5.4 matrix row by row: assign-on-IN_STOCK → ASSIGNED, clear-on-ASSIGNED → IN_STOCK, IN_REPAIR/LOST_STOLEN keep status through (un)assign, direct DECOMMISSIONED writes rejected (create + update), assignment to decommissioned 409, inconsistent explicit combos 409, decommissioned otherwise read-only 403, inactive assignee rejected (FR-172) | Done |
| FR-110 | API | AC-11 | P4-04 (warranty `None` matrix) | P4-01 (2026-07-21): DB CHECK level in `core-schema.integration.ts`. P4-04 (2026-07-21): API level in `assets.integration.ts` — `None` accepted without dates / rejected with dates (structural: strict union branch has no date keys), other types rejected without end date, start defaults to purchase date, end ≥ start after defaulting, future purchase date rejected | Done |
| FR-111 | Unit | AC-02, AC-12, AC-13 | P4-05 (boundaries per parameter source, SQL/TS parity table) | P4-05 (2026-07-21): `app/src/depreciation/depreciation.spec.ts` — months 0/L−1/L/L+1 for default (36/$0) and changed L, fixed + percent residuals (converted per asset price), rounding, age() month edges, DEC-07 lifecycle dates. `app/test/integration/depreciation-parity.integration.ts` — 500-case seeded property table: ROUND(D§5.3 SQL, 2) ≡ TS mirror across L∈{1..120}, both residual types, month-end dates, horizon compute dates; lifecycle-end parity. P4-09 (2026-07-21): D§5.5 resolution join wired into the asset detail (`computed` block); API-level value checks against the TS mirror in `schedules.integration.ts` | Done |
| FR-112 | API + Integration | AC-13 | P4-09 (CRUD bounds; single/bulk/category assignment; precedence; archive guard; freeze + lifecycle invariance) | P4-09 (2026-07-21): `app/test/integration/schedules.integration.ts` — CRUD with FR-112 bounds (life 1–120, percent ≤ 100, boundary values accepted), duplicate-name 409, RBAC (reads all roles, writes App Admin; bulk HR+App Admin), archive blocked while category/asset references exist and unblocked after clearing, archived schedules rejected on all three assignment paths, one-per-category upsert + clear, bulk apply skips decommissioned with per-asset outcomes + all-or-nothing on unknown IDs, D§5.5 precedence walk (global → category → asset → cleared) with values checked against the P4-05 TS mirror, DEC-07 lifecycle invariance, FR-112 #4 recompute-on-read. Freeze invariance (FR-155 half of AC-13) lands P8-02. P4-06 (2026-07-21): bulk-selection UI slice in `app/e2e/asset-list.e2e.ts` — mixed selection surfaces applied vs skipped-decommissioned counts. P4-08 (2026-07-21): FR-112 #3 UI slice in `app/e2e/asset-detail.e2e.ts` — detail page shows effective schedule name + source (asset/category/global); source and computed value update when an override is set and cleared; override control absent for View Only | Done (freeze invariance → P8-02) |
| FR-120 | API | — | P5-01 (role rejection) | P5-01 (2026-07-21): `app/test/integration/attachments.integration.ts` — upload permitted for HR Admin, 403 for View Only; metadata reads open to every role. P5-05 (2026-07-22): UI slice in `app/e2e/attachments.e2e.ts` — upload→scan→download happy path (scan stubbed per AC), client-side type rejection, confirm-guarded delete, grid/thumbnail view, View Only sees files + download but no dropzone/delete, infected shows red badge with download disabled | Done |
| FR-121 | API | — | P5-01 (26 MB, 21st file, bad type) | P5-01 (2026-07-21): same suite — 26 MB intent rejected 400 before presigning (no row written), exact 25 MB boundary accepted, disallowed type → `attachment/type-not-allowed`, 21st attachment → 409 `attachment/limit-exceeded` (count race-proofed by parent-row lock); DB CHECK backstop asserted | Done |
| FR-122 | Integration | — | P5-04 (presign expiry, key format) | P5-01 (2026-07-21): same suite — presigned PUT carries `X-Amz-Expires=300` with content-type/length as signed headers; key is `attachments/{asset_id}/{uuid}` (never filename-derived) and matches the DB row. P5-04 (2026-07-22): download URLs presigned 300 s with `attachment; filename=` disposition (`attachments.integration.ts`); live dev evidence — presigned GET returned 200 at t=0 and 403 `AccessDenied` at t+6 min 10 s (probe object cleaned up per pre-approval) | Done |
| FR-123 | Integration | — | P5-02/P5-03 (EICAR, magic bytes) | P5-02 (2026-07-22): live dev evidence — EICAR upload moved to `quarantine/` tagged `scan=infected`, PNG-bytes-declared-PDF quarantined `scan=failed`, clean PDF tagged `scan=clean` in place (originals removed for both bad cases; test objects cleaned up per pre-approval). Magic-byte matrix: `lambda/clamav-scanner/src/magic.spec.ts` (13 unit tests, all 8 FR-121 types + mismatches); EICAR gate baked into every image build (scanner-image.yml smoke step). P5-03 (2026-07-22): `app/test/integration/scan-sweep.integration.ts` — PENDING→INFECTED/CLEAN/FAILED within one sweep run (AC), untagged rows stay PENDING and resolve on a later sweep, idempotent re-run, actorless audit rows; advisory-lock/guard unit coverage in `app/src/jobs/scan-sweep.job.spec.ts`. P5-04 (2026-07-22): `attachments.integration.ts` — download-url returns 409 `attachment/not-clean` for PENDING, INFECTED, and FAILED; only CLEAN presigns | Done |

### 5.3 Dashboards and Reporting (FR-130…FR-137)

| Req | Method | AC | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| FR-130 | E2E | — | P7-02 · P9-03 (View Only read-only panel) | P6-04 (2026-07-22): notification slice — header bell with OPEN count + landing-page panel (`app/e2e/notifications.e2e.ts`): acknowledge and bulk clear via UI, bell count updates without reload, View Only panel is read-only, App Admin cleared-audit tab. P7-01 (2026-07-22): summary aggregate API (totals, per-category, status breakdown, inactive-assignee flags) integration-tested against hand-computed values (`app/test/integration/dashboard.integration.ts`). P7-02 (2026-07-22): full dashboard UI (`app/e2e/dashboard.e2e.ts`) — summary cards, four Recharts visualizations, status chips, FR-171 warning card, panel embedded. Remaining: P9-03 seed-fixture render pass | Partial |
| FR-131 | Integration | — | P7-01 (series vs. fixtures) | P7-01 (2026-07-22): `app/test/integration/dashboard.integration.ts` — all four chart series (value-over-time, category donut, age histogram, 6-month expiration timeline) asserted against hand-computed values on a pinned schedule (L=24, R=$100); decommissioned exclusion; residual floor; lifecycle timeline uses global setting not schedule L (DEC-07) | Pass |
| FR-132 (S) | E2E | — | P7-02 (tile → filtered list) | P7-02 (2026-07-22): `app/e2e/dashboard.e2e.ts` — category card navigates to `/assets?category=…` with the filter applied (URL, list request params, and filter control all asserted); status chips likewise | Pass |
| FR-135 | Integration + API | AC-14 | P7-03 (8 reports vs. fixtures; filter whitelist; horizon projections per parameter source) | P7-03 (2026-07-22): `app/test/integration/reports-api.integration.ts` — all 8 reports validated against hand-computed fixtures: depreciation horizons (+3/6/12/18/24/36) for global/category/asset parameter sources with schedule name+source per row, residual floor, decommissioned exclusion, per-category subtotals + grand totals cross-checked against row sums; per-asset monthly table (FR-135 #4); warranty report buckets with `None` listed separately (FR-135 #5); value/age/inventory/lifecycle/assignment vs. fixtures; decommission gain/loss columns (FR-155/156); `?format=csv` streaming export with correct headers; unknown query params and off-whitelist sorts rejected 400 | Pass |
| FR-136 (S) | Demonstration | — | P10-05 walkthrough | P7-04 (2026-07-22): every report page renders one Recharts visualization alongside the table (`app/e2e/reports.e2e.ts` asserts the chart SVG mounts); reviewer walkthrough of all eight remains P10-05 | Partial |
| FR-137 (S) | E2E | — | P7-04 · P9-03 (URL state) | P4-06 (2026-07-21): asset-list slice in `app/e2e/asset-list.e2e.ts` — filter state serializes to URL params and survives navigate-away-and-back; `web/src/features/assets/list-params.spec.ts` covers the round-trip, default omission, and invalid-value fallback. P7-04 (2026-07-22): report pages in `app/e2e/reports.e2e.ts` — filter + sort state in URL params survives navigate-away-and-back (URL, control value, and aria-sort all restored) | Pass |

### 5.4 Notifications (FR-140…FR-145)

| Req | Method | AC | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| FR-140 | Integration | AC-12 | P6-01 (setting shifts dates) | P6-01 (2026-07-22): `app/test/integration/notification-generation.integration.ts` — lifecycle end always `purchase_date + lifecycle_months` from app_settings (DEC-01); changing 36→24 makes a previously-quiet asset generate the full catch-up set (AC-12 notification slice); 35/36/37-month purchase boundaries. P8-05 (2026-07-22): report-side AC-12 slice — lifecycle change via the settings API shifts the depreciation schedule report and job-generated event dates (`settings-application.integration.ts`) | Done |
| FR-141 | Integration | AC-11 | P6-01 (`None` + decommissioned excluded) | P6-01 (2026-07-22): same suite — warranty-`NONE` fixtures produce zero warranty rows across every scenario (AC-11 notification half, closing the P4 partial); decommissioned asset with long-expired warranty generates nothing | Done |
| FR-142 | Integration | AC-03 | P6-01 (intervals, twice-run, missed day) | P6-01 (2026-07-22): same suite — fixture per interval boundary (mark exactly today, mark yesterday = missed-day catch-up, M3/M2/M1 stacks, fully-expired backdated entry gets all five at once, future-marked asset gets none); `notification_intervals` setting narrows generation ([1,0] → exactly 2 rows); off-vocabulary offsets skipped with warning (unit) | Done |
| FR-143 | Integration | AC-03 | P6-02 (digest, opt-out) | P6-02 (2026-07-22): `app/test/integration/notification-digest.integration.ts` — one digest per opted-in active HR/App Admin per run; opted-out admin and opted-in View Only receive nothing (role filter beats toggle, FR-165); body renders asset tag, event type, event date (AC); `email_sent_at` stamped so re-runs email nothing. Digest rendering unit-tested (`digest.spec.ts`). SES stubbed at the `EmailService` seam; live path proven by verified `avroassets.com` identity + smoke sends to simulator and `act9llc@gmail.com` (2026-07-22). In-app half: P6-04 (2026-07-22) — bell with OPEN count in the header, landing-page panel (OPEN + ACKNOWLEDGED), Playwright coverage in `app/e2e/notifications.e2e.ts` | Done |
| FR-144 | API | AC-03 | P6-03 (role rejection, actor/timestamp) | P6-03 (2026-07-22): `app/test/integration/notifications-api.integration.ts` — acknowledge records actor + timestamp (response and audit row); clear from OPEN and ACKNOWLEDGED; CLEARED is terminal (409 `notification/invalid-transition` on re-acknowledge/re-clear); bulk clear-acknowledged touches only ACKNOWLEDGED rows and is idempotent; View Only lists but gets 403 on all three actions (FR-165 matrix); `status=CLEARED` audit view is App Admin-only (HR/View Only 403); default list hides cleared; unknown query params rejected (D§6.1). OpenAPI + contract suite updated | Done |
| FR-145 | Integration | AC-03 | P6-01 (constraint-level dedupe) | P6-01 (2026-07-22): same suite — job run twice over the full fixture set: second run inserts 0, total row count identical (AC-03 sentence); direct duplicate INSERT rejected 23505 by the UNIQUE constraint (DB-level, not app logic) | Done |

### 5.5 Decommissioning (FR-150…FR-156)

| Req | Method | AC | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| FR-150 | Integration | — | P8-01 (totals, freeze, assignee clear) | P8-01 (2026-07-22): `app/test/integration/decommissions.integration.ts` — one-transaction workflow: status → DECOMMISSIONED, assignee cleared, book value frozen, audit row; dashboard/report exclusion covered by P7-01/P7-03 suites. P8-02 (2026-07-22): guided wizard all three branches end to end, read-only decommissioned view with record card, receipt upload step (`app/e2e/decommission.e2e.ts`) | Pass |
| FR-151 | API | — | P8-01 (type whitelist) | P8-01 (2026-07-22): discriminated union rejects any type outside SOLD/DISPOSED/WRITTEN_OFF (zod) + DB CHECK backstop (`decommissions.integration.ts` unknown-field/enum tests) | Pass |
| FR-152 | API | AC-07 | P8-01 (buyer-contact required) | P8-01 (2026-07-22): SOLD without any buyer contact rejected 400 (AC-07); buyer name/price/date/condition/parts required; merged-row contact invariant also enforced on corrections (`decommissions.integration.ts`) | Pass |
| FR-153 | API | — | P8-01 (disposed branch validation) | P8-01 (2026-07-22): DISPOSED requires company/date/cost/data-destruction/condition; `disposalCost: '0.00'` explicitly accepted (`decommissions.integration.ts`) | Pass |
| FR-154 | API | — | P8-01 (HR 403; audited correction) | P8-01 (2026-07-22): HR write to decommissioned asset → 403 `decommission/read-only`; corrections App Admin-only via `PATCH /decommissions/{id}`, audited (`decommission.correct` row asserted), restricted to the record's branch; no DELETE route exists — archive flag only (`decommissions.integration.ts`) | Pass |
| FR-155 | Integration | AC-07 | P8-01 (freeze vs. later setting change) | P7-03 (2026-07-22): report side — sold gain/loss derived from frozen `book_value_at_decommission` (`reports-api.integration.ts`). P8-01 (2026-07-22): freeze computed with the shared D§5.3 expression as of the entered event date against hand-computed values (sale −3 mo on 36/$0 → 900.00); unchanged after lifecycle/residual settings changes (AC-12 slice); audited event-date correction re-freezes (sale −6 mo → 1000.00) while non-date corrections never touch it (`decommissions.integration.ts`) | Pass |
| FR-156 (S) | API + Integration | — | P8-01 (write-off branch) | P7-03 (2026-07-22): decommission report write-off loss columns (`reports-api.integration.ts`). P8-01 (2026-07-22): write-off restricted to Lost/Stolen (409 both directions); date + circumstances + remote-wipe flag required; freeze as of write-off date vs. hand-computed value (`decommissions.integration.ts`) | Pass |

### 5.6 Identity, Access, Users (FR-160…FR-177)

| Req | Method | AC | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| FR-160 | E2E + Inspection | — | P9-03 (both flows); P10-01 (no password storage) | Interim (P3-02/P3-03, 2026-07-19): `app/src/auth/oidc.service.spec.ts` (PKCE params, state/nonce parked pre-auth, replayed/forged state rejected, hd claim enforced, foreign Entra tenant rejected via tid + tenant-specific issuer, no-ID-token rejected, session regeneration); schema has no password column (D§5.1). Live-flow E2E lands P9-03 | Partial |
| FR-161 | Integration | — | P3-02 (View Only default; deactivated rejected; FR-183 exception) | P3-02 (2026-07-19): `app/test/integration/users.integration.ts` (first sign-in → VIEW_ONLY; role survives re-login; (idp,subject) matching; deactivated surfaced + last_login frozen; CITEXT uniqueness) + `oidc.service.spec.ts` (deactivated rejected at callback). FR-183 bootstrap exception: P8-09 (2026-07-23) `setup-wizard.integration.ts` — setup completion grants APP_ADMIN to the bound account exactly once (idempotent UPDATE guard + `setup.completed.admin_granted` audit row count = 1); in-wizard sign-in itself lands VIEW_ONLY per the default | Pass |
| FR-165 | API | AC-01 | P9-02 (negative matrix per role/endpoint group) | — | Planned |
| FR-166 | API + Inspection | AC-01 | P9-02 (direct calls); P3-07 (undecorated route fails startup) | Interim (P3-07, 2026-07-19): `app/src/auth/route-authz.assertion.spec.ts` (undecorated route fails app startup — AC), `app/src/auth/roles.guard.spec.ts` (deny-by-default at runtime, three-role matrix across view/mutate/settings route groups). Full per-endpoint negative matrix lands P9-02 | Partial |
| FR-170 | Integration + Inspection | — | P8-03 (fixture sync); P10-01 (scope config) | P8-03 (2026-07-22): fixture-driven sync via `DIRECTORY_CLIENT` override (`app/test/integration/workspace-sync.integration.ts`) — paged import, upsert on `google_id`, field propagation, idempotent re-run; production client uses domain-wide delegation with the read-only scope (`app/src/workspace/directory-client.ts`). Scope-config inspection remains P10-01 | Partial |
| FR-171 | Integration | — | P8-03 (suspended → inactive, assets flagged) | P7-01 (2026-07-22): dashboard flag surface (`dashboard.integration.ts`). P8-03 (2026-07-22): suspended upstream user → inactive, absent user → inactive, their assets flagged in `/dashboard/summary`, assignment NOT auto-cleared; daily cron + advisory lock; failure status recorded with consecutiveFailures for the banner/NFR-222 alert and reset on success (`workspace-sync.integration.ts`). "Sync now" button + banner UI land P8-04 | Partial |
| FR-172 | API | — | P8-03 (typeahead excludes inactive) | P8-03 (2026-07-22): `GET /employees` lists active employees only, searches by name or email, rejects unknown params, View Only 403; inactive assignment also rejected server-side; UI typeahead wired into the assignment control (`workspace-sync.integration.ts`, `app/e2e/asset-detail.e2e.ts`) | Pass |
| FR-175 | E2E | — | P8-06 · P9-03 (menu per role, 403) | P8-06 (2026-07-22): `app/e2e/profile.e2e.ts` — bottom-left popover shows Profile/System Settings/Sign out for App Admin; View Only gets no System Settings item and the access notice at `/settings` (server 403 integration-covered under FR-165/FR-180) | Pass |
| FR-176 | E2E | AC-06 | P8-06 · P9-03 | P8-06 (2026-07-22): `app/e2e/profile.e2e.ts` — read-only account details; theme radio (light/dark/system) and email opt-in dispatch `PATCH /me/preferences`; theme applies immediately; optimistic state rolls back on error (NFR-215) | Pass |
| FR-177 | E2E | AC-06 | P9-03 (cross-browser persistence) | Interim (P3-09, 2026-07-19): `app/test/integration/me.integration.ts` — preference set via one agent returned after login from a second agent (separate cookie jars), merge preserves untouched keys, strict schema rejects unknown fields, CSRF enforced on the mutation. P8-06 (2026-07-22): pre-hydration script applies the localStorage mirror before `/me` resolves (no wrong-theme flash, dark class present while `/me` is delayed in flight); server value authoritative — stale mirror corrected after hydration (`profile.e2e.ts`). Browser-level cross-browser E2E lands P9-03 | Partial |

### 5.7 Settings, Logging Destinations, Setup, Storage (FR-180…FR-184)

| Req | Method | AC | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| FR-180 #1–#5 | API/contract | AC-12 | P8-04/P8-05 (secret masking; settings take effect) | P8-04 (2026-07-22): #1 AI keys (write-only to secret store, masked metadata reads, per-provider test probes), #2 Database section (fields + write-only password, throwaway-connection test against live Postgres incl. wrong-password clean failure), #3 Workspace section (SA-key upload validated + write-only, delegated admin/domain/sync hour, Sync now) — `settings-integrations.integration.ts`; contract test walks every documented response schema asserting secret-named fields are only ever the `{configured,lastFour,updatedAt}` shape (`assets.contract.ts`). P8-05 (2026-07-22): #4 user list/role assignment/deactivation with audit rows, empty/invalid patches rejected, last-active-App-Admin demotion/deactivation 409 (`users/last-app-admin`), deactivated flag is what the OIDC callback reads (rejection unit-covered in `oidc.service.spec.ts`); #5 application settings GET/PUT App Admin-only with strict validation (interval vocabulary, lifecycle bounds, USD-only), persisted to the same `app_settings` keys the computations read, audited (`settings-application.integration.ts`); UI wiring incl. save payloads and the last-admin catalog message (`settings.e2e.ts`) | Pass |
| FR-180 #6 | API/contract | — | P8-04 (last-enabled-IdP rejected; masked reads) | Interim (P3-02, 2026-07-19): `app/src/auth/idp-config.service.spec.ts` — OIDC config loaded at runtime from app_settings + Secrets Manager, clientId/secret change takes effect without restart (P3-02 AC), invalidate() hard reset, tenant-specific MS issuer, malformed config treated as not-configured. P8-04 (2026-07-22): settings API + UI — per-provider enable/disable with at-least-one-enabled 409 (`settings/last-idp-enabled`), disabled provider behaves as not-configured at login, secret write-only, IdP cache invalidated on write; "Validate sign-in" popup flow (`?validate=1` → full code exchange, no session mutation) wired in UI (`settings-integrations.integration.ts`, `settings.e2e.ts`) | Pass |
| FR-180 #7 | API/contract | AC-13 | P8-05 (one-per-category enforcement; archive blocked while assigned; usage display) | P4-09 (2026-07-21): enforcement — one-per-category upsert + clear, archive blocked while assigned/in use, usage counts in responses (`schedules.integration.ts`). P8-05 (2026-07-22): Depreciation Schedules settings section — schedule table with usage display (category assignments + asset counts), create/edit/archive, per-category assignment control with clear-to-global fallback labeled against FR-180 #5 (`settings.e2e.ts`) | Pass |
| FR-181 | Integration | — | P3-08 (audit rows; secrets as "changed") | P3-08 (2026-07-19): audit writer + redaction unit-tested (`audit.service.spec.ts`). P8-04 (2026-07-22): settings changes produce audit rows with old→new diffs; secret changes recorded as `changed: [<field>]` with no value present (deep-scanned) — `settings-integrations.integration.ts` | Pass |
| FR-182 | Contract + Integration | — | P8-04 (write-only creds; test-connection pass/fail; folder creation) | P8-04 (2026-07-22): Logging section — destination selector (CloudWatch default/SMB/S3), write-only SMB password + S3 secret key (masked reads, contract-scanned), retention setting audited, unreachable SMB host fails "Test connection" cleanly (AC), CloudWatch provisioning applies settings retention to the app group and fixed 365 d to the audit group (#5, AWS-side); folder provisioning + export status surface land with the P8-08 export job | Partial |
| FR-183 (guided) | E2E + Integration | — | P8-09 · P9-03 (each logging option, each SSO path; token invalid/expired/reused; redirects; provisioner idempotence; App Admin exactly once) | P8-09 (2026-07-23): `app/test/integration/setup-wizard.integration.ts` — token gate (invalid + expired rejected uniformly, 5/min throttle 429s, reuse after completion 409s), setup-mode enforcement (authenticated non-exempt API → 503 `setup/incomplete`; auth/setup/health exempt; mode exits at completion), guided flow end-to-end against live local Postgres: mode choice, environment check, database step (probe + schema verify; wrong-credentials failure + idempotent re-run; consent-initialize path via MigrationRunner seam), object-storage (recorded + idempotent re-run; AWS provisioning to the SDK boundary), logging for all three destinations (CloudWatch real-local; S3/SMB provisioner fixture — live smoke when credentials provided), both SSO provider configs accepted with secrets never echoed, bind-after-sign-in, completion grants APP_ADMIN exactly once (audit count = 1) + token invalidated. `app/e2e/setup-wizard.e2e.ts` — token gate UI, prerequisites live detection + mode choice, consent checkbox gating (FR-184 #3), copyable redirect URL/origin per provider, deferrable skips + review gating + completion screen, setup-not-required notice. Cross-browser + compose-stack run lands P9-03 | Pass |
| FR-183 #7/#8 (automatic) | E2E + Unit + Inspection | — | P8-10 · P9-03 (pause-at-SSO/resume; completion page); policy generator unit vs. template; P10-01 (policy vs. least-privilege baseline) | — | Planned |
| FR-184 | Integration + Inspection | — | P8-09 (verify/init/decline paths); P10-01 (schema review vs. D§5) | P8-09 (2026-07-23): `setup-wizard.integration.ts` — database step verifies connectivity + schema currency (`_prisma_migrations` vs. the migrations directory); decline path reports pending migrations for out-of-band execution and stays failed; consent path runs the MigrationRunner (`prisma migrate deploy`, same mechanism as the boot entrypoint). PostgreSQL-only per DEC-06 (`sslMode` enum, pg probe). P10-01 schema review outstanding | Partial |

### 5.8 Security NFRs (NFR-200…NFR-207)

| Req | Method | AC | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| NFR-200 | Pipeline + Inspection | AC-08 | Semgrep/ZAP/Trivy gates; P10-01 checklist | Interim (P5-05, 2026-07-22): D§14 header set live via helmet — explicit CSP (no `unsafe-inline`; attachments bucket origin in `connect-src` for presigned S3), HSTS 2 y, nosniff, Referrer-Policy; exact directives unit-tested in `app/src/common/security/headers.spec.ts`. Full control-table review lands P10-01 | Partial |
| NFR-201 | E2E | AC-04 | P9-03 (cookie attrs; URL reuse prompts login) | Interim (P3-01, 2026-07-19): `app/src/auth/session.config.spec.ts` (cookie policy: HttpOnly/Secure/SameSite=Lax/Path=/, host-only, opaque sid) + `app/test/integration/session.integration.ts` (live Set-Cookie attrs, server-side store, restart survival, no anonymous rows) vs real Postgres; browser-level Playwright verification lands with P3-05/P9-03 once a login flow exists | Partial |
| NFR-202 | Integration | AC-05 | P3-04 (59-min extend / 61-min 401) | P3-04 (2026-07-19): `app/test/integration/session-timeout.integration.ts` (clock manipulation via stored session timestamps: 59-min request extends rolling window, 61-min returns 401 + session destroyed, 12 h absolute cutoff despite activity, 11 h 59 m still valid) + `app/src/auth/session.guard.spec.ts`. P3-05 (2026-07-19): `app/e2e/session-ux.e2e.ts` (Playwright, virtual clock + mocked API: no modal at 54 min, warning modal ≥ 55 min, "Stay signed in" calls `/me` and restarts the window, ignoring it until 60 min redirects to `/login?reason=timeout`, API 401 redirects to login, OIDC error slugs render from the catalog) | Partial |
| NFR-203 | Pipeline | AC-10 | P9-05 (encryption plan assertions); smoke TLS 1.3 | — | Planned |
| NFR-204 | Pipeline + Inspection | AC-08 | gitleaks gate; P10-01 (no AWS keys in GitHub) | Interim (P1-06, 2026-07-17): 8 empty shells under `asset-mgr/dev/*` w/ dedicated CMK; `describe-secret` shows zero versions on all; plan output contains no `secret_string`; DB credential deferred to RDS-managed (P1-05) so no value in TF code/plan/state. P2-04 (2026-07-17): live task definition inspected — plain `environment` carries only non-secret values (host/port/names/prefix); DB credential injected via `secrets` ARN; db-roles passwords minted at boot, stored only in Secrets Manager | Partial |
| NFR-205 | Pipeline + Inspection | AC-10 | P9-05 (SG assertions); P10-01 (IAM review incl. generated policy) | — | Planned |
| NFR-206 | Integration | — | P3-08 (audit rows; DELETE denied) | P3-08 (2026-07-19): `app/test/integration/audit.integration.ts` — one mutation → exactly one audit row with actor/IP/diff-only before-after; runtime-role grant probe shows UPDATE/DELETE denied on audit_log; rollback removes mutation + audit row together (in-transaction). `app/src/audit/audit.service.spec.ts` covers secret redaction + diff. Representative mutation is the P3-09 preferences update; asset-update rows land P4 on the same AuditService path | Partial |
| NFR-207 | API + Inspection | — | P7-03 (View Only export omits buyer contact); P10-01 (retention config) | P7-03 (2026-07-22): `app/test/integration/reports-api.integration.ts` — View Only decommission report JSON omits buyer name/email/phone/address entirely (fields absent, not blanked) and CSV export contains neither the columns nor the values; HR response includes them (redaction enforced in the report service). Remaining: P10-01 retention config inspection | Partial |

### 5.9 UX and Error-Handling NFRs (NFR-210…NFR-215)

| Req | Method | AC | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| NFR-210 | Demonstration | — | P10-05 (desktop + tablet review) | — | Planned |
| NFR-211 | E2E | — | P8-07 (axe-core, both themes) | P8-07 (2026-07-23): `app/e2e/theme-contrast.e2e.ts` — `@axe-core/playwright` color-contrast scan on dashboard, asset list, asset form, and the value report in light and dark (8 scans, fixtures render every badge severity, status chips, the inactive-assignee warning, and charts with axis labels); zero violations. Found + fixed: muted-on-raised text (~4.3:1 in the light palette) on table headers, neutral badges, and form step pills; login page and idle dialog were hard-coded light. Charts already token-driven (`var(--primary)` etc.) | Pass |
| NFR-212 | E2E | — | P9-03 (unsaved warning; confirmations) | P4-07 (2026-07-21): unsaved-changes warning in `app/e2e/asset-form.e2e.ts`. P8-02 (2026-07-22): decommission is confirmation-gated — dedicated review step shows the book value to be frozen and computed gain/loss before submit (`app/e2e/decommission.e2e.ts`). Delete-attachment confirmation covered in P5-05. Remaining consolidation P9-03 | In progress (P9-03 remaining) |
| NFR-213 | E2E | — | P9-03 (table interactions) | — | Planned |
| NFR-214 (S) | Analysis + E2E | — | P10-05 (ALB p95 review); P9-03 (dashboard timing) | — | Planned |
| NFR-215 | API + E2E + Integration | — | P0-07 (error shape, no stack traces, field errors); P0-08 · P9-03 (boundary + retry + traceId; client error logged) | `app/src/common/errors/problem-details.contract.spec.ts` (400 + field errors, 500 problem body, no stack/detail leak, x-trace-id header) · `app/web/src/app/route-error-boundary.spec.tsx` (injected failure → boundary + Retry + traceId, report posted) · `app/src/client-errors/client-errors.controller.spec.ts` (warn log carries reported traceId; strict schema; rate-limit cap) | Partial (P0-07/P0-08 done 2026-07-17; P9-03 E2E pending) |

### 5.10 Reliability, Operations, Logging NFRs (NFR-220…NFR-227)

| Req | Method | AC | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| NFR-220 | Integration + Pipeline | — | P0-02 (`/readyz` 503); smoke `/healthz` | P0-02 (2026-07-17): live scaffold verification — `/healthz` 200, `/readyz` 503 without DB; automated regression in `app/src/health/health.controller.spec.ts` (readyz 503 on unreachable DB — unit-level, mocked Prisma). P2-05 (2026-07-17): `/readyz` 200 against RDS as `app_runtime` (M1 evidence). Pipeline: infra-cd `smoke` job asserts `/healthz` 200 + TLS 1.3 on every apply (runs 29626437529, 29884731310) | Done (row updated 2026-07-21 — evidence existed since Phase 2) |
| NFR-221 | Demonstration | — | P10-03 (restore drill vs. RPO/RTO) | — | Planned |
| NFR-222 | Demonstration + Inspection | — | P1-10 (forced task kill → alarm; alarm inventory) | Interim (P1-10, 2026-07-17): forced `stop-task` → `ecs-running-below-desired` OK→ALARM at 19:27:46, OK on self-heal at 19:28:46 (alarm history); 15 synthetic level-50 log events → `app-error-rate` ALARM at 19:27:07. Full D§18 alarm set + metric filters + dashboard deployed; SNS topic live (email subscription pending stakeholder address) | Partial |
| NFR-223 | Demonstration | — | P10-04 (rollback executed from runbook alone) | — | Planned |
| NFR-224 (S) | Pipeline + Inspection | — | P9-04/P9-06 (scheduled runs; triage records) | P5-02 (2026-07-22): weekly ClamAV definitions rebuild live — `scanner-image.yml` (Mon 06:00 UTC cron) rebuilds the image with fresh defs, EICAR-gates it, pushes an immutable tag, and update-function-codes the dev scanner (runs 29889587615, 29890076313 green). Dependabot flow + weekly ZAP/Trivy remain P9-04/P9-06 | In progress (P9-04/P9-06 remaining) |
| NFR-225 | Integration + Unit + Inspection | — | P0-07 (exception ↔ traceId correlation; redaction unit test); P1-10 (error-rate alarm config) | `app/src/common/logging/logger.spec.ts` (config-level redaction incl. buyer contact; traceId on every line) · `problem-details.contract.spec.ts` (one error log, stack + traceId match response) | Partial (P0-07 done 2026-07-17; P1-10 pending) |
| NFR-226 | Integration + Inspection | — | P0-07 (latency/status/route entries; slow-request warn); P1-10 (dashboard p95 widgets) | `LatencyInterceptor` + EMF emitter (per-request log lines and AssetMgr/App metrics observable in the P0-07 test run output); slow-request/slow-query warns wired (1 s / 500 ms) | Partial (P0-07 done 2026-07-17; P1-10 pending) |
| NFR-227 | Integration | — | P8-08 (exported once across two runs; missed-day catch-up; failure surfaces + alarm) | P8-08 (2026-07-23): `app/test/integration/log-export.integration.ts` — fixture day exported exactly once across two runs (write count 1, second run skips on the name); two-day deploy gap caught up on the next run with the walk-back stopping at the exported boundary; forced destination failure sets `lastError` in the Logging section (GET `/settings/integrations`) with `lastSuccessAt` preserved, emits the `LogExportFailed` metric, and the next success clears it; exported files gunzip to the day's NDJSON (empty day → empty marker file); CloudWatch/no-destination no-op; advisory-lock skip. CloudWatch source and S3 (SSE requested) / SMB destinations implemented to the client boundary — live smoke when destination credentials are provided | Pass |

### 5.11 Infrastructure and IaC (INF-300…INF-307, IAC-400…IAC-403)

| Req | Method | AC | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| INF-300 | Pipeline | — | P9-05 (DB route table: no 0.0.0.0/0) | Interim (P1-02, 2026-07-17): live check on dev `rtb-095d59dc3f15ad583` — only the `local` route, no 0.0.0.0/0; module has no `aws_route` on the DB table. Plan-test lands P9-05 | Partial |
| INF-301 | Inspection | — | Terraform review (P10-01) | Interim (P1-02, 2026-07-17): dev applied with `nat_type="instance"` (fck-nat `t4g.nano`, IMDSv2, SSM-only access, `source_dest_check=false`); module supports `"gateway"` for prod. Checkov clean | Partial |
| INF-302 | Pipeline | — | Smoke (TLS 1.3; HTTP 301) | infra-cd smoke job asserts `/healthz` 200 and TLSv1.3 negotiation on every deploy (green: run 29626437529); rollback to prior task definition on smoke failure. Initial live evidence P1-04 (openssl TLSv1.3, HTTP 301) | Done (P2-02, 2026-07-17) |
| INF-303 | Inspection | — | Task-definition review (P10-01) | Interim (P1-07, 2026-07-17): Fargate 0.5 vCPU/1 GB, secrets by ARN only (`DB_CREDENTIALS_JSON` from the RDS-managed secret), awslogs to CMK-encrypted `/ecs/asset-mgmt/app`, read-only rootfs, circuit breaker + rollback; service reached steady state on the placeholder image — live: `/healthz` 200 via https://dev.app.avroassets.com | Partial |
| INF-304 | Pipeline | AC-10 | P9-05 (`publicly_accessible=false`, encryption) | Interim (P1-05, 2026-07-17): `infra/test/rds_plan_test.go` — `TestRDSInstanceFlags` asserts `publicly_accessible=false`, `storage_encrypted`, `deletion_protection`, `manage_master_user_password` (green). Live dev instance: PG 18.4, not public, CMK-encrypted, `rds.force_ssl=1` in-sync after reboot, PI on, 7-day backups. TLS-refusal connection test deferred until an in-VPC client exists (P1-07) | Partial |
| INF-305 | Pipeline | AC-10 | P9-05 (SG rules match spec) | Interim (P1-03, 2026-07-17): `infra/test/sg_plan_test.go` — Terratest plan assertion `TestNoPublicIngressExceptALB` (0.0.0.0/0 ingress only on ALB 443/80); demonstrated to fail on a planted world-open 5432 rule, green after revert. Live dev SGs match D§15.2 (db-sg: no egress). Wired into pipeline at P2-02/P9-05 | Partial |
| INF-306 | Inspection + Integration | — | P1-07 (out-of-scope secret denied); policy review | Interim (P1-07, 2026-07-17): IAM policy simulation on `asset-mgr-dev-app-task` — `GetSecretValue` on `asset-mgr/dev/*` = allowed, on an out-of-scope ARN = implicitDeny. Task/execution roles ARN-scoped (S3 prefixes, secrets prefix, log-group prefix); ECS Exec enabled, IAM-gated | Partial |
| INF-307 | Pipeline + Integration | — | P9-05 (public-access block); unauthenticated GET 403 | Interim (P1-08, 2026-07-17): live — unauthenticated GET returns 403; all four public-access-block flags true; lifecycle `ia-at-90d` + `noncurrent-purge-30d` enabled; TLS-only + quarantine-deny bucket policy; SSE-KMS CMK. Checkov clean | Partial |
| IAC-400…402 | Inspection | — | Repo/backend/tagging review (P10-01) | Interim (P1-01, 2026-07-17): S3 remote state (SSE-KMS CMK, versioned, TLS-only) + DynamoDB lock; `envs/dev` init/plan against remote state verified; `default_tags` Project/Environment/ManagedBy on both roots | Partial |
| IAC-403 | Pipeline | — | infra-cd required status checks | — | Planned |

### 5.12 CI/CD (CI-405…CI-412)

| Req | Method | AC | Owning suite / task | Test / evidence reference | Status |
|---|---|---|---|---|---|
| CI-405 | Pipeline | AC-08 | P0-06/P9-04 (deliberately broken control fails its gate) | app-ci.yml (lint-sast/deps/unit/build/image-scan); negative test: run 29600976610 failed at gitleaks on planted canonical AWS key; green path: run 29600977241 | Partial (P0-06 done 2026-07-17; coverage-diff gate + ZAP land P9-02/P9-04) |
| CI-410 | Pipeline | AC-09 | P2-02 (no infra run after failed app run) | infra-cd.yml gate job; negative evidence: infra-cd run 29626152708 (workflow_run for the semgrep-failed app-ci run 29626116541) gated out — all deploy jobs skipped; green path: run 29626437529 deployed through smoke | Done (P2-02, 2026-07-17) |
| CI-411 | Pipeline | — | P9-05 (each assertion fails on a broken plan) | Interim (P2-02, 2026-07-17): plan-tests job runs `infra/test` Terratest on every infra-cd run; `TestRDSInstanceFlags` demonstrated to fail on `publicly_accessible=true` (reverted). Full assertion set completes at P9-05 | Partial |
| CI-412 | Inspection + Pipeline | AC-08 | GitHub Secrets inventory; OIDC assumption in run logs | Interim (P1-09, 2026-07-17): `oidc-federation-check` — run 29619840492 (main) assumed both `gha-app-push` and `gha-infra-apply` via OIDC→STS; run 29619891161 (non-main branch) denied by trust policy. Trust pins exact repo+branch sub (classic + GitHub ID-annotated forms); permissions boundary denies IAM user/key creation. No AWS keys in GitHub Secrets | Partial |

## 6. Non-Automatable Verification (Inspection / Demonstration / Analysis)

These rows can never be closed by CI; they close with an **evidence artifact** linked in their matrix row:

| Evidence type | Producing activity | Artifact |
|---|---|---|
| Security review checklist | P10-01 | Signed checklist (incl. TEC-001/002, FR-160 no-password check, NFR-207 retention, generated-policy review, temp-credential handling per D§13a) |
| Restore drill report | P10-03 | Drill document with achieved RPO/RTO vs. targets (NFR-221) |
| Runbook rollback exercise | P10-04 | Named executor + outcome (NFR-223) |
| Alarm demonstrations | P1-10 | Alarm-fire screenshots/logs (NFR-222, error-rate alarm) |
| Report visualization walkthrough | P10-05 | Reviewer sign-off (FR-136) |
| Performance review | P10-05 | ALB p95 metrics extract at expected load (NFR-214) |
| Pipeline evidence | P0-06/P2-02/P9-04/P9-05 | Links to specific CI runs demonstrating each gate (AC-08/09/10, CI-4xx, INF plan assertions) |
| Setup completion record | P10-02 | Completion-page report + generated policy JSON attached to release record (FR-183 #8) |

## 7. M5 Release-Record Procedure (feeds P10-05)

1. At M5 entry, every **Must** row in §4 and §5 must be `Automated` or `Evidence`; any `Planned`/`In progress` row is a launch blocker. `(S)` rows may be `Descoped` only with a stakeholder decision recorded in the requirements changelog.
2. Assemble the release record: this document (frozen at a git tag), the §6 artifacts, links to the green CI runs for the AC-08/09/10 evidence, and the prod acceptance execution results for AC-01…AC-07 plus the AC-11…AC-14 spot checks (per P10-05).
3. The release approver signs off against §4 — all fourteen ACs with evidence — not against test counts or coverage percentages.

## 8. Maintenance

- Update rows in the same PR that adds/changes the covering test (reviewer-enforced).
- When a requirements revision adds or changes a requirement, add/adjust its row in the same change that updates `requirements.md` — an unmapped requirement is a review finding.
- Re-baseline this document's header whenever the requirements/design/tasks versions change.
