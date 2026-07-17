#!/bin/bash
# One-time per-clone setup for the .agents/ guardrail system:
#   1. Makes all guard/adapter scripts executable.
#   2. Points git at the shared hooks directory (pre-commit secret scan).
#   3. Runs the validation suite.
#
# Usage: .agents/install.sh

set -eu
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$dir/.."

chmod +x "$dir/guards/"*.sh "$dir/adapters/claude/"*.sh "$dir/git-hooks/"* "$dir/validate.sh"
[[ -d "$root/.cursor/hooks" ]] && chmod +x "$root/.cursor/hooks/"*.sh

git -C "$root" config core.hooksPath .agents/git-hooks
echo "git core.hooksPath -> .agents/git-hooks"

"$dir/validate.sh"
