#!/bin/bash
# Cursor afterShellExecution adapter. Appends to the shared audit log via
# .agents/guards/audit-log.sh. Observational only; never blocks.

set -u
input=$(cat)

cmd=$(printf '%s' "$input" | jq -r '.command // "?"')
code=$(printf '%s' "$input" | jq -r '.exit_code // .exitCode // "?"')

printf '%s' "$cmd" | .agents/guards/audit-log.sh "cursor" "$code"
exit 0
