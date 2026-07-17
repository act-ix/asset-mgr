#!/bin/bash
# Universal content guard: scans text about to be written (or committed) for
# secret values. Pre-commit gitleaks in CI is the backstop; this catches
# leaks earlier, at write time.
#
# Contract:
#   stdin:  the content to scan (raw text or serialized tool input)
#   stdout: one-line reason (only when not allowed)
#   exit 0: allow
#   exit 2: DENY

set -u
content=$(cat)
[[ -z "$content" ]] && exit 0

deny() { printf '%s\n' "$1"; exit 2; }
hit() { printf '%s' "$content" | grep -Eq -- "$1"; }

hit 'AKIA[0-9A-Z]{16}' && \
  deny "Content contains an AWS access key ID."
hit '\-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----' && \
  deny "Content contains a private key block."
hit '\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}' && \
  deny "Content contains a GitHub token."
hit 'github_pat_[A-Za-z0-9_]{22,}' && \
  deny "Content contains a GitHub fine-grained PAT."
hit 'xox[baprs]-[A-Za-z0-9-]{10,}' && \
  deny "Content contains a Slack token."
hit 'sk-(proj-|live-|ant-)?[A-Za-z0-9_-]{24,}' && \
  deny "Content contains what looks like a live API key."
hit 'eyJhbGciOi[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.' && \
  deny "Content contains a signed JWT."
hit 'aws_secret_access_key\s*[:=]\s*["'"'"']?[A-Za-z0-9/+=]{40}' && \
  deny "Content contains an AWS secret access key."

exit 0
