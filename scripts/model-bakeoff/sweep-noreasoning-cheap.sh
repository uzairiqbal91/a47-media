#!/usr/bin/env bash
# ENG-571 — the reasoning-off arm for the four small jobs, which finished first.
# Runs alongside the main sweep; these are the cheapest jobs in the set.
set -uo pipefail
RUN="npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/run.ts"
LOG=scripts/test-output/bakeoff/sweep-noreasoning.log

echo "=== $(date -u +%H:%M:%S) needs-search reasoning=none" | tee -a "$LOG"
$RUN --job=needs-search --limit=25 --ceiling=2 --reasoning=none --resume 2>&1 | tee -a "$LOG" | tail -2

echo "=== $(date -u +%H:%M:%S) classify-topics reasoning=none" | tee -a "$LOG"
$RUN --job=classify-topics --limit=25 --ceiling=3 --reasoning=none --resume 2>&1 | tee -a "$LOG" | tail -2

echo "=== $(date -u +%H:%M:%S) judge-source-verify reasoning=none" | tee -a "$LOG"
$RUN --job=judge-source-verify --limit=25 --ceiling=3 --reasoning=none --resume 2>&1 | tee -a "$LOG" | tail -2

echo "=== $(date -u +%H:%M:%S) judge-relevance reasoning=none" | tee -a "$LOG"
$RUN --job=judge-relevance --limit=25 --ceiling=3 --reasoning=none --resume 2>&1 | tee -a "$LOG" | tail -2

echo "=== $(date -u +%H:%M:%S) cheap no-reasoning pass complete" | tee -a "$LOG"
