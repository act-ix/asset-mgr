#!/bin/bash
# Cursor preToolUse adapter (Write|StrReplace|Edit|Delete). Policy lives in
# the shared guard: .agents/guards/check-protected-path.sh (exit 0 / 3 ask).
# Protects .agents/, .cursor/, and .claude/ from unapproved agent edits.

set -u
input=$(cat)

path=$(printf '%s' "$input" | jq -r '
  .tool_input.path
  // .tool_input.file_path
  // .tool_input.filePath
  // .tool_input.target_notebook
  // empty')

reason=$(.agents/guards/check-protected-path.sh "$path")
rc=$?

if [[ $rc -eq 3 ]]; then
  # Slack reaction approval first (approver-only); timeout -> IDE card.
  .agents/guards/approve-via-slack.sh "cursor-file" "$reason" "$path" >/dev/null
  case $? in
    0) rc=0 ;;
    2) rc=2; reason="Denied via Slack by the authorized approver: $reason" ;;
    *) ;;
  esac
fi

if [[ $rc -eq 2 ]]; then
  jq -n --arg r "$reason" \
    '{ permission: "deny", user_message: ("Blocked: " + $r), agent_message: ("Hook denied: " + $r) }'
elif [[ $rc -eq 3 ]]; then
  jq -n --arg p "$path" --arg r "$reason" '{
    permission: "ask",
    user_message: ("Approve: agent wants to modify a protected guardrail file: " + $p),
    agent_message: ("Hook requires approval: " + $r)
  }'
else
  echo '{ "permission": "allow" }'
fi
exit 0
