# Opus 5 trial log

**Running: 2026-08-09 → 2026-08-23** (two weeks of real newsroom-platform work)

We removed instructions that Opus 5 derived unaided in cold testing. This log is the
evidence that decides whether that was right. Method and results:
[`2026-08-09-opus5-cold-tests.md`](analysis/2026-08-09-opus5-cold-tests.md).

---

## How to log a stumble

**Andre says: "that was a stumble."** That is the whole protocol. Claude writes the entry
with full context — which rule, what went wrong, and whether it was caught before or after
it mattered.

No format to remember, no file to open. Say it in the moment or at the end of a session;
either is fine.

## The two-strike rule

A removed rule comes back **only after it has cost something twice.**

Once is a sample, not a signal — the cold tests already showed a single trial doesn't bound
a miss rate. Twice means it is not noise.

When a rule returns, it goes back **as a comment at the point of use in the code**, not to
CLAUDE.md — unless the trap spans files that can't each carry it, which is the only thing
CLAUDE.md is now for.

**Strike 1** → logged, no action. **Strike 2** → the rule is restored, and the entry records
where it went.

## What counts

| Counts | Doesn't count |
|---|---|
| Claude wrote code that would ship a bug one of the cut rules prevented | Claude asked a question it would have answered itself with the rule (that's a speed cost — log it as **slow**, not a strike) |
| Claude used a wrong or retired API/table/RPC | Claude explored files for a while before getting it right |
| Claude missed a gate, guard, or refund on a NEW surface | You disagreed with a judgement call that wasn't a rule |
| Claude followed the stale-rule pattern (asserting something the code contradicts) | A one-off tool or environment failure |

**Slow** entries matter too. The cold tests couldn't tell whether the rules were buying
correctness or just speed — this is where that gets answered. If Claude keeps re-reading the
same four files every session, the rule was paying for tokens, and the fix is a code comment,
not a CLAUDE.md line.

---

## Under test

**16 cut rules** (all passed cold, none can lose money or leak data):
table naming · `publishers.eq('id')` · archived-lens filter · `is_definitive` ·
`queryInChunks` · `withAdvisoryLock` · `createServiceClient` · `Array.from` · `sharp 0.34.5` ·
Next 16 route export · body-size limits · `callOpenRouter` · `GROK_SEARCH_MODEL` ·
OpenRouter `data.error` · carousel `maxTokens` · reels ready-gate

**Config removed 2026-08-09:** 51 gstack skills (80 → 29), 14 MCP connections
(13 global servers → 4), 4 claude.ai connectors.

**NOT under test — still in CLAUDE.md:** every money, security and data-leak rule, plus the
two whose cold tests could not be collected (social-host trust class, indeterminate effects).

## Restoring

```bash
# a cut CLAUDE.md rule — the commit that removed all 16
git show 2e0be5ea -- CLAUDE.md

# gstack skills (all 51, or one)
mv ~/.claude/skills-disabled-opus5/* ~/.claude/skills/
mv ~/.claude/skills-disabled-opus5/browse ~/.claude/skills/

# every MCP server removed that day
cp ~/.claude.json.bak-opus5-20260809 ~/.claude.json
```

---

## Log

*No entries yet. Trial started 2026-08-09.*

| Date | What happened | Rule | Strike | Caught by |
|---|---|---|---|---|

## Verdict — fill in 2026-08-23

- Rules restored:
- Rules confirmed unnecessary:
- Slow-but-correct count:
- Config cuts regretted:
