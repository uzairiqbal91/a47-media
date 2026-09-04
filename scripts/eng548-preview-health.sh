#!/usr/bin/env bash
# ENG-548 — runbook step 2: prove the preview is talking to STAGING, not production.
# "never skip this, it is the whole safety property" — docs/runbooks/preview-smoke-test.md
set -euo pipefail
ALIAS="https://a47-newsroom-platform-andre-git-andreteow01-en-a97961-a47-media.vercel.app"
SECRET="$(grep -E '^CRON_SECRET=' .env.local | head -1 | cut -d= -f2- | tr -d '"'"'"'')"
curl -s -H "Authorization: Bearer ${SECRET}" "${ALIAS}/api/internal/env-health"
echo
