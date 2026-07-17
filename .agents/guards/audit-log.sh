#!/bin/bash
# Universal audit logger: appends one line per agent-run shell command to a
# local, git-ignored audit log. Observational only; never blocks.
#
# Self-rotating: when the log exceeds AGENTS_AUDIT_MAX_LINES (default 10000),
# it is trimmed to the most recent AGENTS_AUDIT_KEEP_LINES (default 5000),
# so the file stays bounded and always holds the latest activity.
#
# Contract:
#   $1:     source tag (e.g., "cursor", "claude", "ci")
#   $2:     exit code of the command (or "?")
#   stdin:  the command string
#   exit 0: always

set -u
source_tag="${1:-unknown}"
exit_code="${2:-?}"
cmd=$(cat | tr '\n' ' ')

log_dir="${AGENTS_AUDIT_DIR:-$(dirname "${BASH_SOURCE[0]}")/../audit}"
log_file="$log_dir/shell-audit.log"
max_lines="${AGENTS_AUDIT_MAX_LINES:-10000}"
keep_lines="${AGENTS_AUDIT_KEEP_LINES:-5000}"

mkdir -p "$log_dir" 2>/dev/null || exit 0

printf '%s | %s | %s | %s\n' \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$source_tag" "$exit_code" "$cmd" \
  >> "$log_file" 2>/dev/null

lines=$(wc -l < "$log_file" 2>/dev/null || echo 0)
if [[ "$lines" -gt "$max_lines" ]]; then
  tail -n "$keep_lines" "$log_file" > "$log_file.tmp" 2>/dev/null && \
    mv "$log_file.tmp" "$log_file" 2>/dev/null
fi

exit 0
