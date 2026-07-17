#!/bin/bash
# Universal file-read guard: blocks reads of files that hold secret material
# so secret values never enter an agent's context.
#
# Contract:
#   $1:     the file path being read
#   stdout: one-line reason (only when not allowed)
#   exit 0: allow
#   exit 2: DENY

set -u
path="${1:-}"
[[ -z "$path" ]] && exit 0

base=$(basename "$path")

is_secret=false
case "$base" in
  .env|.env.*|*.pem|*.key|*.p12|*.pfx|*.jks|id_rsa|id_dsa|id_ecdsa|id_ed25519|credentials|.netrc|.npmrc|.pypirc|*.tfstate|*.tfstate.backup|*.tfvars|*.tfvars.json)
    is_secret=true ;;
esac
case "$path" in
  */.aws/*|*/.ssh/*|*/secrets/*) is_secret=true ;;
esac

# Documented example/template files are safe
case "$base" in
  .env.example|.env.template|.env.sample|*.example|*.sample|*.template)
    is_secret=false ;;
esac

if $is_secret; then
  printf '%s\n' "May contain secret values: $path. Never read or echo secret material; reference secrets by name/ARN only."
  exit 2
fi

exit 0
