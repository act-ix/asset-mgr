#!/bin/bash
# Claude Code PreToolUse adapter (matcher: Read).
# Validates the hook schema first; on mismatch, requires human approval.
# Blocks reads of files that hold secret material.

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

mismatch=$(printf '%s' "$input" | "$dir/schema-check.sh" '^Read$' '.tool_input.file_path // .tool_input.path')
if [[ $? -ne 0 ]]; then
  "$guards/notify-ask.sh" "hook-schema" "$mismatch" || true
  emit "ask" "Claude Code hook schema mismatch: $mismatch. The guard adapters in .agents/adapters/claude/ may be out of date with this Claude Code version, so this action was NOT policy-checked. Approve only if you have reviewed the underlying action yourself, then update the adapters."
fi

path=$(printf '%s' "$input" | jq -r '.tool_input.file_path // .tool_input.path')

reason=$("$guards/check-read.sh" "$path")
[[ $? -eq 2 ]] && emit "deny" "$reason"

emit "allow" "ok"
