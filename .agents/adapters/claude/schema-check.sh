#!/bin/bash
# Validates that Claude Code hook input still matches the schema these
# adapters were written against (tool_name + the tool_input field each
# adapter depends on). If Anthropic changes the hook payload format, the
# adapters detect it here instead of silently allowing actions through.
#
# Contract:
#   $1:     regex the tool_name must match (e.g., '^Bash$')
#   $2:     jq expression for the required field (e.g., '.tool_input.command')
#   stdin:  the raw hook input JSON
#   stdout: one-line mismatch reason (only on failure)
#   exit 0: schema matches
#   exit 1: schema mismatch

set -u
expected_tool="$1"
required_expr="$2"
input=$(cat)

if ! printf '%s' "$input" | jq -e . >/dev/null 2>&1; then
  echo "hook input is not valid JSON"
  exit 1
fi

tool=$(printf '%s' "$input" | jq -r '.tool_name // empty')
if [[ -z "$tool" ]]; then
  echo "missing field: tool_name"
  exit 1
fi
if ! printf '%s' "$tool" | grep -Eq -- "$expected_tool"; then
  echo "unexpected tool_name '$tool' (adapter expects $expected_tool)"
  exit 1
fi

val=$(printf '%s' "$input" | jq -r "$required_expr // empty" 2>/dev/null)
if [[ -z "$val" ]]; then
  echo "missing required field: $required_expr"
  exit 1
fi

exit 0
