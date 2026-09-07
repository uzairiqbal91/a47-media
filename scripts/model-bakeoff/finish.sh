#!/usr/bin/env bash
# ENG-571 — everything after the writer run, in order.
#
# 1. Restore the two jobs an earlier harness bug overwrote, and re-attempt the records the
#    OpenRouter account's exhaustion turned into `HTTP 402`.
# 2. Put every writer draft through the platform's own publish gate, so "did it invent a figure" is
#    answered by the gate that already decides that rather than by a judge that never sees the
#    sources.
# 3. Judge prose quality pairwise, both orderings, two judges — on the three jobs whose output IS
#    prose. The background jobs emit tags and verdicts and need no prose judging.
#
#   bash scripts/model-bakeoff/finish.sh
set -uo pipefail

RUN="npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/run.ts"
JUDGE="npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/judge.ts"
GROUND="npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/writer-groundedness.ts"
LOG=scripts/test-output/bakeoff/finish.log

# The writer's token budget (`getFreeformTextMaxTokens`: words x 3.16 x 1.5, floor 2,048) was
# derived from a NON-reasoning writer — Sonnet 4.5 emits zero reasoning tokens. A reasoning model
# spends that budget thinking before it writes, and the first records of the base run show exactly
# that: `gemini-3.8-flash` truncated at 34 words against a 500-700 band, `gpt-5.6-sol` at 13.
# Judging those as prose would be scoring a sentence fragment. The reasoning-off arm is the fair
# comparison, so it runs BEFORE any judging.
# Only the four candidates that could actually win the writer. The rest are already out on evidence
# from other jobs — Grok 4.6 on speed everywhere, Qwen on availability (a shared pool that refused
# 36-73% of requests), Kimi on latency, and Sonnet 5 needs no such arm because it completed.
# Running the reasoning-off arm for models that will not be recommended buys nothing.
echo "=== $(date -u +%H:%M:%S) writer, reasoning off — the fair arm for thinking models" | tee -a "$LOG"
$RUN --job=writer-article --limit=20 --ceiling=10 --reasoning=none --resume \
  --models=google/gemini-3.8-flash,openai/gpt-5.6-terra,openai/gpt-5.6-sol,deepseek/deepseek-v4-pro \
  2>&1 | tee -a "$LOG" | tail -2

echo "=== $(date -u +%H:%M:%S) restore caption-fit" | tee -a "$LOG"
$RUN --job=caption-fit --limit=20 --ceiling=4 --resume --retry-errors 2>&1 | tee -a "$LOG" | tail -2

echo "=== $(date -u +%H:%M:%S) restore enhance-video-prompt" | tee -a "$LOG"
$RUN --job=enhance-video-prompt --limit=20 --ceiling=5 --resume --retry-errors 2>&1 | tee -a "$LOG" | tail -2

echo "=== $(date -u +%H:%M:%S) writer groundedness (publish gate over every draft)" | tee -a "$LOG"
$GROUND --ceiling=14 2>&1 | tee -a "$LOG" | tail -12

# The writer's judging is NOT here on purpose. With both arms there are 13 candidates, and judging
# all of them is 13 x 20 x 2 judges x 2 orderings = 1,040 calls — more than the rest of the test put
# together. The shortlist has to be chosen from the deterministic results first: a model whose
# drafts arrive truncated has no prose to judge. Run it by hand once those are in:
#
#   npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/judge.ts \
#     --job=writer-article --candidates=<the two or three that finish their drafts> --ceiling=12

echo "=== $(date -u +%H:%M:%S) judge the chat step" | tee -a "$LOG"
$JUDGE --job=chat-step --candidates=openai/gpt-5.6-terra,google/gemini-3.8-flash --ceiling=6 --retry 2>&1 | tee -a "$LOG" | tail -2

echo "=== $(date -u +%H:%M:%S) judge the caption shortener" | tee -a "$LOG"
$JUDGE --job=caption-fit --candidates=google/gemini-3.8-flash,anthropic/claude-haiku-4.5 --ceiling=5 2>&1 | tee -a "$LOG" | tail -2

echo "=== $(date -u +%H:%M:%S) judge the video prompt polish" | tee -a "$LOG"
$JUDGE --job=enhance-video-prompt --candidates=google/gemini-3.5-flash-lite --ceiling=4 2>&1 | tee -a "$LOG" | tail -2

echo "=== $(date -u +%H:%M:%S) finish pass complete" | tee -a "$LOG"
