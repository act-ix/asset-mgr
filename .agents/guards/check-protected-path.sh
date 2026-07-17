#!/bin/bash
# Universal self-protection guard: agent edits/deletes of the guardrail
# configuration itself require explicit human approval.
#
# Protected: .agents/ (shared guards), .cursor/ (Cursor hooks),
# .claude/ (Claude Code settings/hooks).
#
# Contract:
#   $1:     the file path being written/edited/deleted
#   stdout: one-line reason (only when not allowed)
#   exit 0: allow
#   exit 3: ASK (requires explicit human approval)

set -u
guard_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
path="${1:-}"
[[ -z "$path" ]] && exit 0

case "$path" in
  .agents/*|*/.agents/*|.cursor/*|*/.cursor/*|.claude/*|*/.claude/*)
    "$guard_dir/notify-ask.sh" "protected-path" "Edit of guardrail file: $path." || true
    printf '%s\n' "Protected guardrail file: $path. Explain why this change is needed and wait for human approval."
    exit 3
    ;;
esac

exit 0
