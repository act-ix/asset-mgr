# Asset Management Application

An internal web application for tracking physical corporate devices — smartphones, tablets, laptops, and desktops — including purchase and warranty details, employee assignment, straight-line depreciation, lifecycle status, notifications, and decommissioning.

**Project status:** Pre-development. Requirements (v1.7), design (v1.4), and task breakdown (v1.4) are baselined and ready for implementation. No application code exists yet.

---

## Table of Contents

- [Overview](#overview)
  - [Scope](#scope)
  - [Key Features](#key-features)
- [Documentation](#documentation)
- [Technology Stack](#technology-stack)
- [Architecture](#architecture)
- [Data Model](#data-model)
- [Roles and Access Control](#roles-and-access-control)
- [Planned Repository Layout](#planned-repository-layout)
- [Getting Started (Local Development)](#getting-started-local-development)
- [Deployment and CI/CD](#deployment-and-cicd)
- [Testing Strategy](#testing-strategy)
- [Security Posture](#security-posture)
- [Development Plan and Milestones](#development-plan-and-milestones)
- [Key Decisions](#key-decisions)
- [Open Items](#open-items)

---

## Overview

The application serves a small internal audience (3–5 concurrent users) and is deployed as a single Docker container on AWS ECS Fargate, backed by PostgreSQL on RDS. Users sign in via Google or Microsoft SSO (OpenID Connect); there are no local passwords.

### Scope

**In scope (v1):** asset CRUD, dashboards, eight standard reports with CSV export, warranty/lifecycle notifications, decommissioning workflows (Sold / Disposed / Written Off), SSO, role-based access control, Google Workspace user import, admin settings, AWS deployment, CI/CD.

**Out of scope (v1):** software license tracking, barcode/RFID scanning, native mobile apps, multi-tenancy, procurement workflows, CSV bulk import of assets.

### Key Features

- **Asset records** — four categories (Smartphone, Tablet, Laptop, Desktop) with category-specific spec fields, purchase and warranty details, unique serial numbers, and human-readable tags (`AST-000123`).
- **Assignment** — assets are assigned to employees imported from the Google Workspace directory (the sole source of the "Assigned to" list, per DEC-04).
- **Depreciation & FinOps** — straight-line, computed monthly. **Depreciation schedules** are first-class objects (useful life, residual as USD or percent) applicable to a single asset, to many assets via bulk update, or to an entire category (one schedule per category), resolving asset → category → global defaults (lifecycle duration 36 months / residual $0.00). Reports project asset values at 3/6/12/18/24/36-month horizons using each asset's effective schedule.
- **Dashboards** — counts, original vs. depreciated totals, category and status breakdowns, charts, and color-coded warranty/lifecycle indicators.
- **Notifications** — warranty-expiration and lifecycle-completion alerts at configurable intervals (default 6/3/2/1 months and at the event date), delivered in-app and via SES email digests, with acknowledge/clear workflow and duplicate suppression.
- **Decommissioning** — guided workflows for Sold, Disposed, and Written Off (Lost/Stolen), with book value frozen as of the sale/disposal/write-off date and realized gain/loss reporting.
- **Attachments** — receipts, warranty documents, and photos stored in S3 (SSE-KMS), scanned with ClamAV before becoming downloadable.
- **Auditability** — append-only audit log of authentication events, mutations, settings changes, and attachment access.
- **First-run setup wizard** — a token-gated guided workflow ("Let's Get Started" through "Congratulations — Setup is Complete!") covering database, object storage, logging, and SSO configuration, with an automatic mode that provisions everything itself (pausing only for the human-only SSO console steps) and a completion page presenting an action report and a generated least-privilege IAM runtime policy.
- **Configurable logging** — CloudWatch by default with configurable retention, or daily rotation/export to an SMB share or S3 bucket; structured logs with enforced redaction, error-rate alarming, and per-route latency metrics.
- **Theming** — light mode and a navy-based dark mode, both WCAG 2.1 AA compliant, persisted per user.

## Documentation

The four baselined documents are the authoritative sources for implementation; the FinOps ledger is a living operational record:

| Document | Purpose |
|---|---|
| [Requirements](docs/requirements.md) (v1.7) | Functional (FR), non-functional (NFR), infrastructure (INF), IaC (IAC), and CI/CD (CI) requirements; acceptance criteria AC-01…AC-14; normative decisions DEC-01…DEC-07; error-handling/logging NFRs, logging destinations, the first-run setup workflow, FinOps depreciation schedules (FR-112), and the version-currency policy (TEC-003) |
| [Design](docs/design.md) (v1.4) | Architecture, data model (authoritative schema), API design, auth/session handling, background jobs, setup-workflow design (§13a), schedule-resolution design (§5.5), AWS infrastructure, Terraform layout, CI/CD, observability, testing |
| [Task Breakdown](docs/tasks.md) (v1.4) | Phased implementation plan (P0–P10), milestones M1–M5, estimates (126.5 engineer-days), critical path, and external blockers |
| [Test Plan](docs/testplan.md) (v1.2) | Requirement-to-test traceability matrix (the inverse view: requirement → owning suite → test/evidence), non-automatable evidence procedures, and the M5 release-record process |
| [FinOps Ledger](docs/finops-ledger.md) (living) | Per-task development cost tracking — human-labor baseline ($200/hr), input/output tokens, AWS spend — with phase-end cost reports and scheduled cost-tooling re-evaluations |

Requirement IDs (e.g., `FR-110`), design sections (`D§5.1`), and task IDs (`P4-01`) are cross-referenced throughout; use them in commits and PRs for traceability.

Repository conventions for development and testing — binding for both AI agents and humans — live in [`AGENTS.md`](AGENTS.md) at the repo root.

## Technology Stack

The stack is committed per TEC-002 / DEC-05 — changes require a change request against the requirements baseline.

| Layer | Technology |
|---|---|
| Frontend | React 19 + TypeScript, Vite, Tailwind CSS 4 + shadcn/ui, TanStack Query v5, Recharts |
| Backend | Node.js 24 LTS, NestJS 11 (TypeScript), zod 4 validation |
| ORM / migrations | Prisma 7 (pure-TypeScript engine, `@prisma/adapter-pg`, versioned schema migrations) |
| Database | PostgreSQL 18 on AWS RDS |
| Auth | OpenID Connect (Authorization Code + PKCE) via `openid-client` — Google Identity and Microsoft Entra ID |
| Sessions | Server-side sessions in Postgres (`express-session` + `connect-pg-simple`) |
| File storage | AWS S3 with SSE-KMS; ClamAV scanning via Lambda |
| Email | AWS SES (`@aws-sdk/client-sesv2`) |
| Container | Single Docker image, multi-stage build, distroless runtime, non-root, deployed on ECS Fargate |
| IaC | Terraform ≥ 1.12 |
| CI/CD | GitHub Actions with OIDC federation to AWS (no long-lived keys) |

## Architecture

A single Node.js process serves the NestJS API under `/api/v1/*`, the compiled SPA for all other routes, and in-process cron jobs (daily notification sweep, daily Workspace sync) guarded by Postgres advisory locks.

```
Browser ──HTTPS/TLS 1.3──> ALB (public subnets)
                             │
                    ECS Fargate task (1×, 0.5 vCPU / 1 GB)
                    (private app subnets, egress via NAT)
                             │
                    RDS PostgreSQL 18 (private DB subnets, no NAT route)

Supporting: S3 (attachments) ──event──> Lambda (ClamAV)
            Secrets Manager · SES · CloudWatch · ECR · KMS · VPC endpoints
External:   Google OIDC · Microsoft Entra ID · Google Admin SDK Directory API
```

See [Design §3](docs/design.md#3-system-architecture) and [§15](docs/design.md#15-infrastructure-design) for the full architecture and network layout.

## Data Model

Core entities (authoritative schema in [Design §5](docs/design.md#5-data-model), managed by Prisma migrations):

- `users` — SSO application accounts with role and preferences
- `workspace_employees` — imported Google Workspace directory (assignment targets)
- `manufacturers` — seeded, category-tagged, admin-editable dropdown source
- `assets` — common fields plus category-specific specs in JSONB (validated by zod discriminated unions)
- `purchases` / `warranties` — one per asset; warranty dates required unless type is `None`
- `depreciation_schedules` / `category_schedule_assignments` — FinOps schedule objects (useful life, residual as USD or percent) assignable per asset (FK on `assets`), per category (one per category), or falling back to global defaults
- `attachments` — S3-backed with scan status (`PENDING` → `CLEAN` / `INFECTED`)
- `notifications` — unique per asset/event/interval (DB-enforced dedupe)
- `decommissions` — Sold / Disposed / Written Off details with frozen book value
- `audit_log` — append-only; the app role has no update/delete grants
- `app_settings` — non-secret configuration (lifecycle months, residual value, notification intervals); secrets live in AWS Secrets Manager

Depreciated values are computed at query time by a single parameterized SQL expression using each asset's effective schedule (asset → category → global precedence, Design §5.5); the only stored valuation is `book_value_at_decommission`, frozen when an asset is decommissioned and never re-priced by later setting or schedule changes.

## Roles and Access Control

Three roles at launch, enforced server-side on every endpoint, deny-by-default (FR-165/166):

| Capability | View Only | HR Admin | App Admin |
|---|---|---|---|
| View dashboards, assets, reports, notifications | ✔ | ✔ | ✔ |
| Create/edit assets, upload attachments | ✖ | ✔ | ✔ |
| Assign/unassign devices | ✖ | ✔ | ✔ |
| Decommission assets | ✖ | ✔ | ✔ |
| Acknowledge/clear notifications | ✖ | ✔ | ✔ |
| Export reports | ✔ | ✔ | ✔ |
| System Settings | ✖ | ✖ | ✔ |
| Manage user roles | ✖ | ✖ | ✔ |

First-time sign-ins get View Only; elevation requires an App Admin.

## Planned Repository Layout

Per P0-01, this is a monorepo:

```
asset-mgr/
├── app/                     # NestJS backend + React frontend (single image)
│   └── src/                 # backend modules per D§4.1; frontend per D§11.1
├── infra/                   # Terraform
│   ├── bootstrap/           # state bucket + lock table (applied once)
│   ├── modules/             # network, alb, ecs, rds, s3, secrets,
│   │                        # lambda-clamav, observability, iam-github-oidc
│   └── envs/                # dev/, prod/ (tfvars + backend config)
├── .github/workflows/       # app-ci.yml, infra-cd.yml, scheduled scans
└── docs/                    # requirements.md, design.md, tasks.md
```

## Getting Started (Local Development)

> Tooling is established in Phase 0 (P0-02…P0-05); the steps below reflect the committed design and will apply once scaffolding lands.

Prerequisites: Node.js 24 LTS, Docker + Docker Compose.

```bash
# install dependencies
npm install

# copy the environment template (gitignored .env for local secrets)
cp .env.example .env

# start the app + PostgreSQL 18 locally
docker compose up

# lint, type-check, and run all tests in one command
npm run verify
```

Database migrations run via `prisma migrate deploy` at container start. In deployed environments, all secrets come from AWS Secrets Manager — never from `.env` files or the task definition's plain environment.

## Deployment and CI/CD

Two GitHub Actions pipelines, both authenticating to AWS exclusively via OIDC federation (no AWS keys in GitHub Secrets):

1. **Application pipeline** (`app-ci.yml`, CI-405) — on PRs and pushes to `main`: lint + SAST (ESLint, tsc, Semgrep, gitleaks) → dependency scanning (npm audit, Trivy) → unit tests (≥ 80% coverage on changed code) → integration tests against a Postgres container → Playwright regression suite + ZAP baseline scan → multi-stage Docker build + Trivy image scan → push to ECR (on `main` only).
2. **Infrastructure pipeline** (`infra-cd.yml`, CI-410…412) — triggered only after a successful app pipeline run on `main`: Terraform static checks (fmt, validate, tflint, Checkov) → environment pre-flight checks → plan → automated plan assertions (Terratest) → apply (prod gated by required reviewer approval) → ECS service update → post-deploy smoke test with automatic rollback on failure.

Deployments are zero-downtime (new task healthy before old drains) with circuit-breaker rollback. Environments: `dev` and `prod`, composed from the same Terraform modules.

## Testing Strategy

| Layer | Tooling | Highlights |
|---|---|---|
| Unit | Jest (backend), Vitest (frontend) | Depreciation boundary math, notification interval logic, zod schemas, RBAC guard decisions |
| Integration | Jest + Postgres container | Report aggregations, notification dedupe, session timeouts, decommission validation, book-value freeze, PII redaction |
| Contract | OpenAPI spec assertions | Response shapes, error format, secret masking |
| E2E / regression | Playwright | Acceptance criteria AC-01…AC-07, both themes, all three roles |
| Security | Semgrep, Trivy, gitleaks, ZAP | Every pipeline run, plus weekly scheduled active scans |
| Infra | Checkov + Terratest plan assertions | Every infrastructure pipeline run |

Launch requires all 14 acceptance criteria (AC-01…AC-14, [Requirements §14](docs/requirements.md#14-acceptance-criteria)) to pass with attached evidence.

## Security Posture

- **OWASP Top 10 controls** — parameterized queries only, strict CSP (no `unsafe-inline`), server-side RBAC on every route, hardened distroless container (non-root, read-only rootfs).
- **Sessions** — opaque server-side session IDs in `HttpOnly; Secure; SameSite=Lax` cookies; never in URLs. 60-minute idle timeout (warning at 55), 12-hour absolute lifetime. CSRF defense in depth.
- **Encryption** — TLS 1.3 in transit (ALB through to RDS); KMS at rest across RDS, S3, Secrets Manager, and logs.
- **Secrets** — all in AWS Secrets Manager; CI/CD uses GitHub OIDC → STS temporary credentials; gitleaks blocks accidental commits.
- **Network** — least-privilege security groups; RDS in isolated subnets with no internet route; S3 public access fully blocked.
- **Privacy (NFR-207)** — buyer contact details visible to admins only and redacted from View Only report exports; no application data sent to AI providers in v1.
- **Audit** — append-only log with 1-year retention; decommission records retained ≥ 7 years.

## Development Plan and Milestones

Implementation proceeds in phases P0–P10 (~126.5 engineer-days, roughly 13–15 calendar weeks with two engineers plus part-time DevOps). See the [Task Breakdown](docs/tasks.md) for per-task detail.

| Milestone | Contents | Exit criteria |
|---|---|---|
| **M1 — Walking skeleton** | Repo/tooling, Terraform, deploy pipeline | Container deploys to dev via the full pipeline chain; Google login works; empty dashboard behind ALB over TLS 1.3 |
| **M2 — Core asset management** | Auth/RBAC, asset CRUD | Assets with specs, purchase, warranty; RBAC enforced; audit log writing |
| **M3 — Full feature set** | Attachments, notifications, dashboard, reports, decommissioning | All 8 reports; scanning pipeline; all three decommission branches |
| **M4 — Admin & integrations** | Workspace sync, System Settings, profile | Full test suites and pipeline completion |
| **M5 — Production launch** | Hardening, drills, acceptance | All 12 acceptance criteria pass in prod; runbook complete |

**Critical path:** P0-01 → P0-04 → P0-06 → P2-01 → P2-02 → P2-05 (M1) → P3-02 → P4-04 → P4-09 (depreciation schedules) → P7-03 → P8-04 → P8-09 → P8-10 (setup wizard) → P9-03 → P10-01 → P10-05.

**External blockers** (resolve before dependent tasks start): domain name + SES sending identity (blocks ALB/ACM and email work), Microsoft Entra guest-account policy (the tenant ID itself is now runtime input via the setup wizard), ZAP active-scan target decision, and the interface-VPC-endpoints vs. NAT-only decision.

## Key Decisions

Normative decisions from [Requirements §15](docs/requirements.md#15-decisions-formerly-open-questions); reversing any requires a change request:

- **DEC-01** — Lifecycle duration is a single global setting (default 36 months); per-category durations are out of scope for v1.
- **DEC-02** — Straight-line depreciation to a configurable global residual value, default $0.00.
- **DEC-03** — Email goes directly through AWS SES with a company-owned sending identity; no corporate mail relay.
- **DEC-04** — The "Assigned to" list comes solely from the Google Workspace directory import; SSO accounts are not merged into it.
- **DEC-05** — Backend is Node.js LTS + NestJS + Prisma; versions track TEC-003 (currently Node 24 LTS, NestJS 11, Prisma 7).
- **DEC-06** — Single relational engine: PostgreSQL on RDS (currently 18 per TEC-003); JSON-document storage, DynamoDB, and MySQL were considered and rejected (JSONB is used only for category-specific asset specs).
- **DEC-07** — Depreciation schedules (FR-112) govern valuation only; lifecycle completion and notifications stay on the single global lifecycle duration. Straight-line remains the only v1 method (the schedule object is method-extensible).

## Open Items

From [Design §21](docs/design.md#21-open-items-for-review):

1. Confirm the Microsoft Entra guest-account policy (the tenant ID is now entered at setup time).
2. Confirm the application domain name (ACM/Route 53) and SES sending identity.
3. Decide: keep interface VPC endpoints (~$22/month) or route AWS API calls through NAT.
4. Decide: weekly ZAP active scan against a persistent or ephemeral dev environment.
