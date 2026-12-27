#!/usr/bin/env bash
set -euo pipefail

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"

echo "==> Running CI verification (zenith-providers)..."
npm run typecheck
npm test
npm run package
npm run verify
