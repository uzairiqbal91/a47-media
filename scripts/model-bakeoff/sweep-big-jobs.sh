#!/usr/bin/env bash
# ENG-571 — the reasoning-off arm for the two jobs an operator sits through.
#
# The sweep already measured chat-step and writer-article with each candidate's default settings.
# This adds the arm that mattered most on the small jobs: turning reasoning off took
# `x-ai/grok-4.3` from 3336ms to 752ms, and these are the two places Andre says the platform feels
# slow. `--resume` keeps the sweep's records and adds `<model>@reasoning=none` beside them, so the
# report puts both arms in one table.
#
# Note `anthropic/claude-sonnet-4.5` emits zero reasoning tokens by default, so its own two arms
# should land on top of each other — which is the control that says the flag did nothing unexpected.
#
#   bash scripts/model-bakeoff/sweep-big-jobs.sh
set -uo pipefail

RUN="npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/run.ts"
LOG=scripts/test-output/bakeoff/sweep-big-jobs.log
mkdir -p scripts/test-output/bakeoff

echo "=== $(date -u +%H:%M:%S) chat-step reasoning=none" | tee -a "$LOG"
$RUN --job=chat-step --limit=15 --ceiling=10 --reasoning=none --resume 2>&1 | tee -a "$LOG" | tail -3

echo "=== $(date -u +%H:%M:%S) writer-article reasoning=none" | tee -a "$LOG"
$RUN --job=writer-article --limit=12 --ceiling=12 --reasoning=none --resume 2>&1 | tee -a "$LOG" | tail -3

echo "=== $(date -u +%H:%M:%S) big-job reasoning-off pass complete" | tee -a "$LOG"
