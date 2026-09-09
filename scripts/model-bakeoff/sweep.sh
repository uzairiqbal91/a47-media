#!/usr/bin/env bash
# ENG-571 — the deterministic sweep: every job, every candidate, no quality judging yet.
#
# Order is cheapest-first so a mistake is caught before the expensive jobs spend anything.
# Each job has its own ceiling; `--resume` means a re-run continues rather than repeats.
#
#   bash scripts/model-bakeoff/sweep.sh
set -uo pipefail

RUN="npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/run.ts"
LOG=scripts/test-output/bakeoff/sweep.log
mkdir -p scripts/test-output/bakeoff

job () {
  local name=$1 limit=$2 ceiling=$3
  echo "=== $(date -u +%H:%M:%S) $name (limit=$limit ceiling=\$$ceiling)" | tee -a "$LOG"
  $RUN --job="$name" --limit="$limit" --ceiling="$ceiling" --resume 2>&1 | tee -a "$LOG" | tail -3
}

job needs-search          25 2
job classify-topics       25 3
job judge-source-verify   25 3
job judge-relevance       25 3
job caption-fit           20 3
job enhance-video-prompt  20 4
job judge-red-line        20 4
job judge-claim-check     12 9
job chat-step             15 9
job writer-article        12 12

echo "=== $(date -u +%H:%M:%S) sweep complete" | tee -a "$LOG"
