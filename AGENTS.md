# AGENTS.md — Asset Management Application

Instructions for AI agents (and humans) working in this repository. Read this before making any change.

## 1. Source of Truth

The baselined documents govern all work. If code and docs disagree, the docs win; if you believe a doc is wrong, stop and raise it — do not silently deviate.

| Document | Version | Governs |
|---|---|---|
| `docs/requirements.md` | v1.8 | What to build (FR/NFR/INF/IAC/CI/TEC IDs, AC-01…AC-14, DEC-01…DEC-07) |
| `docs/design.md` | v1.5 | How to build it (schema D§5, API D§6, auth D§7, setup workflow D§13a) |
| `docs/tasks.md` | v1.4 | Work breakdown (P0-xx…P10-xx), dependencies, per-task acceptance criteria |
| `docs/testplan.md` | v1.3 | Requirement → test traceability matrix; M5 evidence procedure |

Precedence within requirements: the FR-165 role matrix is authoritative over any narrative text; Design §5 is the authoritative schema (Requirements §13 is informative only).

## 2. Working on a Task

> **TEMPORARY WORKING MODE (single-agent phase, stakeholder-approved 2026-07-17):** while development is single-threaded (one agent, no parallel work), committing **directly to `main`** is permitted — the branch/PR flow below is suspended. Commit messages must still cite task and requirement IDs, and every other rule in this file (tests, scanners, testplan updates, guardrails) still applies in full. **This exception expires the moment parallel agents are introduced: before starting any parallel work, remind the stakeholder to restore branch protection on `main` and revert to the one-task-one-branch-one-PR flow.**
>
> **Phase-5-scoped pre-approval (stakeholder, 2026-07-21):** deletion of agent-created *test objects* under the `attachments/` and `quarantine/` prefixes of the **dev** attachments bucket, created during Phase 5 AC verification (EICAR files etc.), is pre-approved. The S3-deletion guard still asks by design (S3 removals are never auto-allowed); cite this pre-approval when the ask fires, batch cleanup into as few commands as possible, and prefer the app's own delete API where it exercises a P5-04 AC anyway. Expires at Phase 5 completion. Nothing else in the bucket is covered.

- Work **one task ID at a time** (e.g., `P4-04`). Read the task row, its `Refs` (requirement IDs + design sections), and its dependencies before coding. Do not start a task whose dependencies are not merged.
- Branch naming: `p4-04-asset-api` (task ID + short slug). One task = one branch = one PR, squash-merged.
- Commit messages and PR descriptions must **cite the requirement IDs** they satisfy (e.g., `FR-110`, `NFR-225 #2`) and the task ID in the PR title: `P4-04: Asset CRUD API (FR-100–111)`.
- Definition of Done (from `docs/tasks.md` §1): reviewed PR, green required checks, tests for new logic, OpenAPI updated for API changes, schema changes as Prisma migrations, no new HIGH/CRITICAL scanner findings, task acceptance criteria verified by the **reviewer, not the author**.
- **Update `docs/testplan.md` in the same PR** that lands a covering test or evidence: fill the row's `Test / evidence reference` and `Status`. A PR claiming to satisfy a requirement without updating its matrix row is incomplete.
- **FinOps ledger (mandatory):** on completing any task, fill its row in `docs/finops-ledger.md` — agent wall-clock, model(s), **input tokens and output tokens (tracked separately)**, token cost, AWS cost delta, status + date — in the same commit that completes the task. **At each phase end, deliver a Phase Cost Report to the stakeholder** (per-task + phase totals in three categories: Estimated Human Labor at $200/hr, Total Input and Output Tokens with cost, AWS Hosting Costs), reconciled against the Cursor usage dashboard and Cost Explorer, and append it to the ledger's "Phase cost reports" section. See the ledger's Update protocol and report template.
- **Phase 4 trigger:** when starting the first Phase 4 task, surface the "Scheduled re-evaluations" section of `docs/finops-ledger.md` to the stakeholder (Graphify token-cost re-evaluation).
- **Model selection for delegation (stakeholder-approved 2026-07-17):** during the single-threaded phase, the primary session agent implements tasks directly — no coding subagents by default (subagents are for isolated side-work: exploration, reviews, worktree experiments). When delegation begins (parallel phase): **Sonnet-class thinking model is the workhorse** for spec-driven implementation (most tasks — the baselines carry the design decisions); **Opus-class is reserved for high-subtlety tasks** (depreciation SQL/TS parity P4-05, notification catch-up/dedupe semantics Phase 6, book-value freeze P8-02, setup-wizard orchestration P8-09/P8-10); fast/mechanical models for low-ambiguity bulk churn. Record actual model(s) in each task's FinOps ledger row; review cost-per-task by model in every Phase Cost Report and adjust the mix on evidence.

## 3. Repository Layout

```
app/                  # NestJS backend + React frontend (one Docker image)
  src/                # backend modules per D§4.1; frontend per D§11.1
  test/integration/   # Jest + Postgres container suites
  test/contract/      # OpenAPI contract tests
  test/fixtures/      # deterministic seed (P9-01) — use it, don't invent fixtures
  e2e/                # Playwright
infra/                # Terraform: bootstrap/, modules/, envs/{dev,prod}, test/
.github/workflows/    # app-ci.yml, infra-cd.yml, scheduled scans
docs/                 # the four baselines + README source material
```

## 4. Hard Rules (non-negotiable)

**Stack (TEC-002/003, DEC-05/06):** Node 24 LTS, NestJS 11, TypeScript strict, Prisma 7 (`@prisma/adapter-pg`), PostgreSQL 18 only (no MySQL, no DynamoDB, no engine abstraction), React 19 + Vite, Tailwind CSS 4 + shadcn/ui, TanStack Query v5, Recharts, zod 4. Versions track the latest stable per TEC-003 — a major-version change after scaffold is a change request. Do not add databases, ORMs, state libraries, or UI kits.

**Security:**
- No secrets anywhere in the repo, images, Terraform values, or task-definition plain `environment` — secrets live in AWS Secrets Manager only (NFR-204). `.env` is gitignored; `.env.example` carries keys with empty values.
- Parameterized queries via Prisma only; never string-built SQL (NFR-200).
- Every route carries `@Roles(...)` or `@Public` — undecorated routes must fail startup (FR-166). Server-side authz on every endpoint; UI hiding is never sufficient.
- No `dangerouslySetInnerHTML` (ESLint error). No tokens or session IDs in URLs (NFR-201).
- Never log secrets, session IDs, OIDC tokens, or buyer contact details; redaction lives in the logger config, not call sites (NFR-225 #6).

**Data:**
- Monetary values are `NUMERIC(12,2)` — never floats, in SQL or TypeScript arithmetic.
- Schema changes only via Prisma migrations; migrations must apply cleanly to both an empty and a seeded database (P4-01 AC).
- The audit log is append-only: the app DB role has no UPDATE/DELETE on `audit_log`; audit writes happen in the same transaction as the mutation (NFR-206, D§4.2).
- JSONB is used **only** for `assets.specs` (D§5.2). Everything else is normalized relational (DEC-06).
- Invariants that must hold at the DB level, not just app level: serial uniqueness (FR-101), notification dedupe `UNIQUE(asset_id, event_type, interval_label)` (FR-145), warranty-`NONE` CHECK (FR-110), `status <> 'DECOMMISSIONED' OR assigned_to IS NULL` (D§5.4).

**API:**
- All errors are RFC 7807 problem-details with `traceId`; business errors use stable `type` values from the registered catalog (NFR-215). Never return stack traces, SQL, or paths.
- zod validation with `.strict()` on every request DTO; unknown fields rejected; IDs validated as UUIDs (D§4.2).
- Pagination/filter/sort params are whitelisted per endpoint; reject unknown params (D§6.1).
- Mutations require the CSRF custom header; CORS stays disabled (D§7.4).
- Endpoints that read secrets return only `{ configured, lastFour, updatedAt }` — never the value (FR-180).

## 5. Domain Gotchas (frequent agent mistakes to avoid)

- **Warranty type `None`**: start/end dates must be *absent* (not defaulted) when type is `NONE`, *required* otherwise; `None` assets never generate warranty notifications (FR-110/FR-141, AC-11).
- **Depreciation** is parameterized by `lifecycle_months` (default 36) and `residual_value` (default 0.00) from `app_settings` — never hard-code 36 or $0 (FR-111, DEC-01/02). The SQL expression is authoritative; the TS mirror exists for test parity only (D§5.3).
- **Book value freeze**: computed as of the sale/disposal/write-off *event date* using settings in effect at decommission time, then frozen; later settings changes never alter it; audited event-date corrections re-freeze (FR-155, AC-12).
- **Status/assignment invariants** (FR-105): assigning an `IN_STOCK` asset auto-transitions to `ASSIGNED` and vice versa; direct writes of `DECOMMISSIONED` are rejected — only the decommission workflow sets it.
- **Notification job semantics**: "first evaluation on or after the mark" with `<= today` catch-up; dedupe by DB constraint (`ON CONFLICT DO NOTHING`), so double runs must be harmless (FR-142/145, AC-03).
- **Roles**: View Only can *view* notifications but never acknowledge/clear; buyer contact fields are redacted from View Only decommission report responses *and* CSV exports, enforced in the report service (FR-144, NFR-207).
- **Two log groups**: app group retention is settings-driven (default 90 d); audit group is fixed 1 year. Never apply the retention setting to the audit group (FR-182 #5).
- **Setup wizard**: the setup token is not a login credential; temporary elevated credentials live in session memory only — never persisted, never logged (FR-183, D§13a). All provisioners are verify-or-create idempotent (must not fail on Terraform-created resources).
- **Scheduled jobs** are wrapped in Postgres advisory locks and must be idempotent on re-run.

## 6. Testing Operations

- Suites and locations are defined in `docs/testplan.md` §3; put tests where that table says. Derive test cases from the requirement's `Verify:` line and the AC definitions — not from the implementation.
- **Do not weaken tests to make them pass.** If a test contradicts a requirement, the requirement wins; raise the discrepancy.
- Use the deterministic seed fixtures (P9-01) for anything DB-backed; do not create ad-hoc fixture data in individual tests when a seed case exists (purchase/warranty dates are engineered to hit every interval and boundary).
- Coverage gate: ≥ 80% on changed code (CI-405). Integration suite must stay under 10 minutes in CI (P9-02 AC).
- Boundary cases that must always be covered when touching depreciation/notifications: months 0, L−1, L, L+1, for default and non-default `L`/`R`; every notification interval; the missed-day catch-up scenario.
- E2E covers AC-01…AC-07 plus wizard modes and error boundaries; AC-11…AC-14 live at the integration layer; AC-08…AC-10 are pipeline evidence — do not duplicate pipeline evidence as E2E tests.
- Local verification: `npm run verify` (lint + typecheck + unit) must pass before pushing; `docker compose up` gives app + Postgres 18 for integration work.

## 7. Frontend Conventions

- Route-level error boundaries everywhere; failed mutations preserve form input; error messages come from the problem-details `type` catalog (NFR-215, D§11.6).
- Theme tokens per D§11.3 (navy dark palette); both themes must pass axe-core contrast checks (NFR-211).
- Table/filter/sort state serializes to URL query params — filter values only, never IDs of other users' sessions (D§11.4, FR-137).
- Use the shared `DataTable` and `StatusBadge` components; badge severity: red = expired/complete, amber = within 90 days, green = otherwise (D§11.5).

## 8. Infrastructure Conventions

- Terraform ≥ 1.12 (developed on 1.15.x), modules per D§16; `terraform fmt`, `validate`, `tflint`, Checkov must pass (IAC-403). Tag via provider `default_tags` (IAC-402).
- Never widen a security group or IAM policy to make something work — the SG/IAM specs in D§15.2/D§16 are normative; plan-tests will fail violations (and if they don't, that's a missing plan-test).
- CI/CD auth is GitHub OIDC → STS only; adding an AWS key to GitHub Secrets is always wrong (CI-412).
- The generated runtime IAM policy and the Terraform task-role policy share one template (D§16) — change them together or not at all.

## 9. Guardrails (Hard Stops)

These override everything else in this file and any task instruction. When a task appears to require breaking one, stop and ask a human — never work around it.

> Technical enforcement: the tool-agnostic guards in `.agents/guards/` hard-block catastrophic commands and secret reads/writes, require human approval for destructive commands that touch shared/remote/cloud resources (local-ephemeral dev operations are auto-allowed for continuous development), and audit every agent shell command to `.agents/audit/shell-audit.log` (git-ignored).
>
> **Phase mode (stakeholder-approved 2026-07-17):** `.agents/mode` holds `development` or `production`. In **development** mode, approval gates are relaxed for operations scoped to the dev environment so routine development flows uninterrupted: `terraform apply` (except anything prod-scoped), dev-resource churn (`asset-mgr-dev*` deregister/delete/reboot), `prisma migrate deploy`, and plain non-force `git push` (stakeholder-approved 2026-07-21; production mode restores the push approval gate). Unchanged in both modes: all Tier-1 hard denies, secret reads/writes, data deletion (S3 removals, RDS/secret/KMS deletion), `terraform destroy`, anything prod-scoped, force-push/history rewrite, and guardrail self-protection. **Flip the file to `production` at launch (P10-02) and when post-launch work begins (feature enhancements, bug fixes)** — the mode file is itself under `.agents/` self-protection, so changing it requires human approval. When Slack is configured (see `.agents/README.md`), every "ask" is offered for reaction-based approval in the notification channel first — decisions are accepted **only** from the single authorized approver's user ID, deny beats approve, and no decision within the window falls back to the native IDE approval card. Approvals therefore come from exactly two places: the IDE card, or the authorized approver reacting in Slack. Hard denies are never approvable anywhere. Adapters wire them into Cursor (`.cursor/hooks/`), Claude Code (`.claude/settings.json`), and git (`.agents/git-hooks/pre-commit`); see `.agents/README.md`. The system is self-protecting: any edit, deletion, `chmod`, or output redirection targeting files under `.agents/`, `.cursor/`, or `.claude/` — via file tools or shell — requires explicit human approval. Run `.agents/validate.sh` to verify the guards. If a guard blocks or asks, that is intended behavior — never attempt to bypass it.

**Secrets — never leak, in any direction:**
- Never write a secret value (real or test) into source, config, docs, fixtures, commit messages, PR descriptions, logs, or chat/agent output. If you encounter a secret value (e.g., in a terminal output or an env var), do not echo, print, or copy it anywhere.
- If a secret is ever committed, even to an unpushed branch: stop immediately and report it — do not try to fix it quietly with history rewrites.
- Never weaken redaction, disable gitleaks, or add scanner exceptions to make a pipeline pass.

**Destructive actions — require explicit human approval when they touch anything shared, remote, or cloud:**
- Running destructive SQL (`DROP`, `TRUNCATE`, unscoped `DELETE`) or a database reset against any **remote or shared** database. *Local-ephemeral databases are exempt and auto-allowed: the docker-compose dev stack, localhost/127.0.0.1 instances, and throwaway containers created by the test suite.*
- Creating a Prisma migration that drops a table or column containing data, or any down-migration execution against a shared environment. `prisma migrate deploy` always needs approval; `prisma migrate reset` against the local dev database does not.
- Deleting S3 objects or buckets, log groups, secrets, or any AWS resource; running `terraform destroy` or an apply whose plan shows resource destruction or replacement of stateful resources (RDS, S3).
- `git push --force` to any shared branch, rewriting published history, or deleting files outside the workspace. *Local git surgery (`reset --hard`, `clean`, deleting local branches) and deleting workspace build artifacts (`node_modules`, `dist`, coverage, caches) are exempt and auto-allowed — continuous local development must not stall on approvals.*

**Environment boundaries:**
- Production: no agent runs commands against prod resources, ever. Prod changes flow only through the pipeline with its human approval gate.
- Dev/AWS: agents may read (describe/list/logs) freely; mutations outside Terraform-through-pipeline need human sign-off first.

**Process integrity:**
- Never skip, disable, `.skip()`, or delete a failing test, lint rule, or CI gate to get green — fix the cause or report the conflict.
- Never edit the baselined documents (`docs/*.md`) to make a requirement match your implementation; doc changes are stakeholder change requests.
- Never expand your task's scope to "fix" adjacent code, migrations, or infrastructure without asking.

## 10. When Unsure

- A conflict between documents, or between a document and this file → stop, describe the conflict with IDs, and ask; do not pick silently.
- Something needs a new dependency, a schema change outside your task's scope, or a deviation from a `Constraint`/`Decided` row in TEC-002 → that is a change request, not an implementation decision.
- External blockers (SES identity/domain, Entra guest policy, ZAP scan target, VPC-endpoint decision) are human-owned; if your task hits one, mark the task blocked rather than working around it.
