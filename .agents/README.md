# .agents/ — Universal Agent Guardrails

Tool-agnostic enforcement of the guardrails defined in [`AGENTS.md` §9](../AGENTS.md). The policy logic lives here once; every agent tool (Cursor, Claude Code, git itself) wires into it through a thin adapter. Adding a new tool never means re-implementing the rules.

## Layout

```
.agents/
├── guards/                     # Core policy — tool-agnostic, plain stdin/args + exit codes
│   ├── check-command.sh        # Shell: deny catastrophic; ask on shared/remote/cloud
│   │                           #   destructive ops; local-ephemeral dev ops auto-allowed;
│   │                           #   phase-mode aware (see "Phase Mode" below)
│   ├── check-read.sh           # File reads: deny secret material (.env, keys, tfstate…)
│   ├── check-write-content.sh  # Written content: deny embedded secrets (AWS keys, tokens…)
│   ├── check-protected-path.sh # Edits under .agents/, .cursor/, .claude/: ask
│   ├── audit-log.sh            # Self-rotating audit trail of agent shell commands
│   └── notify-ask.sh           # Slack ping on every "ask" so approvals never wait silently
├── adapters/
│   └── claude/                 # Claude Code hook adapters + schema-check.sh
├── git-hooks/
│   └── pre-commit              # Secret scan of staged changes (any tool, any human)
├── audit/                      # Local audit logs (git-ignored)
├── validate.sh                 # Self-test: proves guards + wiring still work (CI-safe)
└── install.sh                  # Per-clone setup: chmod, git hooksPath, validate
```

## Phase Mode (development vs production)

`.agents/mode` holds the current posture — `development` or `production` (missing file = production; `AGENTS_MODE` env var overrides, used by tests). Stakeholder-approved 2026-07-17 to keep pre-launch development flowing with fewer approvals.

| Operation | development | production |
|---|---|---|
| `terraform apply` (dev/bootstrap scope) | allow | ask |
| `terraform apply` touching `envs/prod` / prod resources (cmd or cwd) | ask | ask |
| `terraform destroy` | ask | ask |
| Dev-scoped resource churn (`asset-mgr-dev*` deregister/delete/reboot/modify) | allow | ask |
| Non-dev-scoped AWS deletion/termination | ask | ask |
| Data deletion — S3 rm/rb, RDS/secret/KMS delete (any env, incl. dev) | ask | ask |
| `prisma migrate deploy` | allow | ask |
| Tier-1 denies, secret reads/writes, force-push, history rewrite, self-protection | unchanged | unchanged |

Flip to `production` at launch (P10-02) and for post-launch work (feature enhancements, bug fixes). The mode file sits under `.agents/` self-protection: agents cannot change it without human approval.

## Guard Contract

Every guard is a plain script — no JSON, no tool-specific assumptions:

| Input | Output | Exit codes |
|---|---|---|
| Command/content on stdin, or path as `$1` | One-line reason on stdout when not allowed | `0` allow · `2` deny (hard block) · `3` ask (needs human approval) |

An adapter's only job is translating its tool's hook format to this contract and back.

## Current Integrations

- **Cursor** — `.cursor/hooks.json` + `.cursor/hooks/*.sh` adapters (beforeShellExecution, beforeReadFile, preToolUse, afterShellExecution). Loaded automatically by Cursor.
- **Claude Code** — `.claude/settings.json` + `adapters/claude/*.sh` (PreToolUse for Bash/Write/Edit/Read, PostToolUse audit). Loaded automatically by Claude Code in this repo. Every call is first run through `adapters/claude/schema-check.sh`: if the hook payload no longer matches the schema the adapters were written against (renamed tool, missing field, invalid JSON), the decision falls back to **ask** — the action is never silently allowed unchecked. A mismatch means Anthropic changed the hook format; review the action manually, then update the adapters.
- **git** — `git-hooks/pre-commit` scans staged content for secrets regardless of which tool (or human) staged it. Requires one-time setup below.

## Audit Log

All adapters append to `audit/shell-audit.log` (`timestamp | source | exit | command`). The log is self-rotating: past 10,000 lines it is trimmed to the most recent 5,000, so it stays bounded while always holding the latest activity. Override with `AGENTS_AUDIT_MAX_LINES` / `AGENTS_AUDIT_KEEP_LINES` (and `AGENTS_AUDIT_DIR` for tests).

## Approval Notifications (Slack)

Whenever any guard returns **ask** — from any wired tool — `guards/notify-ask.sh` posts a one-line ping to a Slack incoming webhook so a pending approval never sits unnoticed. The approval itself still happens in the IDE; Slack is notification-only by design (a chat reaction is not an identity-bound approval).

In addition, Cursor's `stop` hook (`.cursor/hooks/notify-stop.sh`) pings the same webhook every time an agent turn ends — completed, aborted, or error — so a stopped or waiting agent is always announced, not just guard-level asks. The stop hook always returns `{}`: it never auto-continues the agent.

## Interactive Approval from Slack (reaction-based)

When a bot token is configured, guard "ask" verdicts are first offered for approval in **#dev-assetmgr**: `guards/approve-via-slack.sh` posts the full context (source, reason, exact command/path) and polls the message's reactions for up to `AGENTS_SLACK_APPROVAL_WINDOW` (default 120 s).

- **Only the authorized approver counts** (`AGENTS_SLACK_APPROVER`, default `U09JSNQ0PA7`). Reactions from every other user ID are ignored — enforced against Slack's authoritative per-user reaction data, and covered by validation tests.
- ✅ / 👍 approves; ❌ / 👎 denies; **deny wins** if both are present. Every remote decision is written to the audit log.
- No decision, API failure, or missing token → exit 3 → the native IDE approval card appears, exactly as before. The Slack path can never be *more* permissive than the IDE flow, and Tier-1 hard denies are never offered for approval anywhere.
- Token lives at `~/.config/agents-guardrails/slack-bot-token` (`chmod 600`) or `AGENTS_SLACK_BOT_TOKEN`; scopes: `chat:write`, `reactions:read`, `channels:history`. Never in the repo.
- **Duplicate suppression:** Cursor runs both its native and Claude-compatible hook pipelines for the same action, so requests are deduplicated by content (guard reason + exact command/path — never the source tag). The twin request reuses the first decision within `AGENTS_APPROVAL_DECISION_TTL` (default 90 s) via a lock in `audit/approval-cache/`; concurrent twins wait on the first poster's decision instead of posting again. One action → one message → one reaction.
- Hook timeouts in `.cursor/hooks.json` and `.claude/settings.json` are sized (150 s) to outlive the approval window.

Configure the webhook in either place (never commit it — webhook URLs are secrets):

1. `AGENTS_SLACK_WEBHOOK` environment variable, or
2. `~/.config/agents-guardrails/slack-webhook` — a single-line file, `chmod 600`.

This project's notification channel is **#dev-assetmgr**; bind the webhook to it and name the Slack app something like "Cursor Agent" so pings post under a bot identity rather than a personal account.

Unconfigured, the notifier is a silent no-op. A failed or slow post never blocks a guard or changes its verdict (fire-and-forget, 4-second cap, backgrounded).

## Setup (once per clone)

```bash
.agents/install.sh
```

This makes the scripts executable, points `git config core.hooksPath` at `.agents/git-hooks`, and runs the validation suite.

## Validation

```bash
.agents/validate.sh
```

Runs the full assertion suite: environment checks (jq, executability, adapter wiring), behavioral tests of every deny/ask/allow rule, Claude adapter schema-mismatch fallbacks, and audit-log rotation. Wire it into CI so a weakened guard fails the build.

## Wiring a New Tool

1. Find the tool's pre-execution hook mechanism (most agent CLIs have one).
2. Write an adapter that extracts the command/path/content from the tool's hook input, pipes it to the matching guard, and maps exit codes `0/2/3` to the tool's allow/deny/ask responses.
3. For tools with no ask concept, map `3` to deny with the reason text (fail safe).
4. Add the adapter path to `validate.sh` so CI verifies it stays executable.

## Rules of the Road

- These files are self-protecting: agents need explicit human approval to modify anything under `.agents/`, `.cursor/`, or `.claude/` — enforced by both the file-tool guards and the command guard (which also catches `sed`/`chmod`/redirects targeting these paths and `git config core.hooksPath` changes).
- Never weaken a rule to unblock a task. If a guard fires on legitimate work, a human approves that one action; changing the rule itself is a reviewed change.
- Policy text lives in `AGENTS.md` §9; this folder is its enforcement. Keep them in sync — a rule change updates both in the same PR.
