#!/bin/bash
# Universal shell-command guard. Tool-agnostic: no JSON, no agent-specific I/O.
#
# Contract:
#   stdin:  the raw command string
#   stdout: one-line reason (only when not allowed)
#   exit 0: allow
#   exit 2: DENY  (never run, no override)
#   exit 3: ASK   (requires explicit human approval)
#
# Policy source: AGENTS.md §9 "Guardrails (Hard Stops)".
#
# PHASE MODE (stakeholder-approved 2026-07-17): the file .agents/mode holds
# "development" or "production" (AGENTS_MODE env var overrides, for tests).
#   development — Tier-2 asks are relaxed for operations scoped to the dev
#     environment (asset-mgr-dev / asset-mgr/dev resources, terraform apply
#     outside envs/prod, prisma migrate deploy, plain non-force git push —
#     stakeholder 2026-07-21) so routine development flows without
#     approvals. Tier-1 denies, self-protection, repo/docs/git
#     protections, and anything prod-scoped keep asking/denying.
#   production — every Tier-2 ask applies (pre-launch posture). Flip the
#     mode file back at launch (P10-02) — see AGENTS.md §9.
# The mode file lives under .agents/, so changing it requires human approval
# by the self-protection rule.

set -u
guard_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cmd=$(cat)

[[ -z "$cmd" ]] && exit 0

phase_mode="${AGENTS_MODE:-}"
if [[ -z "$phase_mode" ]]; then
  phase_mode="production"
  [[ -f "$guard_dir/../mode" ]] && phase_mode=$(tr -d '[:space:]' < "$guard_dir/../mode")
fi

deny() { printf '%s\n' "$1"; exit 2; }
ask()  { "$guard_dir/notify-ask.sh" "shell" "$1" || true; printf '%s\n' "$1"; exit 3; }
matches() { printf '%s' "$cmd" | grep -Eiq -- "$1"; }
is_dev_mode() { [[ "$phase_mode" == "development" ]]; }

# True when dev mode is on AND the command names dev-env resources AND
# nothing prod-scoped appears anywhere in it.
dev_scoped() {
  is_dev_mode || return 1
  printf '%s' "$cmd" | grep -Eq 'asset-mgr-dev|asset-mgmt-dev|asset-mgr/dev' || return 1
  printf '%s' "$cmd" | grep -Eq 'asset-mgr-prod|asset-mgr/prod|envs/prod' && return 1
  return 0
}

# ---------------------------------------------------------------------------
# Tier 1: HARD DENY — catastrophic or never-legitimate
# ---------------------------------------------------------------------------

matches '\brm\b[^|;&]*(-[a-z]*r[a-z]*|--recursive)[^|;&]*\s+(/|/\*|~|~/|\$HOME)\s*(;|&|\||$)' && \
  deny "Recursive delete of / or home directory."

matches ':\(\)\s*\{.*\}\s*;?\s*:' && \
  deny "Fork bomb pattern."

matches '\bmkfs(\.[a-z0-9]+)?\b' && \
  deny "mkfs would destroy a filesystem."

matches '\bdd\b[^|;&]*\bof=/dev/(sd|nvme|hd|vd|xvd)' && \
  deny "dd writing directly to a raw block device."

matches '\b(curl|wget)\b[^|;&]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b' && \
  deny "Piping downloaded content directly into a shell. Download, inspect, then run explicitly."

matches '\bgit\s+push\b[^|;&]*(--force(-with-lease)?|\s-f\b)[^|;&]*\b(main|master|origin/main|origin/master)\b' && \
  deny "Force-push to main/master rewrites published history."

matches '\baws\s+secretsmanager\s+get-secret-value\b' && \
  deny "This would print a secret value to the terminal. Reference secrets by ARN/name only."

matches '\baws\s+ssm\s+get-parameter[s]?\b[^|;&]*--with-decryption' && \
  deny "This would print a decrypted SSM parameter to the terminal."

# ---------------------------------------------------------------------------
# Tier 2: ASK — destructive but sometimes legitimate; human approval required
#
# Continuous-development policy: LOCAL-EPHEMERAL operations are allowed
# without approval so agent development can proceed uninterrupted —
# workspace/tmp file deletion, local git surgery (reset --hard, clean,
# branch -D), the docker-compose dev stack, and destructive SQL / prisma
# resets against local databases. Approval remains required for anything
# cloud, shared, remote, or outside the workspace.
# ---------------------------------------------------------------------------

# Self-protection: mutations of agent guardrail/config directories
matches '\b(rm|mv|cp|chmod|chown|chattr|truncate|sed|tee|ln|touch|install|rsync|unlink|shred)\b[^|;&]*\.(cursor|agents|claude)/' && \
  ask "Modifies protected agent-guardrail files under .cursor/, .agents/, or .claude/."
matches '>>?\s*[^|;&]*\.(cursor|agents|claude)/' && \
  ask "Redirects output into protected agent-guardrail files."
matches '\bgit\s+config\b[^|;&]*core\.hooksPath' && \
  ask "Changes the git hooks path (could disable the pre-commit secret scan)."

# Recursive/forced deletes: allowed for relative (workspace) and /tmp paths;
# approval required when an absolute path outside the workspace, ~ or $HOME
# is targeted. (rm -rf of / or home is Tier-1 denied above.)
if matches '\brm\b\s+[^|;&]*(-[a-z]*[rf][a-z]*|--recursive|--force)|\bfind\b[^|;&]*-delete\b'; then
  matches '(^|[[:space:]='"'"'"])\.\.(/|[[:space:]]|$)' && \
    ask "Recursive/forced delete using a parent-directory (..) path."
  wd="$PWD"
  for tok in $(printf '%s' "$cmd" | grep -oE "(^|[[:space:]='\"])(/|~|\\\$HOME)[^[:space:]'\"]*" | sed -E "s/^[[:space:]='\"]//"); do
    case "$tok" in
      "$wd"/*|"$wd"|/tmp/*|/dev/null) ;;
      *) ask "Recursive/forced delete touching a path outside the workspace: $tok" ;;
    esac
  done
fi

# Terraform mutations. destroy always asks. In development mode, apply is
# allowed unless anything prod-scoped appears in the command or the working
# directory (prod applies flow only through the pipeline — AGENTS.md §9).
matches '\bterraform\s+destroy\b' && \
  ask "terraform destroy tears down real infrastructure."
if matches '\bterraform\s+apply\b'; then
  if is_dev_mode && ! matches 'envs/prod|asset-mgr-prod|asset-mgr/prod' && [[ "$PWD" != *envs/prod* ]]; then
    :
  else
    ask "terraform apply can create or destroy real infrastructure."
  fi
fi

# AWS data deletion always asks (dev data included): S3 removals and RDS
# instance/snapshot deletion are unrecoverable data operations.
matches '\baws\s+s3\s+(rm|rb)\b|\baws\s+s3api\s+delete-(object|bucket)' && \
  ask "S3 object/bucket deletion."
matches '\baws\s+rds\s+delete-db' && \
  ask "RDS instance/snapshot deletion."
matches '\baws\s+(secretsmanager|kms)\s+(delete|schedule-key-deletion|disable)[a-z-]*' && \
  ask "Secret or KMS key deletion/disable."
# Other AWS resource churn (deregister task defs, delete log streams, etc.):
# allowed in development mode when explicitly dev-scoped; asks otherwise.
if matches '\baws\s+[a-z0-9-]+\s+(delete|terminate|remove|deregister|disable)-[a-z-]+'; then
  dev_scoped || ask "AWS resource deletion/termination."
fi
if matches '\baws\s+rds\s+(stop|reboot|modify)-db'; then
  dev_scoped || ask "RDS instance state change."
fi

# Destructive SQL / prisma resets: allowed against local databases (no host,
# localhost, 127.0.0.1, or the docker-compose stack); approval required when
# a remote host is indicated. `prisma migrate deploy` still asks (it targets
# whatever DATABASE_URL points at, including shared environments).
if matches '\b(drop|truncate)\s+(table|database|schema|index)\b|\bdelete\s+from\b|\bprisma\s+migrate\s+reset\b'; then
  matches 'amazonaws\.com|\.rds\.' && \
    ask "Destructive SQL against what looks like a remote/RDS database."
  host=$(printf '%s' "$cmd" | grep -oE '(\-h|--host)[= ][^[:space:]]+' | head -1 | sed -E 's/^(-h|--host)[= ]//')
  if [[ -n "$host" && "$host" != "localhost" && "$host" != "127.0.0.1" ]]; then
    ask "Destructive SQL against a non-local host: $host"
  fi
  conn=$(printf '%s' "$cmd" | grep -oE '(postgres(ql)?|mysql)://[^[:space:]]+' | head -1)
  if [[ -n "$conn" ]] && ! printf '%s' "$conn" | grep -Eq 'localhost|127\.0\.0\.1'; then
    ask "Destructive SQL via a non-local connection string."
  fi
fi
# prisma migrate deploy targets whatever DATABASE_URL points at. During the
# development phase the only reachable databases are local/dev, so it flows;
# production mode restores the approval gate.
if matches '\bprisma\s+migrate\s+deploy\b'; then
  is_dev_mode || ask "prisma migrate deploy — targets whatever DATABASE_URL points at."
fi

# Git: anything that leaves the local clone still asks (force-push, history
# rewrite); purely local surgery (reset --hard, clean, branch -D) is allowed
# for continuous development — recoverable via reflog and PR review.
matches '\bgit\s+push\b[^|;&]*(--force(-with-lease)?|\s-f\b)' && \
  ask "git force-push."
# Plain (non-force) push: pre-approved in development mode (stakeholder
# 2026-07-21) so the single-agent direct-to-main flow doesn't stall on
# routine publishes; production mode restores the approval gate.
if matches '\bgit\s+push\b'; then
  is_dev_mode || ask "git push in production mode requires approval."
fi
matches '\bgit\s+(filter-branch|filter-repo)\b' && \
  ask "git history rewrite."

# Docker / Kubernetes: the local compose dev stack is ephemeral by design
# (allowed, incl. down -v); machine-wide prunes and any kubectl still ask.
matches '\bdocker\s+(system|volume|image|container|network)\s+prune\b' && \
  ask "docker prune removes data across all local projects."
matches '\bkubectl\s+delete\b' && \
  ask "kubectl delete."

# System state
matches '\b(shutdown|reboot|halt|poweroff)($|[^-a-z])' && \
  ask "Host shutdown/reboot."
matches '\bchmod\b[^|;&]*(-R\s+)?(777|a\+rwx)' && \
  ask "chmod 777 / a+rwx is a security risk."
matches '\bcrontab\s+-r\b' && \
  ask "crontab -r wipes all cron jobs."

# Publishing / releases
matches '\b(npm|yarn|pnpm)\s+publish\b' && \
  ask "Package publish."
matches '\bgh\s+(repo\s+delete|release\s+delete|secret\s+set)\b' && \
  ask "GitHub repo/release deletion or secret change."

# Reading secret material via shell (bypasses file-read guards).
# .env.example is a committed template with no real values — allowed.
scrubbed=$(printf '%s' "$cmd" | sed 's/\.env\.example//g')
printf '%s' "$scrubbed" | grep -Eiq -- '\b(cat|less|more|head|tail|strings|xxd|bat)\b[^|;&]*(\.env(\.[a-z]+)?\b|\.pem\b|\.key\b|id_rsa|id_ed25519|\.aws/credentials|\.netrc|\.npmrc|terraform\.tfstate|\.tfvars)' && \
  ask "Reads a file that may contain secrets. Never echo its contents."

exit 0
