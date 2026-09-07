#!/usr/bin/env bash
# ENG-571 — everything the writer decision still needs, in sequence.
#
# SEQUENTIAL ON PURPOSE. `run.ts` now takes a per-job lock, because two runs on one results file
# overwrite each other's rows with no error — which cost 20 finished records earlier today.
#
#   bash scripts/model-bakeoff/finish-writer.sh
set -uo pipefail

RUN="npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/run.ts"
JUDGE="npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/judge.ts"
GROUND="npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/writer-groundedness.ts"
LOG=scripts/test-output/bakeoff/finish-writer.log

# The two candidates that could take the writer, with thinking off. Their token budget is sized for
# a writer that does none, so with it on their drafts arrive cut short — 70% and 89% complete.
echo "=== $(date -u +%H:%M:%S) writer, reasoning off, the two candidates" | tee -a "$LOG"
$RUN --job=writer-article --limit=20 --ceiling=8 --reasoning=none --resume \
  --models=google/gemini-3.8-flash,openai/gpt-5.6-terra 2>&1 | tee -a "$LOG" | tail -2

# Does the draft invent facts? Asked of the platform's own publish gate, against that run's real
# sources — the question a prose judge cannot answer because it never sees them all.
echo "=== $(date -u +%H:%M:%S) groundedness: every draft through the publish gate" | tee -a "$LOG"
$GROUND --ceiling=12 2>&1 | tee -a "$LOG" | tail -14

# Prose quality, both orderings, two judges. Only the arms that finish their drafts: a truncated
# article has no prose to judge.
echo "=== $(date -u +%H:%M:%S) judge the writer" | tee -a "$LOG"
$JUDGE --job=writer-article --ceiling=12 --retry \
  --candidates=openai/gpt-5.6-terra,openai/gpt-5.6-terra@reasoning=none,google/gemini-3.8-flash@reasoning=none \
  2>&1 | tee -a "$LOG" | tail -2

echo "=== $(date -u +%H:%M:%S) writer pass complete" | tee -a "$LOG"
