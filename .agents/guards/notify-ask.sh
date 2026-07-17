#!/bin/bash
# Fire-and-forget Slack ping when a guard requires human approval, so
# nothing sits silently waiting in the IDE. Never blocks, never changes
# the calling guard's verdict, never writes to stdout (guards' stdout is
# their reason string; adapters' stdout is JSON).
#
# Webhook resolution order (never store the URL in this repo):
#   1. $AGENTS_SLACK_WEBHOOK environment variable
#   2. ~/.config/agents-guardrails/slack-webhook (single line, chmod 600)
# If neither is configured, exits silently — the guards work unchanged.
#
# Usage: notify-ask.sh <source-tag> <reason> [prefix]
#   prefix defaults to "Approval pending" (the ask case); stop/completion
#   adapters pass their own (e.g. "Agent stopped").

set -u
src="${1:-agent}"
reason="${2:-approval required}"
prefix="${3:-Approval pending}"

# When interactive Slack approval is configured (bot token present), the
# approval request message itself is the notification — skip the plain
# webhook ping for asks to avoid double-posting. Other prefixes (e.g. the
# stop hook's "Agent stopped") still ping.
if [[ "$prefix" == "Approval pending" ]]; then
  if [[ -n "${AGENTS_SLACK_BOT_TOKEN:-}" || -r "$HOME/.config/agents-guardrails/slack-bot-token" ]]; then
    exit 0
  fi
fi

hook="${AGENTS_SLACK_WEBHOOK:-}"
cfg="$HOME/.config/agents-guardrails/slack-webhook"
if [[ -z "$hook" && -r "$cfg" ]]; then
  hook=$(head -n 1 "$cfg")
fi
[[ -z "$hook" ]] && exit 0
command -v curl >/dev/null 2>&1 || exit 0

repo=$(basename "${PWD:-unknown}")
mention="<@${AGENTS_SLACK_MENTION:-U09JSNQ0PA7}>"
text="$mention $prefix — $repo [$src]: $reason"
payload=$(jq -n --arg t "$text" '{text: $t}' 2>/dev/null) || exit 0

# Backgrounded so the guard returns to the agent immediately.
( curl -sS -m 4 -X POST -H 'Content-type: application/json' \
    --data "$payload" "$hook" >/dev/null 2>&1 & ) >/dev/null 2>&1

exit 0
