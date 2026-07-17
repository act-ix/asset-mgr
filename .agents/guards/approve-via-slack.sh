#!/bin/bash
# Interactive Slack approval for guard "ask" verdicts. Posts the full context
# to the notification channel and polls for a reaction decision.
#
# SECURITY INVARIANT: only reactions from the single authorized approver
# (AGENTS_SLACK_APPROVER) count. Reactions from every other user ID are
# ignored entirely. Deny takes precedence over approve. On timeout or any
# API failure the caller falls back to the native IDE approval card, so
# this path can only ever be as permissive as the IDE flow.
#
# Usage: approve-via-slack.sh <source-tag> <reason> <detail>
# Exit:  0 approved · 2 denied · 3 no decision (fall back to IDE ask)

set -u
src="${1:-agent}"
reason="${2:-approval requested}"
detail="${3:-}"

dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

api="${AGENTS_SLACK_API_BASE:-https://slack.com/api}"
channel="${AGENTS_SLACK_CHANNEL:-C0BHVHFL8LV}"          # #dev-assetmgr
approver="${AGENTS_SLACK_APPROVER:-U09JSNQ0PA7}"        # Brian — sole approver
window="${AGENTS_SLACK_APPROVAL_WINDOW:-120}"
interval="${AGENTS_SLACK_POLL_INTERVAL:-3}"

token="${AGENTS_SLACK_BOT_TOKEN:-}"
token_file="$HOME/.config/agents-guardrails/slack-bot-token"
[[ -z "$token" && -r "$token_file" ]] && token=$(head -n 1 "$token_file")
[[ -z "$token" ]] && exit 3
command -v curl >/dev/null 2>&1 || exit 3
command -v jq >/dev/null 2>&1 || exit 3

# --- Duplicate-request dedup -------------------------------------------------
# Cursor runs both its native hook pipeline and the Claude-compatible one for
# the same action, so every gated action would ask twice. Key the request by
# its content (reason + exact action, NOT the source tag): the twin request
# reuses the first decision instead of posting a second message. Different
# actions never share a key.
cache_dir="${AGENTS_APPROVAL_CACHE_DIR:-$dir/../audit/approval-cache}"
mkdir -p "$cache_dir" 2>/dev/null
decision_ttl="${AGENTS_APPROVAL_DECISION_TTL:-90}"
key=$(printf '%s|%s' "$reason" "$detail" | sha256sum | cut -c1-32)
lock="$cache_dir/$key"

# Prune stale entries so the cache stays bounded.
find "$cache_dir" -mindepth 1 -maxdepth 1 -mmin +15 -exec rm -rf {} + 2>/dev/null

reuse_decision() {  # exits 0/2 if a fresh cached decision exists, else returns
  [[ -f "$lock/decision" ]] || return 0
  local age d
  age=$(( $(date +%s) - $(stat -c %Y "$lock/decision" 2>/dev/null || echo 0) ))
  (( age <= decision_ttl )) || return 0
  d=$(cat "$lock/decision" 2>/dev/null)
  if [[ "$d" == "allow" ]]; then
    printf 'REUSED Slack approval (dedup, %ss old) [%s]: %s' "$age" "$src" "$reason" | \
      "$dir/audit-log.sh" "slack-approval" "allow-cached"
    exit 0
  elif [[ "$d" == "deny" ]]; then
    printf 'REUSED Slack denial (dedup, %ss old) [%s]: %s' "$age" "$src" "$reason" | \
      "$dir/audit-log.sh" "slack-approval" "deny-cached"
    exit 2
  fi
}

# Sequential twin: the other pipeline already got a decision — reuse it.
reuse_decision

# Concurrent twin: another caller holds the lock and is polling right now.
# Wait for its decision instead of posting a duplicate message.
if ! mkdir "$lock" 2>/dev/null; then
  waited=0
  while (( waited < window )); do
    sleep "$interval"
    waited=$((waited + interval))
    reuse_decision
  done
  exit 3
fi

req_id="req-$(date +%s)-$$"
repo=$(basename "${PWD:-unknown}")

# Human answer to "what am I actually approving?", derived from the source.
case "$src" in
  cursor-shell|claude-shell|shell)
    action="Execute the shell command below, exactly as shown, with the agent's local privileges. It matched a guarded pattern and will NOT run unless approved." ;;
  cursor-file|claude-file)
    action="Modify the protected guardrail/config file below. These files enforce the agent safety rules, so changes to them require your sign-off." ;;
  *)
    action="Perform the gated action described below." ;;
esac

text=":closed_lock_with_key: <@$approver> *Approval required* — \`$repo\` ($req_id)

*What you are approving:* $action

*Why it was gated:* $reason
*Requested by:* \`$src\` agent
*Working directory:* \`${PWD:-unknown}\`
*Host:* \`$(hostname 2>/dev/null || echo unknown)\`  ·  *Time:* $(date -u '+%Y-%m-%d %H:%M:%S UTC')

*Exact action:*
\`\`\`$detail\`\`\`

*Your options* (only <@$approver> counts — all other reactions are ignored):
:white_check_mark: approve — the action runs immediately
:x: deny — the action is blocked and the agent is told why
no reaction — falls back to the Cursor approval card after ${window}s"

post() {  # $1 = message text, $2 = optional thread ts
  jq -n --arg c "$channel" --arg t "$1" --arg ts "${2:-}" \
    '{channel: $c, text: $t} + (if $ts == "" then {} else {thread_ts: $ts} end)' | \
  curl -sS -m 8 -X POST -H "Authorization: Bearer $token" \
    -H 'Content-type: application/json; charset=utf-8' \
    --data @- "$api/chat.postMessage" 2>/dev/null
}

resp=$(post "$text") || exit 3
[[ "$(printf '%s' "$resp" | jq -r '.ok // false')" == "true" ]] || exit 3
ts=$(printf '%s' "$resp" | jq -r '.ts // empty')
[[ -z "$ts" ]] && exit 3

# jq filter: does the named reaction set include one placed by the approver?
reacted_by_approver='.message.reactions[]? | select([.name] | inside($names)) | .users[]? | select(. == $u)'
approve_names='["white_check_mark","heavy_check_mark","+1","thumbsup"]'
deny_names='["x","heavy_multiplication_x","-1","thumbsdown","no_entry","no_entry_sign"]'

elapsed=0
while (( elapsed < window )); do
  sleep "$interval"
  elapsed=$((elapsed + interval))

  r=$(curl -sS -m 8 -G -H "Authorization: Bearer $token" \
        --data-urlencode "channel=$channel" \
        --data-urlencode "timestamp=$ts" \
        "$api/reactions.get" 2>/dev/null) || continue

  # Deny wins over approve if both are present.
  if printf '%s' "$r" | jq -e --arg u "$approver" --argjson names "$deny_names" \
       "$reacted_by_approver" >/dev/null 2>&1; then
    printf 'deny' > "$lock/decision" 2>/dev/null
    printf 'DENIED via Slack by %s [%s]: %s' "$approver" "$src" "$reason" | \
      "$dir/audit-log.sh" "slack-approval" "deny"
    post ":x: Denied by <@$approver> — action blocked." "$ts" >/dev/null
    exit 2
  fi

  if printf '%s' "$r" | jq -e --arg u "$approver" --argjson names "$approve_names" \
       "$reacted_by_approver" >/dev/null 2>&1; then
    printf 'allow' > "$lock/decision" 2>/dev/null
    printf 'APPROVED via Slack by %s [%s]: %s' "$approver" "$src" "$reason" | \
      "$dir/audit-log.sh" "slack-approval" "allow"
    post ":white_check_mark: Approved by <@$approver> — proceeding." "$ts" >/dev/null
    exit 0
  fi
done

# Timeout: release the lock so a future identical request can ask again.
rm -rf "$lock" 2>/dev/null
printf 'NO DECISION via Slack (%ss timeout) [%s]: %s' "$window" "$src" "$reason" | \
  "$dir/audit-log.sh" "slack-approval" "timeout"
post ":hourglass: No decision in ${window}s — falling back to the Cursor approval card." "$ts" >/dev/null
exit 3
