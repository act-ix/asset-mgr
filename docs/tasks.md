# Asset Management Application — Task Breakdown Document

**Document version:** 1.4
**Status:** Baseline for implementation
**Based on:** Requirements Document v1.7, Design Document v1.4
**Supersedes:** v1.3 (based on Requirements v1.6 / Design v1.3)
**Audience:** Development team, DevOps, project lead

**Revision summary (v1.3 → v1.4):** rebased on Requirements v1.7 / Design v1.4 (stack modernization, TEC-003). Version references updated in P0-02 (NestJS 11), P0-03 (React 19, React Router v7), P0-04 (`node:24-alpine` build image, Postgres 18 compose service), and P1-05 (RDS PostgreSQL 18). No scope or estimate changes — totals stand at 126.5 engineer-days. Changelog in §18.

**Revision summary (v1.2 → v1.3):** rebased on Requirements v1.6 / Design v1.3 (FinOps). New task P4-09 (depreciation schedule schema, CRUD/assignment/bulk APIs, effective-schedule resolution — FR-112, D§5.5). Scope added to P4-05 (parameter-source boundary tests incl. percentage residuals), P4-06 (asset-list multi-select + bulk schedule actions), P4-08 (effective-schedule display + assignment control), P7-03 (fixed-horizon projections and schedule columns on the depreciation report — FR-135 #4/AC-14), P8-05 (Depreciation Schedules settings section — FR-180 #7), P9-01/P9-02 (schedule fixtures; AC-13/AC-14 integration coverage). Estimates: +6 days (total 126.5). Changelog in §17.

**Revision summary (v1.1 → v1.2):** rebased on Requirements v1.5 / Design v1.2. Scope added to P0-07 (error contract, logging levels/redaction, performance logging — NFR-215/225/226), P1-10 (error-rate and export-failure alarms, app-level metrics), P3-02 (runtime-configurable OIDC), P8-04 (Identity Providers and Logging settings sections — FR-180 #6/FR-182), P9-02/P9-03 and P10-04. New tasks: P0-08 (frontend error boundaries + client-error reporting), P8-08 (log rotation/export job — NFR-227), P8-09 (first-run setup wizard, guided mode — FR-183), P8-10 (automatic setup mode + completion page with generated least-privilege IAM policy — FR-183 #7/#8). The v1.3 requirements storage change and its v1.4 reversal (DEC-06) net to no task changes — P4-01/P4-05 stand as scoped. Estimates: +13.5 days (total 120.5). The Entra tenant-ID blocker narrows to the guest-account policy. Changelog in §16.

**Revision summary (v1.0 → v1.1):** rebased on the v1.1 baselines. Scope added to existing tasks for the write-off decommission branch (FR-156), warranty type `None` handling (FR-110/AC-11), configurable residual value (DEC-02), status/assignment invariants (FR-105), and buyer-PII redaction plus S3 purge lifecycle (NFR-207). Acceptance-criteria references updated from "criteria 1–10" to AC-01…AC-12. The finance-sign-off external blocker is closed (DEC-02). Estimates: +2.5 days (total 107). Changelog in §15.

---

## Table of Contents

- [1. How to Read This Document](#1-how-to-read-this-document)
  - [Definition of Done (applies to every task)](#definition-of-done-applies-to-every-task)
- [2. Milestone Plan](#2-milestone-plan)
- [3. Phase 0 — Repository and Tooling Foundations](#3-phase-0--repository-and-tooling-foundations)
- [4. Phase 1 — Infrastructure Foundation (Terraform)](#4-phase-1--infrastructure-foundation-terraform)
- [5. Phase 2 — Deploy Pipeline and Walking Skeleton](#5-phase-2--deploy-pipeline-and-walking-skeleton)
- [6. Phase 3 — Authentication, Sessions, RBAC](#6-phase-3--authentication-sessions-rbac)
- [7. Phase 4 — Core Asset Management](#7-phase-4--core-asset-management)
- [8. Phase 5 — Attachments](#8-phase-5--attachments)
- [9. Phase 6 — Notifications](#9-phase-6--notifications)
- [10. Phase 7 — Dashboard and Reports](#10-phase-7--dashboard-and-reports)
- [11. Phase 8 — Decommissioning, Workspace Sync, Settings, Profile](#11-phase-8--decommissioning-workspace-sync-settings-profile)
- [12. Phase 9 — Full Test Suites and Pipeline Completion](#12-phase-9--full-test-suites-and-pipeline-completion)
- [13. Phase 10 — Hardening and Launch](#13-phase-10--hardening-and-launch)
- [14. Summary and Sequencing](#14-summary-and-sequencing)
  - [Critical path](#critical-path)
  - [External blockers (resolve before the dependent task starts)](#external-blockers-resolve-before-the-dependent-task-starts)
- [15. Changelog — v1.0 → v1.1](#15-changelog--v10--v11)
- [16. Changelog — v1.1 → v1.2](#16-changelog--v11--v12)
- [17. Changelog — v1.2 → v1.3](#17-changelog--v12--v13)
- [18. Changelog — v1.3 → v1.4](#18-changelog--v13--v14)

---

## 1. How to Read This Document

- **Task IDs** are grouped by phase (`P0-xx` through `P10-xx`). IDs are stable; do not renumber when reordering.
- **Est.** = ideal engineer-days for one developer. Estimates assume the design document is approved and do not include review wait time.
- **Refs** point to requirement IDs (FR/NFR/INF/IAC/CI) and design document sections (D§).
- **Depends on** lists hard prerequisites only. Tasks without a dependency edge may run in parallel.
- Assumed team: 2 full-stack engineers + 1 engineer covering DevOps/infra part-time. Phases 1–2 run in parallel with Phase 3 onward where dependencies allow.

### Definition of Done (applies to every task)

1. Code merged to `main` via reviewed pull request; all required status checks green.
2. Unit tests written for new logic; integration tests where the task touches the database or an external service.
3. No new HIGH/CRITICAL findings from Semgrep, Trivy, or gitleaks.
4. API changes reflected in the generated OpenAPI spec; schema changes shipped as a Prisma migration.
5. Task-specific acceptance criteria (below) verified by the reviewer, not the author.

---

## 2. Milestone Plan

| Milestone | Contents | Exit criteria |
|---|---|---|
| **M1 — Walking skeleton** | Phases 0–2 | App container deploys to dev via full pipeline chain; login via Google works; empty dashboard renders behind ALB over TLS 1.3 |
| **M2 — Core asset management** | Phases 3–4 | Asset CRUD with specs, purchase, warranty; depreciation schedules with asset/category/global precedence (FR-112); RBAC enforced; audit log writing |
| **M3 — Full feature set** | Phases 5–7 + P8-01/P8-02 | Attachments with scanning, notifications, dashboard, all 8 reports, decommissioning (all three branches) |
| **M4 — Admin & integrations** | Phase 8 remainder + Phase 9 | Workspace sync, System Settings (incl. Identity Providers and Logging sections), first-run setup wizard (guided and automatic modes), log export job, profile/preferences, user management; full test suites and pipeline completion |
| **M5 — Production launch** | Phases 10 | All 14 acceptance criteria (AC-01…AC-14, Requirements §14) pass or have attached evidence in the prod environment; runbook complete (NFR-223) |

---

## 3. Phase 0 — Repository and Tooling Foundations

| ID | Task | Description & acceptance criteria | Depends on | Est. | Refs |
|---|---|---|---|---|---|
| P0-01 | Create repositories and branch protection | Single monorepo (`app/`, `infra/`, `.github/workflows/`). Branch protection on `main`: required reviews, required status checks, no force-push. **AC:** direct push to `main` rejected. | — | 0.5 | CI-412 |
| P0-02 | Scaffold backend | NestJS 11 + TypeScript, module skeleton per D§4.1, Prisma 7 initialized (`@prisma/adapter-pg` driver adapter), `/healthz` and `/readyz` endpoints. **AC:** `npm run start` serves health endpoints; `readyz` returns 503 without DB. | P0-01 | 1 | D§4.1 |
| P0-03 | Scaffold frontend | React 19 + Vite + TypeScript, Tailwind CSS 4, shadcn/ui, TanStack Query, React Router (latest per TEC-003; v8 at scaffold), directory layout per D§11.1. Vite build output served by NestJS static middleware. **AC:** production build served from the Nest process at `/`. | P0-01 | 1 | D§11.1 |
| P0-04 | Dockerfile and local compose | Multi-stage build (`node:24-alpine` → distroless `nodejs24`), non-root user, read-only rootfs with `/tmp` tmpfs. `docker-compose.yml` with app + Postgres 18 for local dev. **AC:** `docker compose up` yields a working app; container runs as non-root (verified with `docker inspect`). | P0-02, P0-03 | 1 | NFR-200, D§14 |
| P0-05 | Lint/format/test baseline | ESLint (incl. `react/no-danger` as error), Prettier, Jest (backend), Vitest (frontend), tsc strict mode. **AC:** all run in one `npm run verify` command. | P0-02, P0-03 | 0.5 | D§14 |
| P0-06 | CI pipeline v1 (app-ci.yml) | Jobs: lint-sast (ESLint, tsc, Semgrep `p/owasp-top-ten` + `p/typescript`, gitleaks), deps (npm audit, Trivy fs), unit, build, image-scan (Trivy image). Publish job stubbed. **AC:** pipeline green on a trivial PR; a deliberately committed fake secret fails gitleaks. | P0-04, P0-05 | 1.5 | CI-405 |
| P0-07 | Error format, logging, request tracing | RFC 7807 problem-details exception filter with the **stable business-error `type` catalog and field-level validation errors (NFR-215 #1/#2)**; pino JSON logging with `traceId` per request, **per-environment levels, logger-enforced redaction (secrets/PII paths), unhandled-exception capture correlated to the response `traceId` (NFR-225)**; **request-latency interceptor + EMF per-route metrics, slow-request (1 s) and slow-query (500 ms) warns (NFR-226)**; global zod validation pipe with `strict()` schemas. **AC:** malformed request returns problem-details with 400 and field errors; forced exception emits one `error` log whose stack and `traceId` match the response; redaction unit test passes on a secret/PII payload; every log line carries `traceId`. | P0-02 | 2 | NFR-215/225/226, D§4.2, D§18 |
| P0-08 *(new in v1.2)* | Frontend error boundaries + client-error reporting | Route-level error boundaries (friendly error state, Retry, visible `traceId`, shell stays interactive); mutation failures preserve form input; error-message catalog mapped from problem-details `type`s; global `onerror`/`unhandledrejection` handlers posting to rate-limited `POST /client-errors`, logged server-side. **AC:** injected route failure renders the boundary with Retry + `traceId`; reported client error produces a server log entry with matching `traceId`. | P0-03, P0-07 | 1 | NFR-215 #3/#4, D§11.6 |

**Phase total: 8.5 days**

---

## 4. Phase 1 — Infrastructure Foundation (Terraform)

| ID | Task | Description & acceptance criteria | Depends on | Est. | Refs |
|---|---|---|---|---|---|
| P1-01 | Terraform bootstrap | `infra/bootstrap/`: state S3 bucket (SSE-KMS, versioning), DynamoDB lock table. Applied manually once per account. **AC:** `terraform init` in `envs/dev` succeeds against remote state. | — | 0.5 | IAC-401 |
| P1-02 | Network module | VPC `10.20.0.0/22`, public/app/DB subnets per D§15.1, single NAT egress selected per env via tfvars (dev: self-managed NAT instance, fck-nat `t4g.nano`; prod: managed NAT GW — INF-301 as amended 2026-07-17), route tables (DB subnets: no NAT route), S3 gateway endpoint. Interface endpoints omitted in dev (D§22 item 3 resolved 2026-07-17; prod posture decided at P10-02). **AC:** Checkov clean; route table for DB subnets contains no 0.0.0.0/0 route. | P1-01 | 2 | INF-300/301 (as amended), D§15.1 |
| P1-03 | Security groups | `alb-sg`, `app-sg`, `db-sg`, `vpce-sg` exactly per D§15.2. **AC:** Terratest plan assertion: no ingress from 0.0.0.0/0 except ALB 443/80. | P1-02 | 0.5 | INF-305 |
| P1-04 | ACM + Route 53 + ALB module | ACM certificate with DNS validation, ALB with HTTPS listener (`ELBSecurityPolicy-TLS13-1-2-2021-06`), HTTP→HTTPS redirect, target group with `/healthz` check. Blocked on domain confirmation (Design open item 2). **AC:** `openssl s_client` negotiates TLS 1.3; HTTP request returns 301 to HTTPS. | P1-02, P1-03 | 1.5 | INF-302 |
| P1-05 | RDS module | PostgreSQL 18, `db.t4g.micro`, gp3 20 GB (autoscale ceiling 50 GB), KMS encryption, `rds.force_ssl=1` parameter group, 7-day backups, deletion protection, not publicly accessible, Performance Insights. **AC:** connection without TLS is refused; plan-test asserts `publicly_accessible=false`. | P1-02, P1-03 | 1 | INF-304 |
| P1-06 | Secrets module | Secret shells created empty (session key, OIDC clients, AI keys, Workspace key, log destination) under a dedicated KMS CMK. DB master credential is RDS-managed in Secrets Manager (`manage_master_user_password`, P1-05) rather than Terraform-generated `random_password` — no credential material in code, plan, or state (amended 2026-07-17, stakeholder approved). **AC:** no secret value appears in plan output or repo. | P1-01 | 0.5 | NFR-204, D§13 |
| P1-07 | ECS module | Cluster, task definition (0.5 vCPU/1 GB, secrets injected by ARN, awslogs driver), service (`desiredCount=1`, min 100%/max 200%, circuit breaker + rollback), task role and execution role with least-privilege policies (S3 prefix-scoped, Secrets Manager ARN-scoped, SES send). ECS Exec enabled, IAM-gated. **AC:** service reaches steady state with a placeholder image; task role cannot read secrets outside its ARN prefix (tested with `aws sts` + explicit deny check). | P1-04, P1-05, P1-06 | 2 | INF-303/306, D§15.3 |
| P1-08 | S3 attachments bucket module | Block public access, SSE-KMS, versioning, TLS-only bucket policy, lifecycle to IA at 90 days, **noncurrent-version expiration at 30 days + expired-delete-marker cleanup (NFR-207 purge, D§12)**, quarantine prefix with deny-read policy. **AC:** unauthenticated GET returns 403; Checkov clean; lifecycle rules present in plan. | P1-01 | 0.5 | INF-307, NFR-207 |
| P1-09 | GitHub OIDC IAM module | OIDC provider, `gha-app-push` and `gha-infra-apply` roles with trust policies scoped to repo + branch, permissions boundary denying IAM user/access-key creation. **AC:** role assumption succeeds only from the correct repo/branch claims (verified via a test workflow). | P1-01 | 1 | CI-412, D§16 |
| P1-10 | Observability module | **Two log groups (app — retention app-managed, default 90 d; audit — fixed 1 yr, KMS)**, SNS alarm topic + email subscription, alarms per D§18 (ALB 5xx, unhealthy target, ECS count, RDS CPU/storage, **app error-rate, `log_export_failed` 3-consecutive**), metric filters for `notification_job_failed` / `workspace_sync_failed`, CloudWatch dashboard **incl. EMF app-latency p95 and error-rate widgets (NFR-226)**; **setup-token secret + task-role grants for scoped log-group provisioning (D§16)**. **AC:** forced task kill triggers ECS alarm within alarm period; error-rate alarm fires on a synthetic error burst. | P1-07 | 1.5 | NFR-222/225/226, FR-182/183, D§16/18 |
| P1-11 | Env composition: dev and prod | `envs/dev`, `envs/prod` wiring all modules; env config expressed inline in each root rather than tfvars (repo policy treats `*.tfvars` as secret-bearing: gitignored + write-guarded — noted 2026-07-17); provider `default_tags`. **AC:** `terraform apply` from a workstation (temporary, pre-pipeline) stands up complete dev environment. | P1-02…P1-10 | 1 | IAC-402 |

**Phase total: 12 days**

---

## 5. Phase 2 — Deploy Pipeline and Walking Skeleton

| ID | Task | Description & acceptance criteria | Depends on | Est. | Refs |
|---|---|---|---|---|---|
| P2-01 | ECR + publish job | ECR repo (scan-on-push) in Terraform; `publish` job in app-ci: OIDC → `gha-app-push`, push image tagged with git SHA, expose tag as workflow output. **AC:** merge to `main` lands an image in ECR; no AWS keys in GitHub Secrets. | P0-06, P1-09 | 1 | CI-405, CI-412 |
| P2-02 | Infra pipeline (infra-cd.yml) | `workflow_run` trigger gated on app-ci success on `main`; jobs: static (fmt/validate/tflint/Checkov), preflight (role assumption, state access, ACM ISSUED, image tag exists, secret ARNs exist, quota headroom), plan, plan-tests (Terratest assertions per D§17.2), apply behind GitHub Environment approval, ECS service update + `services-stable` wait, smoke test (`/healthz` 200, TLS 1.3 check), rollback on smoke failure. **AC:** pipeline does not trigger on app-ci failure; a plan introducing `publicly_accessible=true` on RDS fails plan-tests. | P1-11, P2-01 | 3 | CI-410/411/412 |
| P2-03 | Migration-at-boot entrypoint | Entrypoint runs `prisma migrate deploy` before server start; failure aborts task start (circuit breaker rolls back). Separate migration DB role with DDL rights; runtime app role without DDL and without DELETE on `audit_log`. **AC:** a failing migration leaves the previous task version serving traffic. | P0-04, P1-05 | 1 | D§15.3, D§8 |
| P2-04 | Runtime config loader | Config module resolving env vars injected from Secrets Manager ARNs by ECS; local dev fallback via `.env` (gitignored, `.env.example` committed). **AC:** app boots in ECS with zero secrets in the task definition's plain `environment` block. | P1-07, P2-03 | 1 | NFR-204, D§13 |
| P2-05 | End-to-end skeleton verification | Deploy skeleton through both pipelines to dev. **AC (M1 gate):** browser loads SPA over HTTPS via ALB; `/readyz` green against RDS; logs visible in CloudWatch. | P2-01…P2-04 | 0.5 | — |

**Phase total: 6.5 days**

---

## 6. Phase 3 — Authentication, Sessions, RBAC

| ID | Task | Description & acceptance criteria | Depends on | Est. | Refs |
|---|---|---|---|---|---|
| P3-01 | Session infrastructure | `express-session` + `connect-pg-simple`; cookie `HttpOnly; Secure; SameSite=Lax`, host-only; session secret from config; daily expired-session cleanup job. **AC:** cookie attributes verified in Playwright; session survives task restart (stored in Postgres). | P2-04 | 1 | NFR-201, D§7.2 |
| P3-02 | Google OIDC login | `openid-client` Authorization Code + PKCE; state/nonce in pre-auth session; ID token verification; optional `hd` domain check; user upsert on `(idp, idp_subject)`; session ID regeneration on login; **OIDC configuration loaded at runtime from settings/Secrets Manager with cache invalidation on change — no task restart (D§7.1, FR-180 #6); boot with no IdP configured serves setup-mode routes only**. **AC:** replayed `state` rejected; new user created with `VIEW_ONLY`; config change takes effect without restart. | P3-01 | 2.5 | FR-160/161, FR-180 #6, D§7.1 |
| P3-03 | Microsoft OIDC login | Same flow against tenant-specific Entra ID issuer (**tenant ID from runtime settings — entered in the setup wizard or Identity Providers section; no longer a pre-deployment blocker**). Guest-account policy decision still external (Design open item 1, narrowed). **AC:** account from a foreign tenant rejected. | P3-02 | 1 | FR-160, D§7.1 |
| P3-04 | Idle and absolute timeout | `SessionGuard`: 60-min rolling idle check on `lastActivityAt`, 12-h absolute on `loginAt`; 401 + session destroy on breach. **AC:** integration test with clock manipulation: request at 59 min extends; request at 61 min returns 401. | P3-01 | 1 | NFR-202, D§7.3 |
| P3-05 | Client session UX | 55-min idle warning modal with "Stay signed in" (calls `/me`); global 401 handler redirects to login; login page with Google/Microsoft buttons. **AC:** Playwright test covers warn-and-extend and timeout-redirect paths. | P3-02, P3-04 | 1 | NFR-202 |
| P3-06 | CSRF protection | Origin/Referer validation + required `X-Requested-With` header on all mutations; CORS disabled. **AC:** mutation without the header returns 403; cross-origin form POST rejected. | P3-01 | 0.5 | D§7.4 |
| P3-07 | RBAC guards | `@Roles` decorator + `RolesGuard`; deny-by-default for undecorated routes (startup assertion that every route carries `@Roles` or `@Public`). **AC:** unit tests for all three roles across a representative route matrix; undecorated route fails app startup in test. | P3-02 | 1 | FR-165/166, D§8 |
| P3-08 | Audit interceptor | Interceptor on mutating routes writing `audit_log` in-transaction: actor, action, entity, before/after diff (secret fields redacted), IP. **AC:** asset update produces one audit row with correct diff; DB role cannot DELETE from `audit_log`. | P2-03, P3-07 | 1.5 | NFR-206, D§4.2 |
| P3-09 | `/me` + preferences API | `GET /me`, `PATCH /me/preferences` (theme, email opt-in) persisted in `users.preferences`. **AC:** preference set in one browser is returned after login in another. | P3-02 | 0.5 | FR-176/177 |

**Phase total: 10 days**

---

## 7. Phase 4 — Core Asset Management

| ID | Task | Description & acceptance criteria | Depends on | Est. | Refs |
|---|---|---|---|---|---|
| P4-01 | Schema migration: core entities | Prisma models + migration for `manufacturers`, `assets`, `purchases`, `warranties`, `workspace_employees`, `app_settings` per D§5.1, including constraints, indexes, the `AST-` identity sequence, the warranty-`NONE` CHECK (dates null iff type `NONE`), the `status <> 'DECOMMISSIONED' OR assigned_to IS NULL` backstop (D§5.4), and seed rows for `lifecycle_months` (36) and `residual_value` (0.00). **AC:** migration applies cleanly to empty DB and to a seeded dev DB; warranty CHECK rejects `NONE`-with-dates and non-`NONE`-without-dates at the DB level. | P2-03 | 1.5 | D§5.1/5.4, FR-110 |
| P4-02 | Manufacturer seed + management API | Seed script with the FR-102 lists (category-tagged); App Admin CRUD endpoints (add/edit/deactivate). **AC:** dropdown source filters by category; deactivated manufacturer hidden from new assets but retained on existing ones. | P4-01, P3-07 | 1 | FR-102 |
| P4-03 | Spec schemas (zod discriminated union) | Category-keyed spec validation per FR-103; unknown fields rejected; conditional requirements (IMEI for phones, etc.). **AC:** unit tests cover every category's valid/invalid payloads. | P4-01 | 1 | FR-103, D§5.2 |
| P4-04 | Asset API | `GET/POST /assets`, `GET/PATCH /assets/{id}` with pagination, whitelisted filters/sorts, purchase + warranty nested writes in one transaction; warranty-`NONE` validation in zod (dates omitted iff `None`, per FR-110); **FR-105 status/assignment invariants in the service layer (auto `IN_STOCK`↔`ASSIGNED` transitions; direct `DECOMMISSIONED` writes and assignment to decommissioned assets rejected)**; serial-number uniqueness surfaced as a friendly 409. No DELETE. **AC:** contract tests against OpenAPI; write endpoints reject View Only (AC-01, API-level test); AC-11 validation cases pass; each FR-105 transition rule covered by integration test. | P4-02, P4-03, P3-07 | 3 | FR-100–111, FR-105, D§5.4 |
| P4-05 | Depreciation SQL + parity tests | Depreciation expression per D§5.3 parameterized by `lifecycle_months` **and `residual_value`** from settings, with injectable `compute_date` (used live, for the FR-155 freeze, **and for FR-135 #4 horizon projections**); **effective parameters resolved via the D§5.5 schedule join once P4-09 lands**; TypeScript mirror; boundary unit tests (months 0/L−1/L/L+1 for default and changed settings, nonzero residual, **each parameter source — asset schedule, category schedule, global fallback — including percentage residuals converted per asset price (AC-13)**, refurbished purchase, future purchase date rejected). **AC:** SQL and TS implementations agree on a 500-case property table spanning multiple `L`/`R` values and parameter sources (AC-02, AC-12, AC-13). | P4-01 | 2 | FR-111/112, DEC-01/02/07, D§5.3/5.5 |
| P4-06 | Asset list UI | `DataTable` (TanStack Table): sort, filter controls, pagination, URL-serialized state, `StatusBadge` severity per D§11.5; **row multi-select + bulk-actions bar for schedule apply/clear (HR/App Admin) with applied/skipped result surfacing (FR-112 #2, D§11.4)**. **AC:** filter state survives navigate-away-and-back; badge colors match warranty/lifecycle boundaries; bulk apply over a mixed selection shows skipped decommissioned assets. | P0-03, P4-04, P4-09 | 2.5 | FR-112/135/137, D§11.4/11.5 |
| P4-07 | Asset form UI | Multi-step form (Details → Specs → Purchase & Warranty → Attachments placeholder); category-driven dynamic spec fields; manufacturer dropdown with "Other" free-text; inline validation; unsaved-changes warning. **AC:** switching category swaps spec fields without losing common-field input; Playwright covers create + edit for all four categories. | P4-04, P4-06 | 2.5 | FR-104, NFR-212 |
| P4-08 | Asset detail page | Full record view: computed age, lifecycle date, current value; **effective depreciation schedule name + source (asset/category/global) with an assignment control for HR/App Admins (FR-112 #3)**; assignment control ("Assigned to" typeahead — wired to employees API in P8-03, stubbed until then); status transitions; audit-visible timestamps. **AC:** computed values match P4-05 fixtures; schedule source updates when an override is set or cleared. | P4-04, P4-05, P4-09 | 2 | FR-101/111/112 |
| P4-09 *(new in v1.3)* | Depreciation schedule schema + API + resolution | Prisma migration: `depreciation_schedules`, `category_schedule_assignments` (category PK = one-per-category), nullable `assets.depreciation_schedule_id` FK + index (D§5.1); schedule CRUD with validation bounds (life 1–120, residual USD ≥ 0 or percent 0–100) and archive guarded by usage; category assignment upsert/clear endpoints; `POST /assets/bulk/schedule` transactional bulk apply/clear with decommissioned-skip counting and single audit row (FR-112 #6); D§5.5 resolution join wired into the shared depreciation expression and all its consumers; freeze path (P8-01) uses effective parameters. **AC:** precedence matrix integration test (asset > category > global, AC-13); archive/delete rejected while assigned; bulk apply skips decommissioned assets and audits counts; lifecycle end dates and notification rows unchanged by any schedule operation (DEC-07); frozen book values unchanged by schedule changes. | P4-04, P4-05, P3-07, P3-08 | 2.5 | FR-112, FR-180 #7, DEC-07, D§5.1/5.5/6.2 |

**Phase total: 18 days**

---

## 8. Phase 5 — Attachments

| ID | Task | Description & acceptance criteria | Depends on | Est. | Refs |
|---|---|---|---|---|---|
| P5-01 | Attachment schema + presigned upload API | `attachments` table; `POST /assets/{id}/attachments` validating type/size/count, creating `PENDING` row, returning 5-min presigned PUT for `attachments/{asset_id}/{uuid}`. **AC:** 26 MB request rejected pre-signing; 21st attachment rejected. | P4-04, P1-08 | 1.5 | FR-120–122 |
| P5-02 | ClamAV Lambda | Container-image Lambda (ClamAV + definitions baked in), S3 `ObjectCreated` trigger, magic-byte content-type verification, tags object `scan=clean\|infected`, moves infected objects to quarantine prefix. Terraform module + weekly image-rebuild workflow for definition refresh. **AC:** EICAR test file lands in quarantine and is tagged infected; mismatched magic bytes marked failed. | P1-08, P1-11 | 2.5 | FR-123, D§12 |
| P5-03 | Scan-status sweep job | 5-min cron reading S3 tags for `PENDING` rows, updating `scan_status`; advisory-lock wrapped. **AC:** EICAR upload transitions PENDING→INFECTED within one sweep; UI blocks download. | P5-01, P5-02 | 1 | D§12 |
| P5-04 | Download + delete API | `POST /attachments/{id}/download-url` (authz + `CLEAN` check, 5-min presigned GET with attachment disposition); `DELETE` for HR/App Admin (row soft delete + S3 delete). **AC:** presigned URL expires (verified after 6 min); non-clean attachment returns 409. | P5-01, P5-03 | 1 | FR-122 |
| P5-05 | Attachment UI | Upload panel on asset form/detail: drag-drop, direct-to-S3 PUT, progress, "Scanning…" state, thumbnail/list view, download and delete with confirmation. CSP `connect-src` updated for the bucket origin. **AC:** Playwright covers upload→scan→download happy path (scan stubbed in test env). | P5-04, P4-08 | 2 | FR-120, D§14 |

**Phase total: 8 days**

---

## 9. Phase 6 — Notifications

| ID | Task | Description & acceptance criteria | Depends on | Est. | Refs |
|---|---|---|---|---|---|
| P6-01 | Notification schema + generation job | `notifications` table with the `(asset_id, event_type, interval_label)` unique constraint; daily 02:00 UTC job per D§10 with `<= today` catch-up and `ON CONFLICT DO NOTHING`; interval offsets read from `notification_intervals` setting (FR-142); warranty events skipped for `NONE`-type warranties and decommissioned assets excluded (FR-141); advisory lock. **AC:** integration test runs the job twice over a fixture set engineered for every interval — row counts identical after second run (AC-03); a "missed day" scenario still produces the notification; `NONE`-warranty and decommissioned fixtures produce no corresponding rows (AC-11). | P4-05 | 2 | FR-140–142/145, D§10 |
| P6-02 | SES digest email | One digest per opted-in HR/App Admin per run listing newly created notifications; `email_sent_at` stamping; SES via SDK v3. ~~Blocked on SES identity confirmation (Design open item 2).~~ Unblocked 2026-07-17: identity is `no-reply@avroassets.com` (stakeholder). **AC:** opt-out user receives nothing; digest renders asset tag, event type, event date. | P6-01, P3-09 | 1.5 | FR-143 |
| P6-03 | Notification API + state machine | List (filter by status), `acknowledge`, `clear`, `clear-acknowledged`; OPEN→ACKNOWLEDGED→CLEARED transitions with actor/timestamp; cleared rows queryable by App Admin. **AC:** invalid transitions return 409; acknowledgment records actor. | P6-01, P3-07 | 1 | FR-144 |
| P6-04 | Notification UI | Bell with OPEN count in header; landing-page panel (OPEN + ACKNOWLEDGED) with acknowledge/clear/bulk-clear controls and optimistic updates; App Admin audit view of cleared notifications. **AC:** Playwright covers acknowledge and bulk clear; count updates without reload. | P6-03 | 1.5 | FR-130/144 |

**Phase total: 6 days**

---

## 10. Phase 7 — Dashboard and Reports

| ID | Task | Description & acceptance criteria | Depends on | Est. | Refs |
|---|---|---|---|---|---|
| P7-01 | Dashboard aggregate API | `GET /dashboard/summary` (counts, original + depreciated totals, per-category values, status breakdown, inactive-assignee flags) and `GET /dashboard/charts` (value-over-time series, category donut, age histogram, 6-month expiration timeline). Decommissioned assets excluded from active totals. **AC:** aggregates match hand-computed values on the seed fixture. | P4-05, P6-01 | 2 | FR-130/131 |
| P7-02 | Dashboard UI | Landing page per FR-130: summary cards, four Recharts visualizations, notification panel (from P6-04), color-coded indicators; tiles link to pre-filtered asset list. Both themes. **AC:** clicking a category card opens `/assets?category=…` with the filter applied. | P7-01, P6-04, P4-06 | 2.5 | FR-130–132 |
| P7-03 | Report queries + CSV export | Eight report endpoints per FR-135 with whitelisted sort/filter parameters and `?format=csv` streaming export. Depreciation schedule report includes per-asset monthly table, **effective schedule name/source per row, and projected values at the fixed +3/6/12/18/24/36-month horizons — the D§5.3 expression evaluated per horizon with each asset's effective schedule (D§5.5), residual floor respected, decommissioned assets excluded, with per-category subtotals and grand totals per horizon (FR-135 #4, AC-14)** — plus the portfolio projection chart. Warranty report lists `None`-type assets separately (FR-135 #5). Decommission report: sold gain/loss (`sale_price − book_value_at_decommission`), disposed book value + disposal cost as separate columns, write-off losses (FR-155/156); **buyer contact columns redacted for View Only callers in both JSON and CSV (NFR-207, D§14a)**. **AC:** each report validated against seed fixtures, including hand-computed horizon values for one asset per parameter source and a residual-floor case (AC-14); contract test asserts View Only response/export contains no buyer contact fields. | P4-05, P4-04, P4-09 | 4.5 | FR-135, FR-112, FR-155/156, NFR-207 |
| P7-04 | Report UI | Report pages sharing the `DataTable` + one chart per report (FR-136); filter/sort state in URL params; export button. **AC:** Playwright covers filter + sort + export on two representative reports; state survives navigation (FR-137). | P7-03, P4-06 | 2.5 | FR-135–137 |

**Phase total: 11.5 days**

---

## 11. Phase 8 — Decommissioning, Workspace Sync, Settings, Profile

| ID | Task | Description & acceptance criteria | Depends on | Est. | Refs |
|---|---|---|---|---|---|
| P8-01 | Decommission schema + API | `decommissions` table with conditional CHECK constraints for all three branches; `POST /assets/{id}/decommission` in one transaction: validate SOLD/DISPOSED/**WRITTEN_OFF** required fields (zod; write-off requires date + circumstances, remote-wipe flag for storage-bearing devices per FR-156), compute `book_value_at_decommission` **as of the entered sale/disposal/write-off date** (D§5.3), set status `DECOMMISSIONED`, clear `assigned_to`; App Admin-only `PATCH` corrections (audited) that **recompute and re-freeze book value when the event date changes** (FR-155); archive flag. Attachment uploads with `context=DECOMMISSION` (receipts, certificates). **AC:** SOLD without any buyer contact rejected (AC-07); WRITTEN_OFF without circumstances rejected; HR Admin write to a decommissioned asset returns 403; frozen book value unaffected by later settings changes (AC-12) and re-frozen on audited date correction. | P4-04, P5-01, P3-08 | 3 | FR-150–156 |
| P8-02 | Decommission UI | Guided three-branch workflow (Sold/Disposed/Written Off — write-off entry offered for `Lost/Stolen` assets) with confirmation step showing book value and computed gain/loss; parts-included multi-select; receipt upload; read-only decommissioned asset view. **AC:** Playwright covers all three branches end to end. | P8-01, P5-05 | 2.5 | FR-150–156, NFR-212 |
| P8-03 | Workspace sync service | `googleapis` Directory API sync per D§9: pagination, upsert on `google_id`, deactivate absent/suspended, daily cron + advisory lock, inactive-assignee flagging (no auto-clear). Employees typeahead API (`active` only); wire into P4-08 assignment control. **AC:** fixture-driven test — suspended upstream user becomes inactive, their assets flagged, dropdown excludes them. | P4-01, P2-04 | 2.5 | FR-170–172, D§9 |
| P8-04 | System Settings — integrations | App Admin pages/APIs: AI provider keys (write-only, masked read, "Test connection" probes per D§13), DB connection fields with test action, Workspace config (service-account key upload write-only, delegated admin, domain, schedule, "Sync now"); **Identity Providers section (FR-180 #6): per-provider enable/disable with at-least-one-enabled enforcement, credential fields, provider setup instructions, "Validate sign-in" action (D§7.1)**; **Logging section (FR-182): destination selector (CloudWatch default / SMB / S3) with credential dialogs, "Test connection" probe write, folder-structure provisioning, app-log retention setting (default 90 d)**. All secrets written to Secrets Manager via task role; settings changes audited with values redacted. **AC:** saved key never returned by any API (asserted in contract test); audit row reads "changed" only; disabling the last enabled IdP rejected; unreachable SMB host fails "Test connection" cleanly. | P3-07, P3-08, P8-03 | 4 | FR-180/181/182, D§13 |
| P8-05 | System Settings — application + user management | Lifecycle months, **residual value (DEC-02)**, notification intervals, currency, manufacturer management (reuses P4-02), session-timeout display; **Depreciation Schedules section (FR-180 #7): schedule CRUD UI with usage display (category assignments + asset counts), archive action, one-per-category assignment control with clear-to-global, FR-180 #5 fallback cross-reference (reuses P4-09 APIs)**; user list with role assignment and deactivation (deactivated users rejected at OIDC callback). **AC:** changing lifecycle months to 24 shifts lifecycle dates, notifications, and depreciation in reports while frozen book values on existing decommissions are unchanged (AC-12); category assignment enforces one-per-category and archive is blocked while assigned (AC-13); deactivated user cannot log in. | P8-04, P4-09 | 2.5 | FR-165/180 #7, DEC-01/02/07 |
| P8-06 | Bottom-left user menu + profile page | Sidebar-anchored popover per FR-175 (Profile, System Settings for App Admins, Sign out); profile page with theme toggle (light/dark/system) and email opt-in, persisted server-side; pre-hydration theme script per D§11.3. **AC:** View Only user sees no Settings link and gets 403 at the route; no theme flash on reload (verified visually + Playwright). | P3-09, P3-07 | 1.5 | FR-175–177 |
| P8-07 | Dark theme pass | Apply navy token palette (D§11.3) across all pages; WCAG 2.1 AA contrast verification of every token pairing; chart color adjustments per theme. **AC:** axe-core scan (via `@axe-core/playwright`) reports no contrast violations on dashboard, asset list, asset form, and one report page in both themes. | P7-02, P8-06 | 1.5 | NFR-211 |
| P8-08 *(new in v1.2)* | Log rotation/export job | Daily advisory-locked job (00:30 UTC) exporting the previous UTC day per log group from CloudWatch to the configured destination as `application-/audit-YYYY-MM-DD.ndjson.gz` via S3 SDK (SSE requested) or SMB client (`@marsaud/smb2`); name-based idempotence; walk-back catch-up for missed days; failure surfacing in the Logging section with last-successful-export time; `log_export_failed` metric. **AC:** fixture day exported exactly once across two runs; missed day caught up; forced failure surfaces in settings and increments the alarm metric (integration tests per NFR-227). | P8-04, P1-10 | 2 | FR-182, NFR-227, D§18 |
| P8-09 *(new in v1.2)* | First-run setup wizard — setup mode + guided flow | Setup-mode guard and redirect; one-time setup-token gate (constant-time compare, rate-limited, 72-h expiry, invalidated on completion); step state machine with session-then-DB persistence and setup action log; **Let's Get Started** prerequisites page with live detection and mode choice; environment-check, Database (schema verify / consent-initialize per FR-184 #3), Object-storage (identify or verify-or-create bucket with INF-307 controls), and Logging (CloudWatch verify-or-create provisioning) steps; SSO provider setup pages (instructions, copyable redirect URL/origin, per-provider fields, "Validate sign-in"); admin-account binding and first-App-Admin grant on completion; deferrable steps + System Settings banners; per-section re-run from System Settings. **AC:** fresh deployment completes guided setup for each logging option and each SSO path; invalid/expired/reused token rejected; provisioners idempotent against empty and Terraform-provisioned environments; completing setup grants App Admin exactly once. | P3-02, P8-04, P2-04 | 3.5 | FR-183/184, FR-161, D§13a |
| P8-10 *(new in v1.2)* | Automatic setup mode + completion page | Temporary-credential session (assumable role via STS preferred; session-memory only, capped at token lifetime, never persisted or logged); automatic-mode orchestrator executing all automatable steps with **pause-at-SSO / resume-on-validate**; end-to-end self-verification suite; **"Congratulations — Setup is Complete!"** page: per-step report (installer vs. administrator), downloadable setup action log, generated least-privilege runtime IAM policy JSON from the shared D§16 template populated with the run's actual ARNs, and temporary-privilege revocation instructions. **AC:** automatic mode completes against a fixture account, pauses at SSO, resumes on "Validate sign-in"; policy JSON references only ARNs created in that run (unit-tested against the template); temporary credentials unusable after completion. | P8-09 | 2.5 | FR-183 #7/#8, NFR-204/205, D§13a/16 |

**Phase total: 25.5 days**

---

## 12. Phase 9 — Full Test Suites and Pipeline Completion

| ID | Task | Description & acceptance criteria | Depends on | Est. | Refs |
|---|---|---|---|---|---|
| P9-01 | Seed/fixture script | Deterministic seed producing assets in all categories with purchase/warranty dates hitting every notification interval and depreciation boundary; **schedule fixtures: at least one schedule per residual type, one category assignment, one asset-level override, and one asset whose residual floor falls inside the 36-month horizon (AC-13/AC-14)**; used by integration, e2e, and report tests. **AC:** re-running the seed is idempotent. | P4-01, P4-09 | 1 | D§19 |
| P9-02 | Integration suite completion | Postgres-container tests: report aggregations, notification dedupe (AC-03), warranty-`NONE` and decommissioned-asset notification exclusions (AC-11), session timeout (AC-05), RBAC matrix (negative cases per role per endpoint group, AC-01), decommission validation across all three branches, book-value freeze vs. settings changes (AC-12), **schedule precedence matrix, bulk apply with skip reporting, archive guards, and lifecycle/notification invariance (AC-13); horizon projections vs. hand-computed fixtures with subtotal consistency (AC-14)**, View Only buyer-PII redaction (NFR-207), audit rows; **exception log/trace correlation (NFR-225), log-export idempotence and catch-up (NFR-227), setup provisioner idempotence (FR-183)**. **AC:** suite runs in app-ci under 10 minutes. | P9-01 + feature phases | 4 | D§19 |
| P9-03 | Playwright regression suite | Full e2e suite implementing acceptance criteria AC-01…AC-07 (AC-11/AC-12 are covered at the integration layer in P9-02; AC-08…AC-10 by pipeline evidence): login (test-only OIDC issuer), asset CRUD, decommission all three branches, reports, notifications, session timeout, theme persistence, cookie attribute assertions, cross-browser URL reuse check; **setup wizard in guided and automatic modes (token gate, pause-at-SSO/resume, completion page contents — FR-183) and route error boundaries on injected failures (NFR-215)**. **AC:** suite green in app-ci on every PR. | P9-01 + feature phases | 3.5 | Req §14, D§19 |
| P9-04 | ZAP integration | ZAP baseline scan in app-ci against the composed stack with a tuned policy file (fail on WARN+ per agreed policy); weekly scheduled workflow running ZAP full active scan against dev. Blocked on Design open item 5 (scan target decision). **AC:** baseline job fails the pipeline when a security header is removed (verified by test PR). | P0-06, P2-05 | 1.5 | CI-405, NFR-224 |
| P9-05 | Infra plan-test completion | Terratest assertions per D§17.2 (RDS flags, S3 public-access block, SG spec match, ALB TLS policy) + preflight checks as reusable Go/test code. **AC:** each assertion demonstrated to fail on a deliberately broken plan. | P2-02 | 2 | CI-411 |
| P9-06 | Dependabot + scheduled scans | Dependabot for npm, Docker, GitHub Actions, Terraform; weekly Trivy re-scan of the deployed image tag. **AC:** Dependabot PRs flow through the full pipeline. | P0-06 | 0.5 | NFR-200 |

**Phase total: 12.5 days**

---

## 13. Phase 10 — Hardening and Launch

| ID | Task | Description & acceptance criteria | Depends on | Est. | Refs |
|---|---|---|---|---|---|
| P10-01 | Security review + OWASP checklist | Structured review against the NFR-200 control table: headers, CSP, cookie flags, rate limiting (`@nestjs/throttler` config), injection review, authz spot-checks, secrets audit (grep + gitleaks history scan); **explicit review items for the setup-token gate and the automatic-mode temporary-credential path (no persistence, no logging, discard-and-invalidate — D§13a/D§20)**. Findings tracked to closure. **AC:** signed-off checklist; zero open HIGH findings. | All feature phases | 2 | NFR-200–205, FR-183 |
| P10-02 | Prod environment stand-up | Apply `envs/prod` via infra pipeline with environment approval; **run the first-run setup wizard (P8-09/P8-10) for application configuration — OIDC clients, logging, storage are wizard-driven rather than manual**; SES production access, Route 53 records, alarm subscriptions remain console/IaC actions. **AC:** M5 smoke checks pass in prod; setup completion page evidence (report + policy JSON) attached to the release record. | P2-02, P9-05, P8-10 | 1 | INF-3xx, FR-183 |
| P10-03 | Backup/restore drill | Restore a prod RDS snapshot to a scratch instance; point a scratch task at it; verify data integrity. Document RTO achieved vs. 4-h target. **AC:** documented drill meeting RPO/RTO (NFR-221). | P10-02 | 1 | NFR-221 |
| P10-04 | Runbook + admin documentation | Operations runbook: deploy/rollback procedure, alarm response, secret rotation, Workspace key rotation, ECS Exec access procedure, restore procedure, **setup-token generation/regeneration, and temporary-setup-privilege grant/revocation (FR-183 #7/#8)**. Admin guide: settings (incl. lifecycle/residual-value implications for reports, **logging destinations and retention, identity providers**), roles, decommission workflow (all three branches), **both setup modes**. **AC:** a team member not involved in writing executes a rollback from the runbook alone (NFR-223). | P10-02 | 2 | NFR-223, FR-183 |
| P10-05 | Acceptance test execution in prod | Execute Requirements §14 criteria AC-01…AC-14 against production: AC-01…AC-07 run directly; AC-08…AC-10 verified via pipeline history and AWS console/CLI evidence; AC-11…AC-14 verified via integration-suite evidence plus prod spot checks (warranty-`None` asset, lifecycle-setting change on a scratch record, a category-schedule assignment and horizon-report check on scratch records). **AC:** all 14 pass; evidence attached to the release record. | P10-01…P10-04 | 1 | Req §14 |
| P10-06 | Initial data load + role assignment | Run Workspace sync; App Admin assigns HR Admin roles; import/enter existing asset inventory (CSV import is out of scope — manual entry or a one-off seed script from a spreadsheet, decided with the business). **AC:** all current company devices entered; dashboard totals confirmed by the business owner. | P10-05 | 1 | — |

**Phase total: 8 days**

---

## 14. Summary and Sequencing

| Phase | Days | Parallelizable with |
|---|---|---|
| P0 Foundations | 8.5 | P1 |
| P1 Infrastructure | 12 | P0, P3 (partially) |
| P2 Pipeline + skeleton | 6.5 | — (M1 gate) |
| P3 Auth/RBAC | 10 | P1 tail, P4 schema work |
| P4 Core assets | 18 | P5 Lambda work |
| P5 Attachments | 8 | P6 |
| P6 Notifications | 6 | P5, P7 API |
| P7 Dashboard/reports | 11.5 | P8 |
| P8 Decommission/settings/sync/setup wizard | 25.5 | P7 |
| P9 Test/pipeline completion | 12.5 | ongoing from P4 onward |
| P10 Hardening/launch | 8 | — |
| **Total** | **126.5 engineer-days** | |

With 2 engineers plus part-time DevOps and realistic parallelization, plan for roughly **13–15 calendar weeks**, including a ~15% buffer for review cycles, the external blockers below, and rework from the security review.

### Critical path

P0-01 → P0-04 → P0-06 → P2-01 → P2-02 → P2-05 (M1) → P3-02 → P4-04 → P4-09 → P7-03 → P8-04 → P8-09 → P8-10 → P9-03 → P10-01 → P10-05.

*(v1.2: the setup wizard joins the critical path because P10-02 prod stand-up now runs it for application configuration. v1.3: P4-09 joins because the depreciation report's horizon projections depend on the schedule resolution layer.)*

### External blockers (resolve before the dependent task starts)

| Blocker | Blocks | Owner |
|---|---|---|
| ~~Domain name + SES sending identity confirmation~~ Resolved 2026-07-17: `avroassets.com` (zone `Z0694811WPAM4YV8TQ17`), dev at `dev.app.avroassets.com`, prod at `app.avroassets.com`, SES identity `no-reply@avroassets.com` (Design open item 2 closed) | P1-04, P6-02 | Business |
| Microsoft Entra guest-account policy (Design open item 1, narrowed in v1.2 — the tenant ID is now runtime input via the setup wizard/settings, FR-183/FR-180 #6) | P3-03 | IT |
| ZAP active-scan target decision (Design open item 5) | P9-04 scheduled scan | Dev team |
| Interface VPC endpoints vs. NAT-only decision (Design open item 3) | P1-02 final config | Architecture review |

*Closed since v1.0:* finance sign-off on depreciation treatment (formerly Design open item 4) — resolved by DEC-02: residual value is a configurable setting defaulting to $0.00, so P7-03 is no longer blocked.

---

## 15. Changelog — v1.0 → v1.1

1. **Header/M5** — rebased on Requirements v1.1 / Design v1.1; milestone exit criteria reference AC-01…AC-12.
2. **P1-08** — noncurrent-version expiration + delete-marker cleanup added to the attachments bucket (NFR-207 purge, Design §12).
3. **P4-01** — migration now includes the warranty-`NONE` CHECK, the FR-105 decommissioned-implies-unassigned backstop, and the `residual_value` settings seed.
4. **P4-04** (+0.5d) — warranty-`NONE` zod validation (AC-11) and FR-105 status/assignment invariants added.
5. **P4-05** (+0.5d) — depreciation parameterized by `residual_value` with injectable `compute_date`; boundary tests generalized to configurable `L`/`R` (AC-02, AC-12).
6. **P6-01** — configurable interval offsets (FR-142); warranty-`NONE` and decommissioned-asset exclusions (FR-141, AC-11).
7. **P7-03** (+0.5d) — warranty report `None` section; decommission report columns per FR-155/156; View Only buyer-PII redaction (NFR-207).
8. **P8-01** (+0.5d) — `WRITTEN_OFF` branch (FR-156); book value computed as of the event date; re-freeze on audited date corrections (FR-155).
9. **P8-02** (+0.5d) — third workflow branch (Written Off) in the UI.
10. **P8-05** — residual-value setting (DEC-02); AC updated to AC-12 semantics (frozen values unchanged).
11. **P9-02/P9-03/P10-05** — test scope and prod acceptance execution remapped to AC-01…AC-12 with per-layer responsibility.
12. **P10-04** — runbook/admin-guide scope tied to NFR-223; covers all three decommission branches and settings implications.
13. **Blockers** — finance sign-off closed (DEC-02); SES blocker narrowed (DEC-03). Totals: P4 14, P7 10.5, P8 16; grand total 107 engineer-days (+2.5).
14. **Ref IDs** — P0-06, P2-01, and P9-04 now cite CI-405 (assigned in Requirements v1.1) instead of the unnumbered "CI §12.1".
15. **M3/M4 correction** — v1.0 mapped M3 to Phases 5–8 and M4 to Phase 9 while describing M4 as "Workspace sync, System Settings, profile/preferences, user management" (Phase 8 content). Remapped: M3 = Phases 5–7 plus decommissioning (P8-01/P8-02); M4 = remainder of Phase 8 plus Phase 9.

---

## 16. Changelog — v1.1 → v1.2

Rebase on Requirements v1.5 / Design v1.2 (see Requirements §17–§20 and Design §23 for rationale).

1. **Header/M4** — rebased; M4 exit criteria now include the setup wizard (both modes), Identity Providers and Logging settings sections, and the log export job.
2. **P0-07** (+1d) — NFR-215 error-type catalog and field-level validation errors; NFR-225 logging levels, logger-enforced redaction, exception/trace correlation; NFR-226 latency interceptor, EMF metrics, slow-request/slow-query warns.
3. **P0-08 (new, 1d)** — frontend route error boundaries, input preservation, error-message catalog, client-error reporting endpoint (NFR-215 #3/#4, D§11.6).
4. **P1-10** (+0.5d) — split app/audit log groups with app-managed retention; app error-rate and `log_export_failed` alarms; EMF dashboard widgets; setup-token secret and scoped log-provisioning IAM grants.
5. **P3-02** (+0.5d) — runtime-configurable OIDC with no-restart reload; setup-mode-only boot behavior when no IdP is configured.
6. **P3-03** — tenant ID moves from pre-deployment blocker to runtime input; blocker narrows to the guest-account policy.
7. **P8-04** (+1d) — Identity Providers section (FR-180 #6) and Logging destination/retention section (FR-182).
8. **P8-08 (new, 2d)** — daily log rotation/export job with idempotence, catch-up, and failure alarming (NFR-227).
9. **P8-09 (new, 3.5d)** — setup mode, token gate, Let's Get Started, guided steps (database/object-storage/logging provisioners, SSO provider pages, validate sign-in), first-App-Admin bootstrap, deferrable-step banners, per-section re-runs (FR-183, D§13a).
10. **P8-10 (new, 2.5d)** — automatic setup mode (temporary credentials, pause-at-SSO/resume orchestrator), self-verification, completion page with action report, downloadable log, and generated least-privilege IAM policy (FR-183 #7/#8).
11. **P9-02/P9-03** (+1d combined) — integration scope: log/trace correlation, export idempotence, provisioner idempotence; E2E scope: wizard both modes, error boundaries.
12. **P10-01** — explicit security-review items for the setup token and temporary-credential path.
13. **P10-02** — prod application configuration now wizard-driven; depends on P8-10; completion-page evidence attached to the release record.
14. **P10-04** (+0.5d) — runbook covers setup-token lifecycle and temporary-privilege grant/revocation; admin guide covers both setup modes, logging destinations, identity providers.
15. **Storage note** — the Requirements v1.3 JSON/DynamoDB change and its v1.4 reversal (DEC-06) net to zero task impact: P4-01, P4-05, P7-01/P7-03, P3-01, and P1-05 stand as scoped in v1.1.
16. **Totals** — P0 8.5, P1 12, P3 10, P8 25, P9 12, P10 8; grand total **120.5 engineer-days** (+13.5); calendar estimate 12–14 weeks. Critical path extended through P8-04 → P8-09 → P8-10.

---

## 17. Changelog — v1.2 → v1.3

Rebase on Requirements v1.6 / Design v1.3 (FinOps — see Requirements §21 and Design §24 for rationale).

1. **Header/M2** — rebased; M2 exit criteria include depreciation schedules with precedence resolution (FR-112).
2. **P4-09 (new, 2.5d)** — schedule schema (`depreciation_schedules`, `category_schedule_assignments`, asset FK), CRUD with validation bounds and usage-guarded archive, category assignment upsert/clear, transactional bulk apply/clear with skip counting and audit, D§5.5 resolution join wired into every depreciation consumer; DEC-07 invariance and AC-13 coverage.
3. **P4-05** (+0.5d) — boundary tests per parameter source (asset/category/global) incl. percentage residuals; `compute_date` gains the horizon use.
4. **P4-06** (+0.5d) — asset-list row multi-select + bulk schedule actions with applied/skipped surfacing.
5. **P4-08** (+0.5d) — effective schedule name/source display and assignment control on the asset detail page.
6. **P7-03** (+1d) — fixed-horizon (+3/6/12/18/24/36-month) projections with per-category subtotals, grand totals, residual floor, decommissioned exclusion, and schedule name/source columns (FR-135 #4, AC-14).
7. **P8-05** (+0.5d) — Depreciation Schedules settings section (FR-180 #7) reusing P4-09 APIs; AC extended to one-per-category and archive-guard checks.
8. **P9-01/P9-02** (+0.5d combined) — schedule seed fixtures (both residual types, category + asset assignments, residual-floor case); integration coverage for AC-13/AC-14.
9. **Totals** — P4 18, P7 11.5, P8 25.5, P9 12.5; grand total **126.5 engineer-days** (+6); calendar estimate 13–15 weeks. Critical path gains P4-09 before P7-03.

---

## 18. Changelog — v1.3 → v1.4

Rebase on Requirements v1.7 / Design v1.4 (stack modernization, TEC-003 — see Requirements §22 and Design §25).

1. **P0-02** — NestJS 11; Prisma 7 initialized with the `@prisma/adapter-pg` driver adapter.
2. **P0-03** — React 19, Tailwind CSS 4, React Router (latest per TEC-003).
3. **P0-04** — build image `node:24-alpine`, runtime distroless `nodejs24`; compose database service Postgres 18.
4. **P1-05** — RDS engine PostgreSQL 18.
5. **Totals unchanged** — no scope or estimate changes; grand total remains **126.5 engineer-days**, calendar estimate 13–15 weeks, critical path unchanged.