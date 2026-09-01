# Pre-registration — the absolute voice-fidelity level, three arms (ENG-394)

**Fixed 2026-08-29, before any generation or judge call. BINDING.**

Parent instrument: `docs/analysis/2026-08-07-voice-fidelity-baseline-prereg.md` (ENG-255) and its
three amendments. Everything not restated here is inherited from it unchanged.
Sibling: `docs/analysis/2026-08-29-voice-fidelity-postenforcement-result.md` (ENG-272, the
direction answer on live pairs).

## The question, and why the ticketed design could not answer it

ENG-394 asks for a number placeable next to the 2026-08-07 baseline of **p₁ = 75% / p₂ = 70%**.
Its design isolates one variable — the constraint loop. **Two things changed after that baseline:**

| date | change |
|---|---|
| 2026-08-07 | the 75%/70% baseline measured |
| 2026-08-08 | constraint enforcement live fleet-wide — ENG-394's stated variable |
| 2026-08-09 | `7adf9f00` (#557, ENG-275) put the verified source excerpts into the **writer's own prompt** |

Verified: `buildVerifiedSet` / `verifiedEvidence` appear in `scripts/voice-fidelity-baseline.ts`
exactly once, in the ⚠️ warning comment at line 59 — not in code. The baseline writer never saw
the evidence block.

A two-arm run would therefore attribute to enforcement a difference that may belong to the
evidence block, or the reverse. Three arms separate them.

## Arms

| arm | evidence block | constraint loop | what it is |
|---|---|---|---|
| **A** | ✗ | ✗ | today's writer with both later changes removed — the nearest thing to 2026-08-07 |
| **B** | ✓ | ✗ | isolates the ENG-275 evidence change |
| **C** | ✓ | ✓ | the system running in production today |

`A→B` is the evidence block's effect on voice. `B→C` is enforcement's effect, and is expected to
agree in direction with ENG-272's independent observational answer (IMPROVING, q = 0.118, n = 20).
**A disagreement between B→C here and ENG-272 is itself a finding** and must be reported, not
reconciled away.

## Measure

Per arm, the ENG-255 forced choice, unchanged: the judge sees one client-written sample and one
generated piece for the same client, shuffled, and says which the publication wrote. `p` is the
judge's accuracy. Chance = 50%.

- **p ≤ 60%** → indistinguishable at this power.
- **60% < p < 80%** → partially distinguishable.
- **p ≥ 80%** → reliably identifiable as not-the-client.

Where the two rounds select different branches, **the HIGHER p binds** (baseline Amendment 3 —
failing toward more protection).

**Void conditions, either of which discards the run:** the anchor is not caught in any read; or
round-2 agreement with round 1 falls below kappa 0.20. Both armed in both rounds, per arm.

## Amendment 1 — fixed 2026-08-29 before any generation: arm A is NOT a baseline replica

Discovered while checking data feasibility, and it weakens this ticket's stated goal further.

The 2026-08-07 baseline generated each piece from **a different client SAMPLE** of the same client
(its implementation decision 2). The evidence block cannot exist on that footing: it is built by
`buildVerifiedSet(provenanceSources, …)` from a NEWS row's sources, and a client sample has none.
So arms B and C must generate from pinned news, and if arm A generated from a client sample it
would differ from B in **two** ways at once — source material AND evidence block — destroying the
isolation this three-arm design exists to provide.

**Fixed:** all three arms generate from the same pinned NEWS, and differ ONLY in the two flags.

**Consequence, stated plainly:** arm A is therefore *not* a replica of the 2026-08-07 run. It
differs from that baseline in source material as well as in the two changes under test. There are
now **three** known differences between this run's arm A and the 75%/70% number:

1. source material (client sample → pinned news),
2. the evidence block (absent in both — the one thing arm A does hold constant),
3. three weeks of unrelated change to the lens, prompts and gates.

**Therefore the comparison to 75%/70% is not a finding this run can make.** It may be reported as
context with all three differences named, and it must not be stated as "better" or "worse".

What this run CAN answer, cleanly, because the arms are identical but for one flag each:

- **A→B** — what the evidence block did to voice.
- **B→C** — what enforcement did to voice, cross-checkable against ENG-272's independent
  observational answer on live pairs.
- **The absolute p of arm C** — how distinguishable today's production output is from the client's
  own writing, on the ENG-255 decision rule. This is a real absolute number about the current
  system; it simply cannot be differenced against the old one.

If the ticket's owner wants a genuinely comparable 75%/70% successor, the only route is re-running
the 2026-08-07 protocol unchanged — client-sample source, no evidence block, no loop — which
measures a writer we no longer run. That is a separate decision, not this run.

## Corpus and generation

- **Clients:** those with ≥5 eligible samples after screening. Sample eligibility inherits ENG-272's
  Amendment 1: a sample contributes only its leading Latin-script portion, split at the first
  Arabic-dominant line; a Latin lead under 150 words is ineligible and the drop is recorded.
- **News is PINNED** (`--news-file`). Unpinned bodies differ per run and nothing pairs.
- **Same news + same lens across all three arms.** The arms differ ONLY in the two flags.
- **Length targeting:** each generated piece targets the word count of the sample it will be paired
  with, ±15%. A finished pair outside the ratio band **0.85–1.18 is thrown away** (baseline
  Amendment 2 — "a pair decidable by size measures nothing"). Throws are recorded, never silent.
- **Grounding sample rotation** (baseline implementation decision 2): the source material for a
  generated piece is a DIFFERENT sample from the same client, never the one it is paired against.
- **Anchor:** one planted pair per arm, generated under a DIFFERENT client's lens, at the field's
  length. Must be caught in every read.

## Fixed before seeing anything

- Judge `anthropic/claude-opus-5`, temperature 0. Writer `anthropic/claude-sonnet-4.5` — production's
  pinned default.
- The judge is never told the publication's name (baseline decision 4 — Opus may recognise these
  real publications, which would measure memory rather than voice).
- Every pair judged in BOTH presentation orders, both rounds; a pair-round counts only where the
  orders agree. Inherited from ENG-272, where an earlier paired-judge run returned a 12–0 verdict
  that was pure position bias.
- The pairing key is sealed at `pair` and opened only by `score`, after both rounds are in.
- All data lives outside the repo in `/tmp/voicefid-394`. No client writing is ever committed.
- **Cost ceiling $45.** Abort and report rather than exceed it.

## What this still cannot answer

Whether the judge's "distinguishable" tracks anything a *reader* would notice. And, as the baseline
said of itself, it cannot separate "sounds like this client" from "sounds like competent trade
press" — a judge at chance may mean the client's own writing is unremarkable.

**A→B and B→C are within-instrument comparisons and are the trustworthy part.** The comparison of
arm A to the 2026-08-07 baseline crosses runs, corpora and three weeks of unrelated change; it is
reported with that stated, and it is not the headline.
