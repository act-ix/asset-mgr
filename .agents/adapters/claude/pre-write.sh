#!/bin/bash
# Claude Code PreToolUse adapter (matcher: Write|Edit|MultiEdit|NotebookEdit).
# Validates the hook schema first; on mismatch, requires human approval.
# 1. Edits to protected guardrail paths -> ask for human approval.
# 2. Content containing secret values -> deny.

set -u
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
guards="$dir/../../guards"

input=$(cat)

emit() {
  jq -n --arg d "$1" --arg r "$2" '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: $d,
      permissionDecisionReason: $r
    }
  }'
  exit 0
}

mismatch=$(printf '%s' "$input" | "$dir/schema-check.sh" \
  '^(Write|Edit|MultiEdit|NotebookEdit|StrReplace)$' \
  '.tool_input.file_path // .tool_input.notebook_path // .tool_input.path')
if [[ $? -ne 0 ]]; then
  "$guards/notify-ask.sh" "hook-schema" "$mismatch" || true
  emit "ask" "Claude Code hook schema mismatch: $mismatch. The guard adapters in .agents/adapters/claude/ may be out of date with this Claude Code version, so this action was NOT policy-checked. Approve only if you have reviewed the underlying action yourself, then update the adapters."
fi

path=$(printf '%s' "$input" | jq -r '.tool_input.file_path // .tool_input.notebook_path // .tool_input.path')

reason=$("$guards/check-protected-path.sh" "$path")
if [[ $? -eq 3 ]]; then
  # Slack reaction approval first (approver-only); timeout -> IDE/CLI ask.
  "$guards/approve-via-slack.sh" "claude-file" "$reason" "$path" >/dev/null
  case $? in
    0) : ;;  # approved: continue to content scan below
    2) emit "deny" "Denied via Slack by the authorized approver: $reason" ;;
    *) emit "ask" "$reason" ;;
  esac
fi

reason=$(printf '%s' "$input" | "$guards/check-write-content.sh")
[[ $? -eq 2 ]] && emit "deny" "$reason"

emit "allow" "ok"
