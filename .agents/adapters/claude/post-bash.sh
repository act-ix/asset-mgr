#!/bin/bash
# Claude Code PostToolUse adapter (matcher: Bash).
# Appends the executed command to the shared audit log. Never blocks.
# PostToolUse cannot ask for approval, so a schema mismatch is recorded
# in the audit log instead of silently dropping the entry.

set -u
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
guards="$dir/../../guards"

input=$(cat)

mismatch=$(printf '%s' "$input" | "$dir/schema-check.sh" '^(Bash|Shell)$' '.tool_input.command')
if [[ $? -ne 0 ]]; then
  printf 'SCHEMA MISMATCH (%s) — raw entry not parsed' "$mismatch" | \
    "$guards/audit-log.sh" "claude" "?"
  exit 0
fi

cmd=$(printf '%s' "$input" | jq -r '.tool_input.command')
code=$(printf '%s' "$input" | jq -r '.tool_response.exit_code // .tool_response.exitCode // "?"' 2>/dev/null || echo "?")

printf '%s' "$cmd" | "$guards/audit-log.sh" "claude" "$code"
exit 0
