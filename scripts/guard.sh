#!/usr/bin/env bash
# Scan the staged index or the history being shared, never just the working copy.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
scanner=$(git rev-parse --git-path tools/gitleaks)
if [[ ! -x "$scanner" ]]; then scanner=$(command -v gitleaks || true); fi
if [[ -z "$scanner" ]]; then echo 'Install Gitleaks v8.30.1 or later before sharing files.' >&2; exit 1; fi
check_paths() {
  local bad=0 path
  while IFS= read -r -d '' path; do
    case "/${path,,}" in
      */.env.example) ;;
      */.env|*/.env.*|*/.envrc|*/.npmrc|*/.netrc|*/.pi/*|*/.pi-roam/*|*/node_modules/*|*/id_rsa*|*/id_ed25519*|*/credentials*.json|*/secrets.*|*/pi.json|*/mcp.json|*.pem|*.key|*.p12|*.pfx|*.jks|*.keystore|*.kdbx|*.token|*.secret|*.log|*.har|*.db|*.sqlite*)
        echo 'Blocked a local configuration, credential or data file. Check git status.' >&2; bad=1 ;;
    esac
  done
  return "$bad"
}
case "${1:-}" in
  staged)
    git diff --cached --name-only --diff-filter=ACMRT -z | check_paths
    "$scanner" git --pre-commit --staged --redact --no-banner .
    node scripts/check-catalog.mjs ;;
  history)
    refs=(--all)
    if [[ ${2:-} == push ]]; then
      while read -r local_ref oid remote_ref old_oid; do
        if [[ ! $oid =~ ^0+$ ]]; then refs+=("$oid"); fi
      done
    fi
    git log "${refs[@]}" --full-history -m --name-only --format= --diff-filter=ACMRT -z | check_paths
    "$scanner" git --log-opts="${refs[*]} --full-history -m" --redact --no-banner . ;;
  archive)
    "$scanner" dir --redact --no-banner "$2" ;;
  *) echo 'Usage: scripts/guard.sh staged|history|archive DIR' >&2; exit 2 ;;
esac
