#!/bin/bash
# Cursor preToolUse adapter (Write|StrReplace|Edit). Policy lives in the
# shared guard: .agents/guards/check-write-content.sh (exit 0 allow / 2 deny).

set -u
input=$(cat)

reason=$(printf '%s' "$input" | .agents/guards/check-write-content.sh)
rc=$?

if [[ $rc -eq 2 ]]; then
  jq -n --arg r "$reason" '{
    permission: "deny",
    user_message: ("Blocked write: " + $r),
    agent_message: ("Blocked write: " + $r)
  }'
else
  echo '{ "permission": "allow" }'
fi
exit 0
