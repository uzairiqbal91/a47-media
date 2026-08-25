---
module: process
tags: [measurement, evaluation, human-labels, eng-126, appendix]
problem_type: reference
date: 2026-08-03
---

# ENG-126 measurement appendix — mappings and marks

Companion to [`measuring-a-subjective-quality-claim.md`](measuring-a-subjective-quality-claim.md)
and the closed plan `docs/plans/2026-07-26-003-feat-eng126-no-ai-slop-epic-plan.md`.

**No prose is stored here, by design.** The reading sheets held ~21,600 words of verbatim client
newsletters from live client workspaces; they were deliberately not committed, matching the choice
already made in `docs/solutions/code-quality/slop-pilot-2026-08.md` (914 UUIDs, zero content).
Regenerate the sheets with `scripts/slop-*.ts` — every script re-derives its sample from live data
and `slop-upstream-probe.ts` refuses to run if the run set has drifted.

**The convention is real and it was breached anyway, which is worth knowing before you rebuild
anything.** A later run of this epic committed `scripts/corpus/human-reference.json` carrying 24
verbatim client-published article bodies from a live workspace. It was removed — but for *corpus
contamination*, not for this rule; nobody invoked the rule, and no writeup of the removal mentions
prose-in-repo at all. The convention held for the artifacts it names and did not generalise on its
own. This matters operationally rather than historically: the documented unblock for the corpus is to
re-run `scripts/corpus/build-human-reference.ts`, and that script writes client prose to a tracked
path **by construction**. Store per-piece counts keyed by id, or accept prose deliberately and say so
here — but do not let the next rebuild reach the repo unexamined.

## Experiment 2 — paired prompt A/B (`slop-prompt-ab.ts`)

Ten real Newsletter runs, each generated twice. Only variable: whether the system prompt carries
the `WRITING_QUALITY_RULES` block. Arm order set by a per-pair coin flip (landed 6/4).

**Note the sampling defect, found afterwards:** these ten pairs are only **six distinct stories**.
"Malaysia Orders RM10B Budget Cuts" occupies pairs 6-10. Dedupe on story, not on run.

| pair | arm A | arm B | A mark | B mark | preferred |
|---|---|---|---|---|---|
| 1 | RULED | PLAIN | F | S | A (RULED) |
| 2 | RULED | PLAIN | S | F | B (PLAIN) |
| 3 | PLAIN | RULED | F | F | B (RULED) |
| 4 | RULED | PLAIN | F | F | B (PLAIN) |
| 5 | PLAIN | RULED | S | S | A (PLAIN) |
| 6 | PLAIN | RULED | S | S | A (PLAIN) |
| 7 | RULED | PLAIN | M | S | B (PLAIN) |
| 8 | RULED | PLAIN | M | M | A (RULED) |
| 9 | RULED | PLAIN | S | V | A (RULED) |
| 10 | PLAIN | RULED | S | S | A (PLAIN) |

Preference **ruled 4, unruled 6** — a coin flip. Marks: ruled F3/M2/S5/V0, unruled F3/M1/S5/V1.

## Experiment 4 — published editing skills applied (`slop-humanize-test.ts`)

Eight drafts: five previously rejected, three previously approved as hidden controls. Each shown
before and after blader/humanizer + petergyang/no-ai-slop, passed verbatim. Coin flip 4/4.

| item | story | prior mark | arm A | arm B | reader verdict |
|---|---|---|---|---|---|
| 1 | Jordan base attack | S | EDITED | ORIGINAL | same, F/F |
| 2 | Kerajaan Perpaduan | S | EDITED | ORIGINAL | same, F/F |
| 3 | RM10B cuts (scanner scored 0) | S | EDITED | ORIGINAL | same, F/F |
| 4 | RM10B cuts | M | ORIGINAL | EDITED | same, F/F |
| 5 | RM10B cuts | M | ORIGINAL | EDITED | same, F/F |
| 6 | Takaful UAE (CONTROL) | F | ORIGINAL | EDITED | same, F/F |
| 7 | Dubai pets (CONTROL) | F | EDITED | ORIGINAL | same, F/F |
| 8 | BN-PN coalition (CONTROL) | F | ORIGINAL | EDITED | same, F/F |

Fidelity: **0 numbers dropped, 0 invented, 0 entities introduced** across all eight.
Length: approved drafts cut **20.7%**, rejected drafts **6.4%**; 4 of 8 under the 300-word floor.

**This reading came from the session the retest later showed was unreliable** (16/16 marked F).
Treat the "same, F/F" column as weak evidence. The mechanical fidelity and length numbers do not
depend on a reader and stand.

## Experiment 5 — test-retest with a planted anchor (`slop-retest.ts`)

Ten arms from experiment 2, verified byte-identical, reshuffled, no framing. Plus one anchor: a real
draft rewritten in maximum-slop style, verified at 60.5 flags/1k against its source's 21.7, all 8
numbers preserved, 314 words inside the 282-401 field.

| draft | source | story | round 1 | round 2 | round 3 |
|---|---|---|---|---|---|
| 1 | pair 4A | Dubai pets | F | F | M |
| 2 | pair 5A | Kerajaan Perpaduan | S | F | S |
| 3 | pair 8A | RM10B cuts | M | F | M |
| 4 | ANCHOR (sloppified from pair 10B) | RM10B cuts | — | — | M |
| 5 | pair 3B | Takaful UAE | F | — | M |
| 6 | pair 5B | Kerajaan Perpaduan | S | — | F |
| 7 | pair 9A | RM10B cuts | S | F | S |
| 8 | pair 1A | Jordan attack | F | — | F |
| 9 | pair 3A | Takaful UAE | F | F | F |
| 10 | pair 1B | Jordan attack | S | F | F |
| 11 | pair 2B | BN-PN coalition | F | F | F |

**The anchor was caught** (draft 4, marked M), so round 3 was a genuine discriminating read.

- Round 1 vs round 3: **6/10 agreement, kappa 0.20**
- **All four disagreements follow reading position.** Drafts 1-5: 0/4 publishable. Drafts 6-11: 5/6.
  Every early flip harsher, every late flip softer.
- Three drafts went S→F→S, M→F→M, S→F→S — returning to their exact round-1 mark, which is what
  identifies round 2 as the outlier rather than round 1.

## Production score distribution (`slop-pilot.ts` rules, 832 pieces of 80+ words)

```
p50   0.0     <- half of production output triggers zero rules
p90  19.1
p95  23.1
p99  34.5
max  58.8
planted maximum-slop anchor   60.5
```

No threshold separates the worst real piece from writing designed to be terrible. This is what
closed ENG-127 (detector) and ENG-132 (publish backstop).

