#!/bin/bash
# Cursor beforeReadFile adapter. Policy lives in the shared guard:
# .agents/guards/check-read.sh (exit 0 allow / 2 deny).

set -u
input=$(cat)
path=$(printf '%s' "$input" | jq -r '.file_path // .filePath // empty')

reason=$(.agents/guards/check-read.sh "$path")
rc=$?

if [[ $rc -eq 2 ]]; then
  jq -n --arg p "$path" --arg r "$reason" '{
    permission: "deny",
    user_message: ("Blocked read of potential secret file: " + $p),
    agent_message: ("Hook denied reading " + $p + ": " + $r)
  }'
else
  echo '{ "permission": "allow" }'
fi
exit 0
