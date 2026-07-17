#!/bin/bash
# Cursor stop-hook adapter: pings Slack whenever an agent turn ends, so a
# stopped or waiting agent never goes unnoticed (task complete, aborted,
# or error — anything that halts autonomous development).
#
# Notification-only: always returns {} and never auto-continues the agent.
# Uses the shared notifier, so it is a silent no-op until the Slack webhook
# is configured (see .agents/README.md).

set -u
input=$(cat)

status=$(printf '%s' "$input" | jq -r '.status // "unknown"' 2>/dev/null)

case "$status" in
  completed) msg="Turn completed — work is done or I'm awaiting your next input/approval." ;;
  aborted)   msg="Turn ABORTED — stopped mid-task; review in Cursor." ;;
  error)     msg="Turn ended with an ERROR — autonomous work halted; review in Cursor." ;;
  *)         msg="Turn ended (status: $status)." ;;
esac

.agents/guards/notify-ask.sh "cursor-stop" "$msg" "Agent stopped" || true

echo '{}'
exit 0
