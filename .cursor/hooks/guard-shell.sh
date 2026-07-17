#!/bin/bash
# Cursor beforeShellExecution adapter. Policy lives in the shared guard:
# .agents/guards/check-command.sh (exit 0 allow / 2 deny / 3 ask).
# On "ask", Slack reaction approval is tried first (approver-only,
# .agents/guards/approve-via-slack.sh); timeout falls back to the IDE card.

set -u
input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.command // empty')

reason=$(printf '%s' "$cmd" | .agents/guards/check-command.sh)
rc=$?

if [[ $rc -eq 3 ]]; then
  .agents/guards/approve-via-slack.sh "cursor-shell" "$reason" "$cmd" >/dev/null
  case $? in
    0) rc=0 ;;
    2) rc=2; reason="Denied via Slack by the authorized approver: $reason" ;;
    *) ;;  # no decision -> keep rc=3, IDE card appears
  esac
fi

if [[ $rc -eq 2 ]]; then
  jq -n --arg r "$reason" \
    '{ permission: "deny", user_message: ("Blocked: " + $r), agent_message: ("Hook denied: " + $r) }'
elif [[ $rc -eq 3 ]]; then
  jq -n --arg r "$reason" \
    '{ permission: "ask", user_message: ("Approve: " + $r), agent_message: ("Hook requires approval: " + $r + " Wait for the user.") }'
else
  echo '{ "permission": "allow" }'
fi
exit 0
