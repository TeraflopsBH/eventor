#!/usr/bin/env bash
# Complete isolated onboarding acceptance. Never migrates the selected donor.
set -Eeuo pipefail
[[ "${1:-}" == --synthetic-only ]] || { printf 'Usage: bash scripts/dev/check-email-enrollment.sh --synthetic-only [--browser]\n' >&2; exit 2; }
[[ $# -le 2 && ( $# -eq 1 || "$2" == --browser ) ]] || { printf 'Unsupported email enrollment acceptance arguments.\n' >&2; exit 2; }
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
mkdir -p .eventor-dev
exec node apps/api/scripts/email-proven-enrollment-isolated.mjs "$@"
