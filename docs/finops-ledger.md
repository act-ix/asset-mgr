# FinOps Ledger — Development Cost Tracking

**Purpose:** running record of what each task actually cost to deliver, compared against its human-equivalent baseline. One row per task ID from `docs/tasks.md` (v1.4). This file is **not** a baselined document — it is a living operational ledger, updated continuously.

## Method

| Column | How it is measured |
|---|---|
| Est. days | Copied from `docs/tasks.md` (authoritative; do not edit here) |
| Human-equiv cost | Est. days × 8 h × **$200/hr** = Est. days × $1,600 (stakeholder-set rate for dev/DevOps equivalent) |
| Agent wall-clock | Actual elapsed working time the agent spent on the task (start of work → task accepted), recorded by the agent |
| Model(s) | Model(s) used for the task (e.g., Sonnet, Fable). **Model-mix policy** (AGENTS.md §2): single-threaded phase — primary agent implements directly; delegation phase — Sonnet-class workhorse for spec-driven tasks, Opus-class reserved for high-subtlety tasks, fast models for mechanical churn. Each Phase Cost Report reviews cost-per-task by model to tune the mix |
| Input tokens | Agent's estimate of total **input** (prompt/context) tokens consumed on the task, all sessions |
| Output tokens | Agent's estimate of total **output** (generated) tokens produced on the task, all sessions |
| Token cost | **Authoritative source: the Cursor usage dashboard / Anthropic console.** The agent records an estimate at task completion (input and output priced at the model's respective rates); reconcile against the dashboard at each phase end and correct the row |
| AWS cost delta | Incremental AWS spend attributable to the task, pulled from Cost Explorer filtered by the project cost-allocation tag (Phase 1 onward). `—` for tasks that create no AWS resources |
| Status | Planned → In progress → Done (+ date) |

## Update protocol (agents: this is mandatory)

1. **At task completion**, fill the task's row (wall-clock, models, **input tokens and output tokens separately**, token cost estimate, AWS delta if any, status + date) in the same commit that completes the task.
2. **At each phase end**, deliver a **Phase Cost Report** to the stakeholder (see template below) and append it to the "Phase cost reports" section of this file: per-task and phase-total costs in each category — Estimated Human Labor ($200/hr baseline), Total Input and Output Tokens (with cost), and AWS Hosting Costs. Reconcile token costs against the Cursor usage dashboard (human provides actuals) and pull AWS actuals via `aws ce get-cost-and-usage` filtered by the project tag before issuing the report; update the running-totals section at the same time.
3. Never retro-edit `Est. days` / `Human-equiv cost` — variances go in Notes.

### Phase Cost Report template (issued at every phase end)

```
Phase N Cost Report — <date>
| Task | Human labor baseline | Input tokens | Output tokens | Token cost | AWS cost |
|---|---|---|---|---|---|
| PN-xx | $… | … | … | $… | $… |
| … |
| PHASE TOTAL | $… | … | … | $… | $… |
Variance: agent delivery cost (tokens + AWS) vs. human-labor baseline, with notes.
```

**One-time prerequisite (human, before Phase 1 apply):** activate the project cost-allocation tag (`Project = asset-mgr`, per IAC-402 `default_tags`) in the AWS Billing console → Cost allocation tags, so Cost Explorer can filter by it. Tags take ~24 h to appear after activation.

## Running totals

| Metric | Baseline (all 77 tasks) | Actual to date (through Phase 6, 2026-07-22) |
|---|---|---|
| Engineer-days | 126.5 | 69 baseline-days delivered (Phases 0–6) in ~27.1 h agent wall-clock (incl. cross-phase follow-up fixes) |
| Human-equivalent cost | **$202,400** | $110,400 of baseline delivered |
| Input tokens | — | Dashboard actuals through Phase 4 (full-export reconciliation 2026-07-21): ~15.15 M cache-write + ~3.29 M fresh + ~332.8 M cache-read; Phases 5–6 estimated ~6.0 M fresh+cache-write on top (reconciles with the Phase-7 export) |
| Output tokens | — | ~2,238,000 dashboard actuals through Phase 4; Phases 5–6 estimated ~163,000 on top |
| Agent token cost | — | **~$210 dashboard actuals through Phase 4** + Phase 5 est. ~$13 (likely $20–25) + Phase 6 est. ~$8 (likely $12–16) ≈ **~$235–250 projected**; Phases 5–6 reconcile with the Phase-7 export |
| AWS spend | — | ~$74/mo dev run-rate; tagged CE view converged from 07-20 (post `propagate_tags` fix): $1.45/day steady |

## Phase cost reports

### Phase 0 Cost Report — 2026-07-17

| Task | Human labor baseline | Input tokens | Output tokens | Token cost | AWS cost |
|---|---|---|---|---|---|
| P0-01 | $800 | ~35,000 | ~2,000 | ~$0.25 | — |
| P0-02 | $1,600 | ~70,000 | ~7,000 | ~$0.70 | — |
| P0-03 | $1,600 | ~90,000 | ~10,000 | ~$1.00 | — |
| P0-04 | $1,600 | ~60,000 | ~6,000 | ~$0.65 | — |
| P0-05 | $800 | ~55,000 | ~6,000 | ~$0.60 | — |
| P0-06 | $2,400 | ~120,000 | ~14,000 | ~$1.40 | $0 (GH Actions free tier) |
| P0-07 | $3,200 | ~70,000 | ~10,000 | ~$0.90 | — |
| P0-08 | $1,600 | ~60,000 | ~9,000 | ~$0.80 | — |
| **PHASE TOTAL** | **$13,600** | **~560,000** | **~64,000** | **~$6.30** | **$0** |

**Variance:** agent delivery cost ≈ **$6.30** vs. a **$13,600** human-labor baseline (~0.05% of baseline) at ~3.2 h wall-clock vs. 8.5 estimated engineer-days. Token figures are agent estimates — **stakeholder action: reconcile against the Cursor usage dashboard** and correct rows if needed. No AWS spend this phase (first AWS resources arrive in Phase 1; activate the `Project = asset-mgr` cost-allocation tag before the Phase 1 apply). Notable overheads absorbed in wall-clock: Docker Desktop WSL-integration outages (P0-04) and three CI iteration loops (P0-06: DS-0002, debian12 CVEs, gitleaks cross-branch scoping).

**Reconciliation (2026-07-17, from stakeholder's Cursor dashboard export):** the original per-task estimates counted only fresh context, not prompt-cache traffic, and understated real usage badly. Dashboard actuals for the Phase-0 window (all 2026-07-17 UTC requests — includes P0 prep, readiness review, and Docker-outage retries alongside P0-01…P0-08): **~4.71 M cache-write input, ~1.21 M fresh input, ~109.9 M cache-read, ~760 k output** across 55 requests ≈ **$66** at Sonnet-class proxy rates (cache-write $3.75/M, input $3/M, cache-read $0.30/M, output $15/M — correct against Fable's actual billed rate). Whole project to date (incl. 07-14…16 docs/guardrails work): ~5.75 M cache-write, ~1.21 M fresh, ~124.1 M cache-read, ~919 k output ≈ **$76**. Cache reads dominate cost (~50% of spend) — long sessions re-read the whole context every request. Method fix going forward: per-task rows record fresh input/output as before, but token-cost estimates must add the cache-read share (rule of thumb: ~3–5× the fresh-token cost for long sessions) and phase reports reconcile against the dashboard rather than treating estimates as authoritative. Even at $66, Phase 0 delivery cost ≈ **0.5%** of the $13,600 human-labor baseline. *(Later finding, 2026-07-21: this export was taken before the 07-17 UTC day ended and the "window" also contained Phase 1–2 usage — Phases 0–2 ran as one continuous working day. Corrected combined figures in the cross-phase reconciliation under the Phase 4 report.)*

### Phase 1 Cost Report — 2026-07-17

| Task | Human labor baseline | Input tokens (fresh) | Output tokens | Token cost (incl. cache share) | AWS cost delta (monthly) |
|---|---|---|---|---|---|
| P1-01 | $800 | ~50,000 | ~7,000 | ~$3 | ~$1 |
| P1-02 | $3,200 | ~90,000 | ~15,000 | ~$5 | ~$8 |
| P1-03 | $800 | ~80,000 | ~14,000 | ~$4 | $0 |
| P1-04 | $2,400 | ~60,000 | ~10,000 | ~$3 | ~$17 |
| P1-05 | $1,600 | ~70,000 | ~11,000 | ~$4 | ~$16 |
| P1-06 | $800 | ~60,000 | ~9,000 | ~$3 | ~$1.30 |
| P1-07 | $3,200 | ~130,000 | ~20,000 | ~$6 | ~$19 |
| P1-08 | $800 | ~45,000 | ~8,000 | ~$3 | ~$1 |
| P1-09 | $1,600 | ~110,000 | ~16,000 | ~$5 | $0 |
| P1-10 | $2,400 | ~100,000 | ~15,000 | ~$5 | ~$4 |
| P1-11 | $1,600 | ~80,000 | ~12,000 | ~$4 | $0 |
| **PHASE TOTAL** | **$19,200** | **~875,000** | **~137,000** | **~$45** | **~$67/mo dev run-rate** |

**Variance** *(token figures superseded by the cross-phase reconciliation under the Phase 4 report — Phase 1 usage was largely inside the Phase-0 "$66 window"; combined P0–2 actual ≈ $114)*: agent delivery cost ≈ **$45** (estimate, cache-read share included per the Phase-0 method fix) vs. a **$19,200** human-labor baseline (~0.2%) at ~5.2 h wall-clock vs. 12 estimated engineer-days. **Stakeholder action: reconcile against the Cursor usage dashboard** for the Phase-1 window and correct rows if needed. AWS dev run-rate lands at ~**$67/mo** vs. the ~$55–65 estimate from the INF-301 cost review — the delta is ~6 KMS CMKs ($1 each) and the CloudWatch dashboard ($3 after free tier), all justified by D§14 encryption posture. Phase 1 stood up the complete dev environment live at `dev.app.avroassets.com` (TLS 1.3, app healthy on Fargate) with prod as a validated, never-workstation-applied composition. Notable en-route findings: pre-existing GitHub OIDC provider imported rather than recreated; GitHub's ID-annotated immutable sub claims required dual trust values (P1-09); CloudWatch metric math rejected `MAX([m,1])` (P1-10); dev log groups renamed `-dev` to reserve canonical D§18 names for prod (P1-11).

**Open stakeholder items exiting Phase 1** *(updated 2026-07-17 evening — stakeholder responses received)*:
1. **Cost-allocation tags — waiting on billing-data propagation.** Stakeholder initialized Cost Explorer in the console (2026-07-17 evening) and CE API access now works, but `ce:UpdateCostAllocationTagsStatus` for `Project` + `Environment` returns *"Tag keys not found"* — keys become activatable only after tagged resource usage flows into billing data (up to ~24 h). **Agent action: retry the CLI activation at the next working session (first Phase 2 task).** Stakeholder also created an AWS-services Cost Anomaly Detection monitor with daily summaries to the alerts address.
2. **Alarm email — confirmed.** `avroassetsalerts@gmail.com` subscribed to `asset-mgr-dev-alarms` and the confirmation link was clicked 2026-07-17 (subscription ARN issued — no longer pending). Alarm mail flows. Swap to a permanent list later by changing one value in `envs/dev/main.tf`.
3. **SES identity — resolved.** `no-reply@avroassets.com` (stakeholder, 2026-07-17). Recorded in D§21 item 2 and tasks P6-02/blockers; identity/DKIM provisioning lands with Phase 6 notifications work.
4. **Apex homepage — out of scope.** `avroassets.com` S3 marketing page is a separate project per stakeholder (2026-07-17); noted in D§21 item 2. No change request needed here.

### Phase 2 Cost Report — 2026-07-17

| Task | Human labor baseline | Input tokens (fresh) | Output tokens | Token cost (incl. cache share) | AWS cost delta (monthly) |
|---|---|---|---|---|---|
| P2-01 | $1,600 | ~40,000 | ~6,000 | ~$2 | $0 |
| P2-02 | $4,800 | ~220,000 | ~30,000 | ~$9 | $0 |
| P2-03 | $1,600 | ~180,000 | ~22,000 | ~$7 | ~$0.04 |
| P2-04 | $1,600 | ~90,000 | ~13,000 | ~$4 | $0 |
| P2-05 | $800 | ~30,000 | ~4,000 | ~$2 | $0 |
| **PHASE TOTAL** | **$10,400** | **~560,000** | **~75,000** | **~$24** | **~$67/mo dev run-rate (unchanged)** |

**Variance** *(token figures superseded by the cross-phase reconciliation under the Phase 4 report — combined P0–2 actual ≈ $114)*: agent delivery cost ≈ **$24** (estimate; cache-read share included) vs. a **$10,400** human-labor baseline (~0.2%) at ~3.1 h wall-clock vs. 6.5 estimated engineer-days. **Stakeholder action: reconcile against the Cursor usage dashboard** for the Phase-2 window. AWS run-rate is unchanged (~$67/mo): the phase added only the `db-roles` secret ($0.04/mo); GitHub Actions usage stays inside the free tier. **M1 milestone passed** — the walking skeleton deploys itself: push to `main` → scan-gated SHA image to ECR (OIDC only) → gated Terraform apply → migrations at boot under a dedicated DDL role → smoke-verified at `https://dev.app.avroassets.com` with automatic rollback paths (circuit breaker + smoke-failure task-def revert). Notable en-route findings: environment-bound GitHub jobs switch their OIDC sub to `environment:<name>` (trust updated); Prisma 7 relocated the datasource URL to `prisma.config.ts` and its schema engine must be pre-fetched for the read-only distroless runtime; Semgrep caught the unverified DB TLS hop — fixed properly by baking the RDS CA bundle (verify-full) rather than suppressing.

**Open stakeholder items exiting Phase 2:**
1. **Cost-allocation tags — RESOLVED 2026-07-19.** After CE's initial ingestion completed (retries on 07-17 and 07-18 hit *"Tag keys not found"*, then `DataUnavailableException` confirmed ingestion was the blocker), `ce:UpdateCostAllocationTagsStatus` succeeded: **`Project` and `Environment` are Active**. A tag backfill to 2026-07-01 was requested (status PROCESSING, completes within ~24 h) so the Phase-1/2 spend is tagged retroactively. `GetCostAndUsage` responds (amounts still $0 for 07-17/18 — cost amounts lag a day or two behind enablement); project-filtered actuals become pullable for the next phase report via `--filter` on `Project = asset-mgr`.
2. **Google OIDC client** — instructions delivered to stakeholder (project `asset-mgr`, redirect URI `https://dev.app.avroassets.com/api/v1/auth/callback/google`); credentials will be consumed by the setup wizard / Identity Providers settings in Phase 3+, stored in Secrets Manager only.

### Phase 3 Cost Report — 2026-07-19

| Task | Human labor baseline | Input tokens (fresh) | Output tokens | Token cost (incl. cache share) | AWS cost delta (monthly) |
|---|---|---|---|---|---|
| P3-01 | $1,600 | ~1,200,000 | ~35,000 | ~$4.10 | $0 (session-secret shell reused) |
| P3-02 | $4,000 | ~1,900,000 | ~55,000 | ~$6.40 | $0 |
| P3-03 | $1,600 | ~300,000 | ~8,000 | ~$1.00 | $0 |
| P3-04 | $1,600 | ~600,000 | ~18,000 | ~$2.10 | $0 |
| P3-05 | $1,600 | ~700,000 | ~20,000 | ~$2.40 | $0 |
| P3-06 | $800 | ~400,000 | ~10,000 | ~$1.30 | $0 |
| P3-07 | $1,600 | ~500,000 | ~14,000 | ~$1.70 | $0 |
| P3-08 | $2,400 | ~900,000 | ~24,000 | ~$3.00 | $0 |
| P3-09 | $800 | ~400,000 | ~11,000 | ~$1.40 | $0 |
| **PHASE TOTAL** | **$16,000** | **~6,900,000** | **~195,000** | **~$23.40** | **$0 (run-rate unchanged, ~$67/mo)** |

**Variance** *(reconciled 2026-07-21: dashboard actual **$24.09** — the estimate was accurate; see cross-phase reconciliation under the Phase 4 report)*: agent delivery cost ≈ **$23** (estimate; cache-read share included per the Phase-0 method fix) vs. a **$16,000** human-labor baseline (~0.15%) at ~4.7 h wall-clock vs. 10 estimated engineer-days. **Stakeholder action: reconcile against the Cursor usage dashboard** for the Phase-3 window (2026-07-19) and correct rows if needed. No new AWS resources — the phase consumed the pre-provisioned session-secret and OIDC secret shells from P1-06. **First CE tagged actuals landed:** `Project = asset-mgr` filter returns $0.87 for 2026-07-19 (total account $1.45 that day); earlier days still show $0 pending the backfill/ingestion lag, so run-rate reconciliation against the ~$67/mo estimate moves to the Phase 4 report. Phase highlights: full OIDC login (Google + Microsoft, Authorization Code + PKCE, runtime-configurable from `app_settings` + Secrets Manager without task restarts), server sessions in Postgres with idle/absolute timeouts, CSRF + RBAC with deny-by-default startup assertion, append-only `audit_log` enforced at the DB-grant level, `/me` + preferences, and the client session UX (55-min warning modal, global 401 redirect, login page) with a 4-test Playwright suite on a virtual clock. Notable en-route findings: `express-session` table managed by Prisma migration rather than store auto-create; `CITEXT` extension created at boot by the master connection; ID-token `tid` check for Microsoft tenant isolation; ALS-based audit context propagation through NestJS interceptors.

**Open stakeholder items exiting Phase 3:**
1. **Google OIDC credentials — delivered (2026-07-19).** Stakeholder created the Google Cloud project and OAuth client. Values enter the system via the setup wizard / Identity Providers settings (Phase 8) or can be seeded into `asset-mgr/dev/oidc-google` + `app_settings` for interim dev login testing — no repo/TF storage.
2. **Microsoft Entra client** — not yet created; needed before Microsoft login can be exercised in dev. Tenant ID is wizard/settings input (no longer a deployment blocker); guest-account policy decision remains external.
3. **CE backfill** — confirm pre-07-19 tagged costs appear, then the Phase 4 report reconciles the dev run-rate against actuals.

### Phase 4 Cost Report — 2026-07-21

| Task | Human labor baseline | Input tokens (fresh) | Output tokens | Token cost (incl. cache share) | AWS cost delta (monthly) |
|---|---|---|---|---|---|
| P4-01 | $2,400 | ~800,000 | ~22,000 | ~$2.70 | $0 |
| P4-02 | $1,600 | ~500,000 | ~15,000 | ~$1.90 | $0 |
| P4-03 | $1,600 | ~300,000 | ~9,000 | ~$1.10 | $0 |
| P4-04 | $4,800 | ~1,500,000 | ~45,000 | ~$5.50 | $0 |
| P4-05 | $3,200 | ~600,000 | ~18,000 | ~$2.20 | $0 |
| P4-06 | $4,000 | ~900,000 | ~28,000 | ~$3.40 | $0 |
| P4-07 | $4,000 | ~1,100,000 | ~30,000 | ~$3.90 | $0 |
| P4-08 | $3,200 | ~700,000 | ~20,000 | ~$2.60 | $0 |
| P4-09 | $4,000 | ~1,300,000 | ~35,000 | ~$4.60 | $0 |
| **PHASE TOTAL** | **$28,800** | **~7,700,000** | **~222,000** | **~$27.90** | **$0 (no new AWS resources)** |

**Variance:** agent delivery cost ≈ **$28** (estimate; cache-read share included per the Phase-0 method fix) vs. a **$28,800** human-labor baseline (~0.1%) at ~5.2 h wall-clock vs. 18 estimated engineer-days. The same working day also absorbed ~1.4 h / ~$8 of cross-phase follow-up fixes recorded in their own rows (P2-03 schema-engine TLS trust, P3-02 session-regenerate loss + live Google-login config ops) — the full 2026-07-21 window is ~6.6 h / ~$36. **Stakeholder action: reconcile against the Cursor usage dashboard** for the Phase-4 window (2026-07-21) and correct rows if needed. Phase highlights: complete asset domain — core schema with DB-level invariants, manufacturer seed + API, strict zod spec unions, full asset CRUD API with FR-105 state machine and OpenAPI-from-zod contract tests, D§5.3 depreciation SQL with exact-arithmetic TS parity (500-case property table), depreciation schedules with D§5.5 resolution, and the asset list/form/detail UI slice (20 Playwright specs total).

**AWS run-rate reconciliation (first with real tagged actuals):** `Project = asset-mgr` tagged costs report **~$1.45/day** (07-19, 07-20), but the account total is **~$2.42/day ≈ $73/mo**, and effectively all account spend is this project. The ~$0.97/day gap is untagged usage: **Fargate task compute (~$0.60/day) does not inherit the service's tags** (ECS `propagate_tags` not set — candidate one-line fix in the ECS module, needs a change request since it's outside any open task), VPC charges ~$0.36/day (public IPv4 + flow logs), Route 53 and Cost Explorer API pennies. True run-rate ≈ **$73/mo**, within ~10% of the ~$67/mo Phase-1 estimate (delta ≈ public-IPv4 charges introduced by AWS pricing, CE API calls). Pre-07-19 cost backfill never materialized amounts (tag activation applies going forward only) — historical spend stays estimated.

**Reconciliation (2026-07-21, from stakeholder's Cursor dashboard export `usage-events-2026-07-21`):** the full 2026-07-21 working window (2026-07-21T02:24Z → 2026-07-22T01:09Z, 20 requests — Phase 4 tasks plus the P2-03/P3-02 follow-up fixes and the phase-report/CR session) totals **~4.57 M cache-write input, ~0.57 M fresh input, ~86.6 M cache-read, ~597 k output ≈ $54** at the billed rates (cache-write $3.75/M, input $3/M, cache-read $0.30/M, output $15/M; component sums verified against the export's Total column). Versus the ~$36 estimate (~1.5× under), the misses were: **output** — 597 k actual vs ~250 k estimated, because a thinking model bills reasoning tokens as output that never appear in the visible diff; and **cache reads** — $26 (~48% of spend), again the largest line. The follow-up-fix share reconciles almost exactly (~$9.4 actual vs ~$8 estimated; rows at 02:24–03:28Z); the Phase-4-task share is ~$44 vs ~$28 estimated. Also noted: the per-task "Input tokens" figures (~7.7 M summed) actually approximate cache-write + fresh combined (~5.1 M actual) — treat recorded per-task input as an upper bound. Method fix going forward: output-token estimates ×2–2.5 for thinking-model tasks; single long-context sessions dominate cache-read cost (one session start alone re-read 32.7 M tokens ≈ $10 — a summarization boundary), so keep sessions scoped tightly per task. Even at $54, the full-window delivery cost ≈ **0.19%** of the $28,800 Phase-4 human-labor baseline.

**Cross-phase token reconciliation (2026-07-21, same dashboard export — supersedes the Phase 0–3 per-phase token figures):** the full export (07-16T20:36Z → 07-22T01:09Z, 114 requests; every row's components verified against its Total column) resolves the reconciliations that were pending for Phases 1–3 and answers whether the Phase-0 "$66 window" overlapped Phase 1–2 usage. **It did:** Phases 0, 1, and 2 were one continuous working day (2026-07-17 ET), so the old "$66 Phase-0 window" (an export taken before that day ended — 55 of what became 66 requests) already contained most of Phase 1–2's usage, which was then estimated again separately ($45 + $24). Corrected window actuals at billed rates:

| Window | Requests | Cache-write | Fresh | Cache-read | Output | Cost |
|---|---|---|---|---|---|---|
| Pre-P0 prep (07-16 evening UTC) | 14 | ~0.64 M | ~0 | ~8.5 M | ~84 k | ~$6 |
| **Phases 0+1+2** (07-17T00:00–07-18T03:00Z) | 73 | ~8.10 M | ~2.11 M | ~194.2 M | ~1,259 k | **~$114** |
| Phase-2 exit items (07-18 midday UTC) | 2 | ~0.47 M | ~0 | ~1.2 M | ~4 k | ~$2 |
| **Phase 3** (07-19T19:34–07-20T03:57Z) | 5 | ~1.37 M | ~0.60 M | ~42.5 M | ~294 k | **~$24** |
| **Phase-4 window** (07-21, incl. follow-ups) | 20 | ~4.57 M | ~0.57 M | ~86.6 M | ~597 k | **~$54** |
| **Export total** | **114** | **~15.15 M** | **~3.29 M** | **~332.8 M** | **~2,238 k** | **~$200** |

Phase 3 reconciles almost exactly ($24 actual vs ~$23 estimated). The combined P0–2 actual (~$114, or ~$122 with prep and exit items) replaces the old $66 + $45 + $24 = $135 booking — the ~$21 double-count and the ~$31 undercount from the truncated 07-17 export happen to nearly cancel. Adding ~$10 of pre-export 07-14…16 docs/guardrails work (from the 07-17 dashboard's whole-project figure), the **project total stands at ~$210** — the running-totals figure survives reconciliation almost unchanged, but the per-phase attribution above is now the authoritative one. Per-phase splits inside the 07-17 day are not recoverable from the dashboard (continuous sessions); wall-clock-proportional shares (P0 ~3.2 h / P1 ~5.2 h / P2 ~3.1 h) give indicative ~$32 / ~$51 / ~$31.

**Open stakeholder items exiting Phase 4:**
1. **ECS task-tag propagation** — ~~approve a small change request to set `propagate_tags = "SERVICE"` on the ECS service (infra/modules/ecs) so Fargate compute lands under the project tag~~ **approved and applied 2026-07-21** (stakeholder sign-off same evening; pipeline apply + forced service redeploy verified — running task now tagged); tagged actuals should converge on the account total from 07-22 onward.
2. **Token reconciliation** — ~~dashboard actuals for the 2026-07-21 window~~ **received and reconciled 2026-07-21** (see reconciliation paragraph above).
3. **Graphify re-evaluation** stays scheduled for after Phase 6 (stakeholder decision 2026-07-21, reconfirmed same evening — no action).

### Phase 5 Cost Report — 2026-07-22

| Task | Human labor baseline | Input tokens (fresh + cache-write) | Output tokens | Token cost (incl. cache share) | AWS cost delta (monthly) |
|---|---|---|---|---|---|
| P5-01 | $2,400 | ~800,000 | ~20,000 | ~$2.70 | $0 |
| P5-02 | $4,000 | ~1,200,000 | ~30,000 | ~$4.20 | ~$1 (Lambda + ECR storage) |
| P5-03 | $1,600 | ~500,000 | ~14,000 | ~$1.80 | $0 |
| P5-04 | $1,600 | ~600,000 | ~16,000 | ~$2.10 | $0 |
| P5-05 | $3,200 | ~700,000 | ~22,000 | ~$2.60 | $0 |
| **PHASE TOTAL** | **$12,800** | **~3,800,000** | **~102,000** | **~$13.40** | **~$1/mo (run-rate ≈ $74/mo)** |

**Estimates only — reconciliation deferred to Phase 7 by stakeholder decision (2026-07-21):** the next Cursor usage export arrives after Phase 7; these figures use the post-Phase-4 method (per-task input ≈ fresh + cache-write upper bound, output ×2–2.5 for thinking-model reasoning, cache-read share folded into token cost). Applying the Phase-4 correction factor (~1.5× under on estimates), the true Phase-5 window cost likely lands around **$20–25**.

**Variance (on estimates):** agent delivery cost ≈ **$13** (likely $20–25 actual) vs. a **$12,800** human-labor baseline (~0.1–0.2%) at ~2.6 h wall-clock vs. 8 estimated engineer-days. Phase highlights: complete attachment pipeline per D§12 — schema with DB-level size/status CHECKs, presign-gated upload API (type/size/count validated before any URL is minted), container-image ClamAV Lambda with magic-byte verification and quarantine flow (verified live with EICAR in dev), weekly definitions rebuild with an EICAR smoke gate in CI (NFR-224), sweep job folding S3 verdicts into the DB under an advisory lock, CLEAN-gated downloads + soft delete, and the full UI (drag-drop → direct-to-S3 progress → "Scanning…" → download). D§14 security headers (explicit CSP, HSTS, nosniff) shipped with P5-05 since the direct-to-S3 PUT required the bucket origin in `connect-src`. Two AC items verified against live AWS: presigned-GET expiry (200 at t=0 → 403 at t+6 min) and the EICAR quarantine path; all test objects cleaned up under the pre-approved cleanup.

**AWS actuals (CE, `Project = asset-mgr`):** tagged ~$1.45/day through 07-20; 07-21 shows $0.75 tagged / $1.28 total but is still ingesting (07-22 not yet posted), so the ECS `propagate_tags` convergence check (expected from 07-22 onward) moves to the Phase 6 report. Phase-5 additions are usage-priced and near-zero at dev volume: Lambda invocations (per upload), ECR image storage for the scanner (~$1/mo as weekly rebuilds accumulate toward the 30-image lifecycle cap), S3 request pennies.

**Open stakeholder items exiting Phase 5:**
1. **Token reconciliation** — ships with the Phase 7 report from the stakeholder's next usage export (Phases 5+6 together).
2. **Graphify re-evaluation** — due after Phase 6, before Phase 7 starts (unchanged).
3. **SES identity** — Phase 6 (notifications) needs the SES sending identity/domain verified; this is a human-owned external item (AGENTS §10) — flagging ahead of Phase 6 kickoff.

### Phase 6 Cost Report — 2026-07-22

| Task | Human labor baseline | Input tokens (fresh + cache-write) | Output tokens | Token cost (incl. cache share) | AWS cost delta (monthly) |
|---|---|---|---|---|---|
| SES setup (pre-work) | — | ~250,000 | ~7,000 | ~$0.90 | $0 (Route 53 records; SES identity free) |
| P6-01 | $3,200 | ~600,000 | ~16,000 | ~$2.10 | $0 |
| P6-02 | $2,400 | ~350,000 | ~10,000 | ~$1.30 | $0 (sandbox sends within free tier) |
| P6-03 | $1,600 | ~500,000 | ~13,000 | ~$1.70 | $0 |
| P6-04 | $2,400 | ~500,000 | ~15,000 | ~$1.90 | $0 |
| **PHASE TOTAL** | **$9,600** | **~2,200,000** | **~61,000** | **~$7.90** | **$0 (run-rate ≈ $74/mo unchanged)** |

**Estimates only — reconciliation lands with the Phase 7 report (stakeholder decision 2026-07-21):** same method as Phase 5 (fresh + cache-write input, output ×2–2.5 for thinking-model reasoning, cache-read share folded in). Applying the Phase-4 correction factor, the true Phase-6 window cost likely lands around **$12–16**.

**Variance (on estimates):** agent delivery cost ≈ **$8** (likely $12–16 actual) vs. a **$9,600** human-labor baseline (~0.1%) at ~1.7 h wall-clock vs. 6 estimated engineer-days. Phase highlights: the complete notification engine per D§10 — `notifications` table with the FR-145 dedupe as a DB UNIQUE constraint; daily advisory-locked generation job whose single set-based `INSERT … ON CONFLICT DO NOTHING` implements "first evaluation on or after the mark" with `<= today` catch-up (missed days and backdated assets generate exactly once, verified by the run-twice AC); SES digest phase selecting `email_sent_at IS NULL` (self-healing across crashes) with one digest per opted-in HR/App Admin and role-filtered opt-out; acknowledge/clear API with race-safe transitions guarded in the UPDATE and 409s on invalid moves; and the UI — header bell whose OPEN count updates without reload via shared query invalidation, landing-page panel with optimistic acknowledge/clear/bulk-clear, and the App Admin cleared-audit tab. SES pre-work (stakeholder-approved): `avroassets.com` domain identity with Easy DKIM + custom MAIL FROM via a new Terraform module in the bootstrap root, DKIM verified `SUCCESS`, live smoke sends to the SES simulator and the verified `act9llc@gmail.com` sandbox recipient. 13 new integration tests + 10 unit tests + 5 Playwright tests; full integration suite 118/118, e2e 31/31.

**AWS actuals (CE, `Project = asset-mgr`):** tagged spend converged with the ECS `propagate_tags` change from the Phase-5 CR — 07-20 $1.45, 07-21 $1.45 (now fully ingested; the earlier $0.75 partial resolved), 07-22 $1.04 still ingesting. Run-rate holds at ≈ $74/mo; Phase 6 added only Route 53 record churn and sandbox SES sends (both $0). The account remains in the **SES sandbox** — production access (a human-owned console request) is required before real admin mailboxes can receive digests at launch; verified-recipient testing suffices for Phases 6–9.

**Open stakeholder items exiting Phase 6:**
1. **Graphify re-evaluation — due now** (scheduled "after Phase 6, before Phase 7 starts"): repo is at ~260 tracked files with the dashboard/reports UI churn still ahead; recommend keeping it deferred until the Phase 8 settings work unless token costs spike — your call before Phase 7 kicks off.
2. **Token reconciliation** — Phases 5+6 reconcile together from your next usage export after Phase 7 (unchanged).
3. **SES production access** — before launch (P10), request SES production access in the console so digest email can leave the sandbox; not needed for Phases 7–9.

## Scheduled re-evaluations

- **Phase 7 end — token reconciliation export (stakeholder request 2026-07-21).** The stakeholder uploads the next full usage-events PDF **after Phase 7 completes** — remind them at Phase 7 end. Phase 5 and Phase 6 cost reports therefore ship with estimates (method: fresh+cache-write input recorded per task, output ×2–2.5 for thinking models, cache-read share added) and their reconciliation lands in the Phase 7 report.
- **Phase 7 start — Graphify.** Re-evaluate installing Graphify (open-source knowledge-graph codebase index, `pip install graphifyy`) to cut agent token costs once the repo exceeds ~500 files: verify its Claude Code `PreToolUse` hook is fixed and compatible with the `.agents/` guardrail chain, add `graphify-out/` to ignore files, and trial it on structural queries. Skip if the repo is still small or churning heavily. *(Stakeholder request 2026-07-17; evaluated at Phase 4 start 2026-07-21 — repo at 216 tracked files with heavy churn ahead, stakeholder deferred to after Phase 6, before starting Phase 7.)*

## Per-task ledger

### Phase 0 — Repository and Tooling Foundations

| Task | Description | Est. days | Human-equiv cost | Agent wall-clock | Model(s) | Input tokens | Output tokens | Token cost | AWS cost delta | Status | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| P0-01 | Create repositories and branch protection | 0.5 | $800 | 0.2 h | Fable 5 | ~35,000 | ~2,000 | ~$0.25 | — | Done 2026-07-17 | Repo existed (initial commit 2026-07-16); this task added the monorepo layout (`app/`, `infra/`, `.github/workflows/` + test dirs). Branch-protection AC **waived** per AGENTS.md §2 temporary single-agent mode (stakeholder-approved); restore before parallel agents. GitHub Free/private cannot enforce protection — plan upgrade or public repo at that point |
| P0-02 | Scaffold backend | 1 | $1,600 | 0.3 h | Fable 5 | ~70,000 | ~7,000 | ~$0.70 | — | Done 2026-07-17 | NestJS 11.1 + TS strict; D§4.1 module skeleton (15 dirs); Prisma 7.8 initialized (schema + adapter-pg wiring, models land P4-01); AC verified live: healthz 200, readyz 503 without DB. Jest/ESLint configs arrive with P0-05 per plan |
| P0-03 | Scaffold frontend | 1 | $1,600 | 0.4 h | Fable 5 | ~90,000 | ~10,000 | ~$1.00 | — | Done 2026-07-17 | React 19.2 + Vite 8 + Tailwind 4.3 + TanStack Query 5.101 + React Router 8.2 (v8 is latest stable — docs updated per TEC-003); D§11.1 layout; shadcn `cn` foundation; Nest serves `web/dist` with SPA fallback. AC verified: `/` 200, deep-link 200, bundle 200, health routes intact. Fix: Vite `assetsDir` → `static` to avoid shadowing the `/assets` route. Web TS pinned 5.9 to match Nest toolchain (TS 7/tsgo adoption deferred — revisit with P0-05) |
| P0-04 | Dockerfile and local compose | 1 | $1,600 | 0.5 h | Fable 5 | ~60,000 | ~6,000 | ~$0.65 | — | Done 2026-07-17 | Multi-stage `node:24-alpine` → `gcr.io/distroless/nodejs24-debian12:nonroot`; compose app+Postgres 18. AC verified: compose up healthy, readyz 200 with DB, `docker inspect` user=65532 + readonly rootfs, no shell in runtime (exec fails). Gotcha fixed: PG18 image wants volume at `/var/lib/postgresql` (not `.../data`). Wall-clock includes a Docker Desktop WSL-integration outage (user restart resolved) |
| P0-05 | Lint/format/test baseline | 0.5 | $800 | 0.3 h | Fable 5 | ~55,000 | ~6,000 | ~$0.60 | — | Done 2026-07-17 | ESLint flat config (app: type-checked TS rules, eslint 10; web: eslint 9 pinned — `eslint-plugin-react` peer range — with `react/no-danger` error, negative-tested), Prettier, Jest (3 backend tests), Vitest (2 web tests), strict tsc both sides; single `npm run verify` passes (AC) |
| P0-06 | CI pipeline v1 (app-ci.yml) | 1.5 | $2,400 | 0.8 h | Fable 5 | ~120,000 | ~14,000 | ~$1.40 | $0 (GH Actions free tier) | Done 2026-07-17 | app-ci.yml: lint-sast (ESLint/tsc/Prettier/Semgrep/gitleaks 8.30.1), deps (npm audit + Trivy 0.72.0 fs), unit (Jest cov + Vitest), build, image-scan, publish stub. Fixes en route: USER nonroot (DS-0002); runtime base → debian13 (debian12 libssl3 had 6 HIGH/CRIT CVEs — D§14 doc CR raised); gitleaks scoped to HEAD (was flagging the negative-test branch cross-branch). Evidence: green run 29600977241 (PR #1), red run 29600976610 (PR #2, planted key caught); both PRs closed, branches deleted |
| P0-07 | Error format, logging, request tracing | 2 | $3,200 | 0.4 h | Fable 5 | ~70,000 | ~10,000 | ~$0.90 | — | Done 2026-07-17 | RFC 7807 filter + AppProblem + stable type catalog; pino w/ config-level redaction (secrets/tokens/session/buyer contact) + AsyncLocalStorage traceId mixin; TraceMiddleware (x-trace-id header); LatencyInterceptor + hand-rolled EMF (no SDK dep); zod strict pipe w/ field errors; slow-request 1 s / slow-query 500 ms warns; process-level fatal capture. All 4 ACs covered by 5 new Jest tests; `npm run verify` green |
| P0-08 | Frontend error boundaries + client-error reporting | 1 | $1,600 | 0.3 h | Fable 5 | ~60,000 | ~9,000 | ~$0.80 | — | Done 2026-07-17 | Route-level `RouteErrorBoundary` (root + child; friendly state, Retry, visible traceId, shell stays interactive); ApiError problem-details parsing in fetch wrapper; error-message catalog synced to backend PROBLEM_TYPES; global onerror/unhandledrejection reporting (deduped, session-capped); `POST /client-errors` intake (zod strict, per-IP rate limit, warn log w/ client traceId). ACs: vitest boundary test + jest intake test + live compose smoke (202 intake, warn log w/ matching traceId, 400 field errors) |

### Phase 1 — Infrastructure Foundation (Terraform)

| Task | Description | Est. days | Human-equiv cost | Agent wall-clock | Model(s) | Input tokens | Output tokens | Token cost | AWS cost delta | Status | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| P1-01 | Terraform bootstrap | 0.5 | $800 | 0.3 h | Fable 5 | ~50,000 fresh + cache (see P0 method note) | ~7,000 | ~$3 incl. cache-read share | ~$1/mo (KMS CMK; S3/DynamoDB negligible) | Done 2026-07-17 | `infra/bootstrap/`: versioned SSE-KMS (CMK, rotation) state bucket w/ TLS-only policy + public-access block, PAY_PER_REQUEST lock table, provider `default_tags` (Project/ManagedBy). Applied manually per IAC-401 (one transient DynamoDB create failure, clean on retry). AC verified: `envs/dev` `terraform init` against remote state succeeds; plan runs with state lock. envs/dev root carries Project/Environment default_tags (IAC-402) |
| P1-02 | Network module | 2 | $3,200 | 0.5 h | Fable 5 | ~90,000 fresh + cache (see P0 method note) | ~15,000 | ~$5 incl. cache-read share | ~$8/mo (fck-nat t4g.nano ~$3 + EIP ~$3.65 + flow-log CMK $1; NAT GW alternative would be ~$35) | Done 2026-07-17 | `infra/modules/network`: VPC 10.20.0.0/22, 2-AZ public/app/DB subnets per D§15.1, NAT selectable per env (`instance` = fck-nat arm64/IMDSv2/SSM-only, `gateway` for prod), DB route table local-only, S3 gateway endpoint, CMK-encrypted VPC flow logs, locked default SG. AC verified: Checkov clean (documented skips: KMS `Resource:"*"` semantics, state-bucket CRR/logging/notifications, lock-table CMK); live dev check — DB rtb has no 0.0.0.0/0, app rtb egresses via NAT ENI, instance running w/ IMDSv2 required |
| P1-03 | Security groups | 0.5 | $800 | 0.4 h | Fable 5 | ~80,000 fresh + cache (see P0 method note) | ~14,000 | ~$4 incl. cache-read share | $0/mo (SGs are free) | Done 2026-07-17 | `infra/modules/security-groups`: alb/app/db per D§15.2 (standalone rule resources, SG-referenced sources, db-sg no egress); `vpce-sg` behind `create_vpce_sg` (false in dev — no interface endpoints). AC verified: Terratest plan assertion (`infra/test/sg_plan_test.go`) green, red on planted world-open 5432 rule; live dev rules match spec. Fix en route: EC2 rejects non-ASCII (§) in rule descriptions. Go 1.26.5 toolchain installed user-local for Terratest |
| P1-04 | ACM + Route 53 + ALB module | 1.5 | $2,400 | 0.4 h | Fable 5 | ~60,000 fresh + cache (see P0 method note) | ~10,000 | ~$3 incl. cache-read share | ~$17/mo (ALB ~$16.20 + LCU light traffic; ACM/Route 53 records free, zone $0.50) | Done 2026-07-17 | `infra/modules/alb`: DNS-validated ACM cert, ALB (drop-invalid-headers) w/ HTTPS listener on `ELBSecurityPolicy-TLS13-1-2-2021-06`, HTTP→301 redirect listener, IP-mode target group health-checking `/healthz`, Route 53 alias. Dev at `dev.app.avroassets.com` (zone `Z0694811WPAM4YV8TQ17`, stakeholder domain decision D§21 #2). AC verified live: TLSv1.3 negotiated, HTTP 301→HTTPS; 503 pending targets (ECS lands P1-07). Checkov clean (skips: dev deletion protection, WAF out of INF-302 scope) |
| P1-05 | RDS module | 1 | $1,600 | 0.5 h | Fable 5 | ~70,000 fresh + cache (see P0 method note) | ~11,000 | ~$4 incl. cache-read share | ~$16/mo (db.t4g.micro ~$11.70 + 20 GB gp3 ~$2.30 + backups/PI free tier + RDS CMK $1) | Done 2026-07-17 | `infra/modules/rds`: PG 18.4 on db.t4g.micro, gp3 20→50 autoscale, dedicated CMK (storage+PI), `rds.force_ssl=1` param group, 7-day backups, deletion protection, enhanced monitoring 60 s, master credential RDS-managed in Secrets Manager w/ secrets CMK + rotation enabled (P1-06 amendment). AC: plan-test `TestRDSInstanceFlags` green; live flags verified; force_ssl in-sync after reboot of the new empty instance. TLS-refusal wire test deferred to first in-VPC client (P1-07); Checkov clean (skips: IAM DB auth unused per D§13, Multi-AZ per-env, log retention at P1-10) |
| P1-06 | Secrets module | 0.5 | $800 | 0.3 h | Fable 5 | ~60,000 fresh + cache (see P0 method note) | ~9,000 | ~$3 incl. cache-read share | ~$1.30/mo (KMS CMK $1 + 8 shells × $0.04) | Done 2026-07-17 | `infra/modules/secrets-manager`: dedicated CMK + 8 empty shells (session, OIDC ×2, AI ×3, workspace, log-destination); values arrive only via wizard/System Settings. Task amendment (stakeholder 2026-07-17): DB master credential moved to RDS-managed Secrets Manager (P1-05) instead of TF `random_password` — keeps the value out of TF state too. AC verified: zero secret versions on all shells; no `secret_string` in plan. Write-guard false positive on first attempt resolved by the amendment (no value-bearing resources needed) |
| P1-07 | ECS module | 2 | $3,200 | 0.8 h | Fable 5 | ~130,000 fresh + cache (see P0 method note) | ~20,000 | ~$6 incl. cache-read share | ~$19/mo (Fargate 0.5 vCPU/1 GB 24×7 ~$18 + logs CMK $1 + ECR/logs pennies) | Done 2026-07-17 | `infra/modules/ecs`: cluster (Container Insights), ECR repo (immutable tags, scan-on-push, KMS) + 20-image lifecycle, CMK-encrypted `/ecs/asset-mgmt/app` group (retention app-managed, ignore_changes), task def 0.5 vCPU/1 GB (secrets by ARN, awslogs, read-only rootfs, container healthcheck), service desired=1 min100/max200 w/ circuit breaker+rollback, ECS Exec on. Task role ARN-scoped (S3 prefixes, secrets prefix + RDS-managed cred, SES send, /ecs/asset-mgmt/* provisioning, EMF namespace-conditioned); execution role pull/log/inject-only. AC verified: steady state on real app image pushed as placeholder; https://dev.app.avroassets.com/healthz 200; policy sim in-scope=allowed / out-of-scope=implicitDeny (readyz 503 pending DB wiring — Phase 3/4). App is live end-to-end: DNS→TLS→ALB→Fargate |
| P1-08 | S3 attachments bucket module | 0.5 | $800 | 0.3 h | Fable 5 | ~45,000 fresh + cache (see P0 method note) | ~8,000 | ~$3 incl. cache-read share | ~$1/mo (KMS CMK $1; storage negligible until uploads) | Done 2026-07-17 | `infra/modules/attachments-bucket`: private versioned bucket w/ SSE-KMS CMK, TLS-only policy, all public access blocked, lifecycle IA@90d + noncurrent purge@30d (NFR-207) + delete-marker/multipart cleanup, quarantine/ prefix read-denied except future ClamAV scanner role (P7). AC verified live: unauth GET 403, lifecycle rules enabled, PAB all true; Checkov clean |
| P1-09 | GitHub OIDC IAM module | 1 | $1,600 | 0.6 h | Fable 5 | ~110,000 fresh + cache (see P0 method note) | ~16,000 | ~$5 incl. cache-read share | $0/mo (IAM free) | Done 2026-07-17 | `infra/modules/iam-github-oidc` (instantiated in bootstrap — account-global): OIDC provider (imported pre-existing), `gha-app-push` (ECR push scoped to asset-mgr*, ECS deploy cluster-conditioned, PassRole task/execution-only) + `gha-infra-apply` (project service set + scoped TF-state access), both under a permissions boundary denying IAM user/access-key/login-profile creation and boundary removal. AC verified: assumption green from main (run 29619840492), denied from non-main (run 29619891161); test branch deleted. Gotcha: GitHub now issues ID-annotated sub claims — trust lists classic + annotated exact values |
| P1-10 | Observability module | 1.5 | $2,400 | 0.6 h | Fable 5 | ~100,000 fresh + cache (see P0 method note) | ~15,000 | ~$5 incl. cache-read share | ~$4/mo (10 alarms ~$1 + dashboard $3 after free tier; audit group reuses ECS logs CMK) | Done 2026-07-17 | `infra/modules/observability`: audit group `/ecs/asset-mgmt/audit` fixed 365 d (no ignore_changes — never settings-driven, FR-182 #5), SNS topic (email sub pending address), D§18 alarms (ALB 5xx-rate metric-math, unhealthy targets, ECS running<desired, RDS CPU/storage, app error-rate, 3 job-failure alarms), pino `level>=50` + job-event metric filters, 6-widget dashboard, setup-token secret (FR-183; TF-generated, sensitive output for runbook, deleted by app at setup completion). AC verified: task kill → ECS alarm in 1 min + self-heal; synthetic burst → error-rate ALARM. Fix en route: CloudWatch metric math rejects MAX([m,1]) — used IF(requests>0,…) |
| P1-11 | Env composition: dev and prod | 1 | $1,600 | 0.5 h | Fable 5 | ~80,000 fresh + cache (see P0 method note) | ~12,000 | ~$4 incl. cache-read share | $0 additional (prod not applied — pipeline-only at P10-02) | Done 2026-07-17 | `envs/dev` complete (all 8 modules wired, default_tags, live); `envs/prod` composition validates but is never workstation-applied (pipeline + approval gate at P10-02): NAT gateway, distinct CIDR 10.24.0.0/22, app.avroassets.com, canonical `/ecs/asset-mgmt/*` log names (dev suffixed `-dev` — same-account collision; dev groups replaced + service re-rolled healthy). Env config inline in roots, not tfvars (repo treats `*.tfvars` as secret-bearing). AC: full dev env stands up from workstation apply — verified live end-to-end |

### Phase 2 — Deploy Pipeline and Walking Skeleton

| Task | Description | Est. days | Human-equiv cost | Agent wall-clock | Model(s) | Input tokens | Output tokens | Token cost | AWS cost delta | Status | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| P2-01 | ECR + publish job | 1 | $1,600 | 0.2 h | Fable 5 | ~40,000 fresh + cache (see P0 method note) | ~6,000 | ~$2 incl. cache-read share | $0/mo (ECR storage pennies, in P1-07 line) | Done 2026-07-17 | app-ci `publish` job: OIDC → `gha-app-push`, loads the exact artifact that passed image-scan, tags with commit SHA (immutable-tag repo from P1-07), pushes + verifies in ECR, exposes tag as workflow output. AC verified: run 29625158873 landed `c9b0455…` in ECR; GitHub Secrets contain no AWS keys (CI-412) |
| P2-02 | Infra pipeline (infra-cd.yml) | 3 | $4,800 | 1.3 h | Fable 5 | ~220,000 fresh + cache (see P0 method note) | ~30,000 | ~$9 incl. cache-read share | $0/mo (Actions free tier) | Done 2026-07-17 | Full D§17.2 pipeline: gate (blocks on app-ci failure) → static (fmt/validate/tflint+aws ruleset/Checkov, all roots) → preflight (role identity, state+lock, ACM ISSUED, image-tag resolution incl. infra-only redeploy of current tag, ECR existence, secret shells, EIP/VPC quota) → plan (saved artifact) → Terratest plan-tests → apply in reviewer-less `dev` GitHub Environment → services-stable → smoke (healthz 200, TLS 1.3) with task-def rollback. ACs verified: run 29626152708 gated out after the semgrep-failed app-ci run; RDS `publicly_accessible=true` demonstrated to fail `TestRDSInstanceFlags` locally, reverted. Fixes en route: tflint conditional NAT route target; environment-bound jobs present `environment:` OIDC subs — trust updated (both repo-claim forms) via bootstrap |
| P2-03 | Migration-at-boot entrypoint | 1 | $1,600 | 1.0 h | Fable 5 | ~180,000 fresh + cache (see P0 method note) | ~22,000 | ~$7 incl. cache-read share | $0.04/mo (db-roles secret) | Done 2026-07-17 | `dist/entrypoint.js`: verify-or-create `app_migrate` (DDL) / `app_runtime` (DML-only) roles, passwords minted on first boot into `asset-mgr/dev/db-roles` via task role (never logged/in TF); `prisma migrate deploy` as app_migrate; server as app_runtime; failure → exit 1 → circuit-breaker rollback. AC verified locally (bad migration aborts; good migration applies) and live in dev (first-boot secret init + boot-complete in CloudWatch; readyz 200 on app_runtime). Gotchas: Prisma 7 moved datasource url to `prisma.config.ts`; schema engine fetched at build for debian13 (read-only rootfs); Semgrep caught unverified TLS → RDS CA bundle baked, verify-full. **Follow-up fix 2026-07-21 (commits 53d484e/225f26b, ~0.9 h, ~$5):** the schema engine ignores `sslrootcert` and its `sslcert` reads only the first cert of a bundle — the baked CA never entered its trust store; latent until Phase 3 shipped the first real migrations (empty migrations dir skips migrate deploy), then every deploy rolled back on P1011. Fixed via `SSL_CERT_FILE` on the migrate child; verification confirmed strict (wrong-CA/wrong-hostname rejected) by local TLS-Postgres repro |
| P2-04 | Runtime config loader | 1 | $1,600 | 0.4 h | Fable 5 | ~90,000 fresh + cache (see P0 method note) | ~13,000 | ~$4 incl. cache-read share | $0/mo | Done 2026-07-17 | Global `ConfigModule`: zod-validated typed env; failures name the field never the value (NFR-225 #6); `.env` fallback via Node-native `util.parseEnv` (no dotenv dep), non-production only, real env wins, empty strings treated as unset; PrismaService/main.ts consume it. AC verified live: task definition plain `environment` carries only non-secret values (host/port/names/prefix); DB credential arrives via `secrets` ARN. 5 unit tests incl. no-value-leakage assertion. Gotcha: `process.loadEnvFile` writes don't surface under Jest — parseEnv is pure and testable |
| P2-05 | End-to-end skeleton verification | 0.5 | $800 | 0.2 h | Fable 5 | ~30,000 fresh + cache (see P0 method note) | ~4,000 | ~$2 incl. cache-read share | $0/mo | Done 2026-07-17 | **M1 gate passed:** push → app-ci (scan-gated SHA image `3f78e30…` in ECR) → infra-cd (gate/static/preflight/plan/plan-tests/apply/smoke all green, run 29626437529) → SPA over HTTPS at dev.app.avroassets.com, `/healthz` + `/readyz` 200 against RDS **as app_runtime**, boot logs in CloudWatch (`/ecs/asset-mgmt-dev/app`). Rollback safety net live: circuit breaker + smoke-failure task-def rollback |

### Phase 3 — Authentication, Sessions, RBAC

| Task | Description | Est. days | Human-equiv cost | Agent wall-clock | Model(s) | Input tokens | Output tokens | Token cost | AWS cost delta | Status | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| P3-01 | Session infrastructure | 1 | $1,600 | ~0.8 h | Fable 5 | ~1.2M | ~35k | ~$4.10 | ~$0 (no new AWS resources; session-secret shell reused) | Done | 2026-07-19 |
| P3-02 | Google OIDC login | 2.5 | $4,000 | ~1.2 h | Fable 5 | ~1.9M | ~55k | ~$6.40 | ~$0 (APP_ORIGIN env var only; deploys via existing pipeline) | Done | 2026-07-19. **Follow-up fix 2026-07-21 (commit 3fa977b, ~0.5 h, ~$3):** live Google sign-in bounced back to /login — `express-session` `regenerate()` replaces `req.session` with a new object, and the callback wrote userId/role/loginAt to the old detached one, saving the payload under the destroyed sid while the browser held the new sid's empty cookie. Unit fake had modeled regenerate as in-place reset, hiding it; fake now models destroy-and-replace and asserts against the live session. Also live-config ops same evening: seeded `idp_config` clientId via one-off Fargate task, normalized the Secrets Manager client-secret format (raw string, stripped literal angle brackets), and a lockfile-only `npm audit fix` (fast-uri high) to clear the CI deps gate. First successful live Google login → dashboard 2026-07-21 |
| P3-03 | Microsoft OIDC login | 1 | $1,600 | ~0.2 h | Fable 5 | ~0.3M | ~8k | ~$1.00 | $0 | Done | 2026-07-19 |
| P3-04 | Idle and absolute timeout | 1 | $1,600 | ~0.4 h | Fable 5 | ~0.6M | ~18k | ~$2.10 | $0 | Done | 2026-07-19 |
| P3-05 | Client session UX | 1 | $1,600 | ~0.5 h | Fable 5 | ~0.7M | ~20k | ~$2.40 | $0 | Done | 2026-07-19 |
| P3-06 | CSRF protection | 0.5 | $800 | ~0.3 h | Fable 5 | ~0.4M | ~10k | ~$1.30 | $0 | Done | 2026-07-19 |
| P3-07 | RBAC guards | 1 | $1,600 | ~0.4 h | Fable 5 | ~0.5M | ~14k | ~$1.70 | $0 | Done | 2026-07-19 |
| P3-08 | Audit interceptor | 1.5 | $2,400 | ~0.6 h | Fable 5 | ~0.9M | ~24k | ~$3.00 | $0 | Done | 2026-07-19 |
| P3-09 | `/me` + preferences API | 0.5 | $800 | ~0.3 h | Fable 5 | ~0.4M | ~11k | ~$1.40 | $0 | Done | 2026-07-19 |

### Phase 4 — Core Asset Management

| Task | Description | Est. days | Human-equiv cost | Agent wall-clock | Model(s) | Input tokens | Output tokens | Token cost | AWS cost delta | Status | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| P4-01 | Schema migration: core entities | 1.5 | $2,400 | ~0.5 h | Fable 5 | ~0.8M | ~22k | ~$2.70 | $0 (schema only; existing RDS) | Done | 2026-07-21. Prisma models + hand-written migration for `workspace_employees`, `manufacturers`, `assets`, `purchases`, `warranties` with all D§5.1 CHECKs, `AST-` identity (`GENERATED ALWAYS`), FR-110 warranty-`NONE` CHECK, D§5.4 decommissioned-unassigned backstop, FR-101 serial UNIQUE; `lifecycle_months`/`residual_value` seeds (DEC-01/02). AC verified: applied to seeded local DB and empty DB; drift check migrations↔models clean (needed `shadowDatabaseUrl` in `prisma.config.ts`, dev-only); 12 integration tests on DB-level invariants |
| P4-02 | Manufacturer seed + management API | 1 | $1,600 | ~0.4 h | Fable 5 | ~0.5M | ~15k | ~$1.90 | $0 | Done | 2026-07-21. Idempotent seed migration (20 FR-102 entries, category-tagged, 'Other' sorts last); `GET /manufacturers?category=` dropdown source (all roles) + `/settings/manufacturers` CRUD (App Admin, FR-165), no DELETE — deactivate only; audited mutations; `manufacturer/duplicate-name` 409 added to the problem catalog + web error catalog. 9 integration tests behind the full guard stack |
| P4-03 | Spec schemas (zod discriminated union) | 1 | $1,600 | ~0.2 h | Fable 5 | ~0.3M | ~9k | ~$1.10 | $0 | Done | 2026-07-21. `src/assets/spec-schemas.ts`: strict per-category schemas from the FR-103 tables (mobile/computer bases; IMEI required for phones, `imei2` optional; `cellularCapability` tablets-only; screen size laptops-only among computers) + discriminated-union view and `parseSpecs()` entry for P4-04. 20 unit tests derived from FR-103, not the implementation |
| P4-04 | Asset API | 3 | $4,800 | ~1.0 h | Fable 5 | ~1.5M | ~45k | ~$5.50 | $0 | Done | 2026-07-21. `GET/POST /assets`, `GET/PATCH /assets/{id}` (no DELETE): pagination + whitelisted filters/sorts (strict zod, unknown params 400), nested purchase+warranty writes in one transaction with the audit row, warranty-`NONE` as a structural union branch, FR-105 state machine in the service (auto transitions, 409s, decommissioned read-only), serial 409, money as decimal strings end-to-end. OpenAPI generated from the runtime zod schemas (`openapi.json` artifact + `npm run openapi`; zod 4 native JSON Schema — no new dependency; D§6 interpretation noted in commit). 27 integration + 5 contract tests |
| P4-05 | Depreciation SQL + parity tests | 2 | $3,200 | ~0.4 h | Fable 5 | ~0.6M | ~18k | ~$2.20 | $0 | Done | 2026-07-21. `src/depreciation/`: D§5.3 SQL fragment (authoritative) with injectable `compute_date`, percent-residual conversion per asset price (D§5.5), DEC-07 lifecycle-end SQL; TS mirror in exact bigint rationals (no floats), Postgres `age()` month semantics reproduced (day-of-month borrow), half-away-from-zero cent rounding. 32 boundary unit tests + 500-case seeded SQL↔TS property table — passed first run. Resolution join wiring is P4-09 |
| P4-06 | Asset list UI | 2.5 | $4,000 | ~0.6 h | Fable 5 | ~0.9M | ~28k | ~$3.40 | $0 | Done | 2026-07-21. App shell (D§11.2 sidebar + user menu + sign-out) and D§11.3 theme tokens (both palettes); shared `DataTable` (TanStack Table, server-driven sort/pagination) + `TablePagination` + `StatusBadge` with the D§11.5 severity rules; asset list page with whitelisted filters (category/status/manufacturer/search/purchase range), URL-serialized state (FR-137, defaults omitted, invalid values fall back), row multi-select + bulk schedule apply/clear bar for HR/App Admin with applied/skipped surfacing (FR-112 #2). List API gained `lifecycleEndDate` (global months per DEC-07) so the lifecycle badge needs no per-row detail call. 7 vitest unit tests (badge boundaries, URL round-trip) + 3 Playwright specs (state survival, badge boundaries, mixed bulk selection) |
| P4-07 | Asset form UI | 2.5 | $4,000 | ~0.8 h | Fable 5 | ~1.1M | ~30k | ~$3.90 | $0 | Done | 2026-07-21. Multi-step form (Details → Specs → Purchase & Warranty → Attachments placeholder, D§11 create/edit): category-driven dynamic spec fields from a declarative `SPEC_FIELDS` map mirroring the P4-03 zod unions (client hints only — server stays authoritative), manufacturer dropdown with "Other" free-text (FR-101), warranty-`NONE` hides dates, per-step inline validation gates progress, `useBlocker` unsaved-changes warning (NFR-212), failed submits preserve input + show catalog messages with field-level 400 mapping (NFR-215). Edit mode PATCHes only tracked fields; assignment/status left to P4-08 detail actions. 8 vitest unit tests (spec payload/validation) + 8 Playwright specs (create all 4 categories, category-switch keeps common input — P4-07 AC, edit, validation, unsaved-changes discard) |
| P4-08 | Asset detail page | 2 | $3,200 | ~0.4 h | Fable 5 | ~0.7M | ~20k | ~$2.60 | $0 | Done | 2026-07-21. Full record view in cards (details, specs via the P4-07 field defs, purchase, warranty with D§11.5 badges, audit-visible created/updated timestamps); computed depreciation block straight from the API `computed` payload (age humanized, current value, lifecycle badge) — value correctness is P4-05/P4-09 integration coverage, never recomputed client-side. FR-112 #3: effective schedule name + source with HR/App Admin override set/clear control. FR-105 controls: status transitions (ASSIGNED not directly offered — only the auto transition reaches it), unassign (auto-returns to In Stock); assign typeahead stubbed until the employees API (P8-03); everything read-only for View Only and decommissioned assets. 2 unit tests (age format) + 5 Playwright specs (computed block render, override set/clear source flip — P4-08 AC, status PATCH, unassign, View Only lockout) |
| P4-09 | Depreciation schedule schema + API + resolution | 2.5 | $4,000 | ~0.9 h | Fable 5 | ~1.3M | ~35k | ~$4.60 | $0 | Done | 2026-07-21. Migration: `depreciation_schedules` (method/life/residual CHECKs mirroring FR-112 bounds) + `category_schedule_assignments` (category PK = one-per-category) + `assets.depreciation_schedule_id`. API: schedule CRUD + archive (blocked while referenced), category assign/clear, bulk apply (skips decommissioned, all-or-nothing on unknown IDs), asset PATCH accepts `depreciationScheduleId` (archived rejected). D§5.5 resolution join (asset → category → global, percent residuals per asset price) wired into the asset detail `computed` block; DEC-07 lifecycle stays on global settings. OpenAPI regenerated (7 new paths). 16 integration tests incl. precedence walk checked against the P4-05 TS mirror |

### Phase 5 — Attachments

| Task | Description | Est. days | Human-equiv cost | Agent wall-clock | Model(s) | Input tokens | Output tokens | Token cost | AWS cost delta | Status | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| P5-01 | Attachment schema + presigned upload API | 1.5 | $2,400 | ~0.5 h | Fable 5 | ~0.8M | ~20k | ~$2.70 | $0 | Done | 2026-07-21. Migration: `attachments` per D§5.1 (size CHECK ≤ 25 MB, scan/context CHECKs, cascade FK, `deleted_at` for D§12 soft delete). API: `POST /assets/{id}/attachments` (HR/App Admin, FR-120) validates type/size/count *before* presigning (FR-121 — disallowed type 400, 26 MB 400, 21st file 409; count race-proofed via parent-row lock), reserves PENDING row + audit in one tx, returns 5-min presigned PUT for UUID key with content-type/length as signed headers (FR-122); GET list for all roles. New S3Service (presign is offline crypto — testable without AWS); `ATTACHMENTS_BUCKET` env wired through ECS task def (dev+prod validate). OpenAPI +1 path; 10 integration + 4 unit tests |
| P5-02 | ClamAV Lambda | 2.5 | $4,000 | ~0.9 h | Fable 5 | ~1.2M | ~30k | ~$4.20 | ~$1/mo (Lambda invokes + ECR storage, usage-priced ≈ $0 at dev volume) | Done | 2026-07-22. `lambda/clamav-scanner`: Debian + aws-lambda-ric container Lambda (2 GB/300 s) — magic-byte verification of all 8 FR-121 types then clamscan; clean tagged in place, infected/failed moved to `quarantine/` (FR-123). 13 unit tests + RIE-verified boot. `infra/modules/lambda-clamav` (D§16): immutable ECR repo + Lambda-pull policy, scanner role matching the P1-08 quarantine bucket-policy exception, least-privilege S3/KMS, S3 ObjectCreated trigger (`attachments/`), two-step bootstrap (`image_tag=""` → repo only; pin after first push), `ignore_changes[image_uri]`. `scanner-image.yml`: weekly defs rebuild (NFR-224) with EICAR smoke gate + update-function-code (dev). gha-app-push gains scoped lambda:UpdateFunctionCode (bootstrap re-applied). **AC verified live in dev**: EICAR → quarantine `scan=infected`; PNG-as-PDF → `scan=failed`; clean PDF → `scan=clean`. Two deploy fixes en route (xz-utils for RIC build; code at /var/task — platform overrides LAMBDA_TASK_ROOT). Test objects cleaned up (pre-approved). **Follow-up fix 2026-07-22 (commit 0dd6f1b, ~0.1 h, ~$1):** scanner-image's post-update `lambda wait function-updated` was denied `lambda:GetFunctionConfiguration` (the update itself succeeded — dev Lambda was current); added the read-only action to the ScannerCodeUpdate statement, bootstrap re-applied (1 in-place change), dispatch run green end-to-end incl. EICAR smoke |
| P5-03 | Scan-status sweep job | 1 | $1,600 | ~0.3 h | Fable 5 | ~0.5M | ~14k | ~$1.80 | $0 | Done | 2026-07-22. `ScanSweepJob`: 5-min cron folds the P5-02 S3 verdict tags into `attachments.scan_status` (D§12 step 4 — Lambda has no DB access by design). Advisory-lock wrapped (AGENTS §5), guarded UPDATE (only still-PENDING flips → idempotent), per-row error tolerance, actorless audit rows in the same connection (NFR-206), 200-row batches oldest-first. `S3Service.getScanVerdict` implements the tag contract: original key first, quarantine mirror on 404. 5 unit + 3 integration tests (S3 stubbed at the service seam; transition AC, catch-up, idempotence). **Follow-up fix 2026-07-22 (commits 0dd6f1b/fc0c68a/c1e2637, ~0.3 h, ~$2):** gitleaks full-history scan flagged a fake S3-path mock in this task's unit spec (generic-api-key entropy false positive) and then the first ignore-file comment that quoted it — both pinned by exact fingerprint in `.gitleaksignore` (stakeholder-approved per AGENTS §9); app-ci gained `workflow_dispatch` so path-filtered fixes can re-green the pipeline; full chain re-verified green (app-ci publish → infra-cd apply+smoke → dev task on image c1e2637, HEALTHY, D§14 CSP live) |
| P5-04 | Download + delete API | 1 | $1,600 | ~0.4 h | Fable 5 | ~0.6M | ~16k | ~$2.10 | $0 | Done | 2026-07-22. `POST /attachments/{id}/download-url` (all roles, FR-165): asset-existence authz, `CLEAN` gate — PENDING/INFECTED/FAILED → 409 `attachment/not-clean` (new catalog type), 5-min presigned GET with `attachment; filename=` disposition (sanitized). `DELETE /attachments/{id}` (HR/App Admin): soft delete (`deleted_at`, row kept for history) + immediate best-effort S3 delete of both live and quarantine keys; deleted rows 404 everywhere and free an FR-121 slot (cap counts live rows only). Audit on both ops. OpenAPI +2 paths. **AC verified live in dev**: presigned GET 200 at t=0, 403 AccessDenied at t+6 min 10 s; probe object cleaned up. 6 new integration tests (16 total in the attachment suites) |
| P5-05 | Attachment UI | 2 | $3,200 | ~0.5 h | Fable 5 | ~0.7M | ~22k | ~$2.60 | $0 | Done | 2026-07-22. `AttachmentsPanel` on asset detail + form step 4 (edit mode; create mode keeps the save-first note): drag-drop + picker with client-side type/size pre-check (server re-validates), upload intent → direct-to-S3 XHR PUT with `<progress>` (no inline styles — CSP-safe), amber "Scanning…" badge with 4 s polling until the P5-03 sweep verdict lands, list/grid (type-tile) views, download via POST-minted presigned URL (disabled unless CLEAN; server enforces), confirm-guarded delete. D§14 security headers shipped with it (helmet, design-sanctioned): explicit CSP with bucket origin in `connect-src` (the direct PUT requires it), HSTS/nosniff/Referrer-Policy — unit-tested. Catalog + `apiDelete` additions. **AC:** 6 Playwright tests incl. upload→scan→download with scan stubbed; 19 e2e green |

### Phase 6 — Notifications

| Task | Description | Est. days | Human-equiv cost | Agent wall-clock | Model(s) | Input tokens | Output tokens | Token cost | AWS cost delta | Status | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| P6-01 | Notification schema + generation job | 2 | $3,200 | ~0.4 h | Fable 5 | ~0.6M | ~16k | ~$2.10 | $0 | Done | 2026-07-22. Migration: `notifications` per D§5.1 — event/interval/status CHECKs, ack actor+timestamp pair CHECK, cascade FK, and the FR-145 `UNIQUE(asset_id, event_type, interval_label)` as the dedupe mechanism (verified to empty + seeded DB). `NotificationGenerationJob` (D§10): daily 02:00 UTC cron, advisory-locked, one set-based INSERT…SELECT computing warranty events (`NONE` drops out via `end_date IS NULL`, decommissioned excluded) × lifecycle events (settings `lifecycle_months`, DEC-01) × configured `notification_intervals` (offsets mapped to the fixed D§5.1 label vocabulary; off-vocabulary skipped w/ warn) with `<= today` catch-up and `ON CONFLICT DO NOTHING`; `runAsOf(date)` for deterministic tests, RETURNING feeds the P6-02 digest. 7 unit + 6 integration tests: every interval boundary, twice-run identical counts (AC-03), missed-day, backdated full catch-up, AC-11 notification half closed, AC-12 lifecycle-setting shift, 23505 on direct duplicate |
| P6-02 | SES digest email | 1.5 | $2,400 | ~0.3 h | Fable 5 | ~0.35M | ~10k | ~$1.30 | $0 (SES sandbox sends free tier) | Done | 2026-07-22. `EmailService` (SESv2 SendEmail, thin seam) + pure digest renderer (subject pluralization; body = asset tag / event type / event date per AC). Digest phase in the generation job selects `email_sent_at IS NULL` (self-healing if a prior run crashed between insert and send) → one text digest per opted-in active HR/App Admin (role filter beats the toggle for View Only, FR-165) → stamp; all-sends-failed leaves unstamped for retry, zero-recipient completes vacuously (no stale flood on later opt-in). `NOTIFY_FROM_EMAIL` config (unset locally = skip+log); Terraform: ECS env var wired dev+prod (`no-reply@avroassets.com`), task-role SES send perm pre-existing from P1. 3 unit + 2 integration tests (opt-out matrix, stamping, re-run silence) |
| P6-03 | Notification API + state machine | 1 | $1,600 | ~0.3 h | Fable 5 | ~0.5M | ~13k | ~$1.70 | $0 | Done | 2026-07-22. `GET /notifications` (all roles; `.strict()` whitelisted status/page/pageSize; default hides CLEARED; response carries global `openCount` for the bell) + acknowledge / clear / clear-acknowledged (HR/App Admin). State machine OPEN→ACKNOWLEDGED→CLEARED (clear also from OPEN) guarded in the UPDATE's WHERE clause — races resolve to one winner, loser gets 409 `notification/invalid-transition` (new catalog type); 404 vs 409 disambiguated after the guarded update. Acknowledge records actor+timestamp (also DB pair-CHECK from P6-01); audit rows in-transaction (NFR-206). `status=CLEARED` = App Admin audit view (service-level 403 for HR/View Only). OpenAPI paths+schemas regenerated; contract suite extended (409 contract, no DELETE on notifications). 6 integration tests; full integration run 118/118. Also fixed P6-01 test cleanup that deleted the seeded `lifecycle_months` row (restore instead of delete) |
| P6-04 | Notification UI | 1.5 | $2,400 | ~0.4 h | Fable 5 | ~0.5M | ~15k | ~$1.90 | $0 | Done | 2026-07-22. Header bar added to the shell (D§11.2) with `NotificationBell` — OPEN count badge from a pageSize=1 list under the shared `['notifications']` query prefix, 60 s poll. `NotificationsPanel` on the landing page: OPEN + ACKNOWLEDGED rows (asset link, event, interval phrase, ack attribution), acknowledge / clear / bulk clear-acknowledged for HR+App Admin with TanStack optimistic cache updates + rollback on error; every mutation invalidates the prefix so the bell updates without reload (task AC); App Admin "Cleared (audit)" tab (FR-144). View Only renders read-only (FR-165). New catalog message `notification/invalid-transition`. 5 Playwright tests (acknowledge, bulk clear, clear-from-OPEN, View Only, audit tab) + notifications list stub added to the 5 existing e2e mocks; dashboard heading assertions updated. Full e2e 31/31, web unit 18/18, verify green |

### Phase 7 — Dashboard and Reports

| Task | Description | Est. days | Human-equiv cost | Agent wall-clock | Model(s) | Input tokens | Output tokens | Token cost | AWS cost delta | Status | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| P7-01 | Dashboard aggregate API | 2 | $3,200 | | | | | | | Planned | |
| P7-02 | Dashboard UI | 2.5 | $4,000 | | | | | | | Planned | |
| P7-03 | Report queries + CSV export | 4.5 | $7,200 | | | | | | | Planned | |
| P7-04 | Report UI | 2.5 | $4,000 | | | | | | | Planned | |

### Phase 8 — Decommissioning, Workspace Sync, Settings, Profile

| Task | Description | Est. days | Human-equiv cost | Agent wall-clock | Model(s) | Input tokens | Output tokens | Token cost | AWS cost delta | Status | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| P8-01 | Decommission schema + API | 3 | $4,800 | | | | | | | Planned | |
| P8-02 | Decommission UI | 2.5 | $4,000 | | | | | | | Planned | |
| P8-03 | Workspace sync service | 2.5 | $4,000 | | | | | | | Planned | |
| P8-04 | System Settings — integrations | 4 | $6,400 | | | | | | | Planned | |
| P8-05 | System Settings — application + user management | 2.5 | $4,000 | | | | | | | Planned | |
| P8-06 | Bottom-left user menu + profile page | 1.5 | $2,400 | | | | | | | Planned | |
| P8-07 | Dark theme pass | 1.5 | $2,400 | | | | | | | Planned | |
| P8-08 | Log rotation/export job | 2 | $3,200 | | | | | | | Planned | |
| P8-09 | First-run setup wizard — setup mode + guided flow | 3.5 | $5,600 | | | | | | | Planned | |
| P8-10 | Automatic setup mode + completion page | 2.5 | $4,000 | | | | | | | Planned | |

### Phase 9 — Full Test Suites and Pipeline Completion

| Task | Description | Est. days | Human-equiv cost | Agent wall-clock | Model(s) | Input tokens | Output tokens | Token cost | AWS cost delta | Status | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| P9-01 | Seed/fixture script | 1 | $1,600 | | | | | | | Planned | |
| P9-02 | Integration suite completion | 4 | $6,400 | | | | | | | Planned | |
| P9-03 | Playwright regression suite | 3.5 | $5,600 | | | | | | | Planned | |
| P9-04 | ZAP integration | 1.5 | $2,400 | | | | | | | Planned | |
| P9-05 | Infra plan-test completion | 2 | $3,200 | | | | | | | Planned | |
| P9-06 | Dependabot + scheduled scans | 0.5 | $800 | | | | | | | Planned | |

### Phase 10 — Hardening and Launch

| Task | Description | Est. days | Human-equiv cost | Agent wall-clock | Model(s) | Input tokens | Output tokens | Token cost | AWS cost delta | Status | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| P10-01 | Security review + OWASP checklist | 2 | $3,200 | | | | | | | Planned | |
| P10-02 | Prod environment stand-up | 1 | $1,600 | | | | | | | Planned | |
| P10-03 | Backup/restore drill | 1 | $1,600 | | | | | | | Planned | |
| P10-04 | Runbook + admin documentation | 2 | $3,200 | | | | | | | Planned | |
| P10-05 | Acceptance test execution in prod | 1 | $1,600 | | | | | | | Planned | |
| P10-06 | Initial data load + role assignment | 1 | $1,600 | | | | | | | Planned | |
