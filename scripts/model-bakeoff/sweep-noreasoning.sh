#!/usr/bin/env bash
# ENG-571 — second pass: the same jobs with reasoning turned OFF.
#
# WHY. The first pass showed the newer candidates are reasoning-by-default, and that this is the
# main thing making them slow and expensive on small work: `x-ai/grok-4.3` spent 348 reasoning
# tokens on a YES/NO question (5.3x Haiku's cost, 0.29x its speed), and on a job whose production
# budget is `max_tokens: 5` the reasoning consumed the whole budget before the answer — DeepSeek
# emitted a well-formed YES/NO 21% of the time, Qwen 6%. That is the ENG-171 trap: a cap that turns
# "we did not let it finish" into "it failed".
#
# So the fair question is not "is this model bad at the job" but "is it bad with reasoning off".
# These runs answer that. Variants are recorded as `<model>@reasoning=none`, so both passes sit in
# one results file and the report compares them side by side.
#
#   bash scripts/model-bakeoff/sweep-noreasoning.sh
set -uo pipefail

RUN="npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/run.ts"
LOG=scripts/test-output/bakeoff/sweep-noreasoning.log
mkdir -p scripts/test-output/bakeoff

job () {
  local name=$1 limit=$2 ceiling=$3
  echo "=== $(date -u +%H:%M:%S) $name reasoning=none (limit=$limit ceiling=\$$ceiling)" | tee -a "$LOG"
  $RUN --job="$name" --limit="$limit" --ceiling="$ceiling" --reasoning=none --resume 2>&1 | tee -a "$LOG" | tail -3
}

job needs-search          25 2
job classify-topics       25 3
job judge-source-verify   25 3
job judge-relevance       25 3
job caption-fit           20 3
job chat-step             15 9

echo "=== $(date -u +%H:%M:%S) no-reasoning pass complete" | tee -a "$LOG"
