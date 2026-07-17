#!/bin/bash
# Claude Code PreToolUse adapter (matcher: Bash).
# Also accepts tool_name "Shell": Cursor routes shell calls through this
# hook pipeline under that name when plugins are installed.
# Validates the hook schema first; on mismatch, requires human approval.
# Then translates the shared command guard's verdict back to Claude.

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

mismatch=$(printf '%s' "$input" | "$dir/schema-check.sh" '^(Bash|Shell)$' '.tool_input.command')
if [[ $? -ne 0 ]]; then
  "$guards/notify-ask.sh" "hook-schema" "$mismatch" || true
  emit "ask" "Claude Code hook schema mismatch: $mismatch. The guard adapters in .agents/adapters/claude/ may be out of date with this Claude Code version, so this action was NOT policy-checked. Approve only if you have reviewed the underlying action yourself, then update the adapters."
fi

cmd=$(printf '%s' "$input" | jq -r '.tool_input.command')

reason=$(printf '%s' "$cmd" | "$guards/check-command.sh")
rc=$?
[[ $rc -eq 2 ]] && emit "deny" "$reason"
if [[ $rc -eq 3 ]]; then
  # Slack reaction approval first (approver-only); timeout -> IDE/CLI ask.
  "$guards/approve-via-slack.sh" "claude-shell" "$reason" "$cmd" >/dev/null
  case $? in
    0) emit "allow" "Approved via Slack by the authorized approver." ;;
    2) emit "deny" "Denied via Slack by the authorized approver: $reason" ;;
    *) emit "ask" "$reason" ;;
  esac
fi
emit "allow" "ok"
