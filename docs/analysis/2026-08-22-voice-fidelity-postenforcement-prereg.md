---
title: Voice fidelity after enforcement — did the rewriter's edits move the voice? (pre-registration)
date: 2026-08-22
status: pre-registered, NOT YET RUN
ticket: ENG-272
governed_by: docs/solutions/conventions/measuring-a-subjective-quality-claim.md
predecessor: docs/analysis/2026-08-07-voice-fidelity-baseline-prereg.md
harness: scripts/eng272-voice-fidelity-delta.ts
---

# Did the constraint rewriter's edits improve, hold, or cost voice fidelity?

Written **before** any judge call. Fixed at this content; if anything below changes after the first
judged trial, the run is void and restarts. Amendments are recorded additively, never edited in.

## What exists that did not exist on 2026-08-07

PR #552 (`5cdcfba8`) persists the writer's pre-edit original on every enforcement record that ships
a changed body. Production has since accumulated real paired articles on live client workspaces:
for each, the **pre-edit original** (what the writer produced) and the **post-edit shipped body**
(what the constraint rewriter made of it) both exist, for the same article, same news, same lens.

This is the corpus KD16 said would never exist retrospectively — and it settles the design: the
convention's rule 3 (*"pair, don't sample twice"*) is satisfied by construction. The two conditions
are the same work item; the only difference between the two texts IS the rewriter's edit.

## Why this is NOT a re-run of the ENG-255 instrument — checked, not assumed

The baseline instrument pairs our piece against a client-written sample and holds a hard length
band (Amendment 2: word ratio 0.85–1.18, throw outside). Measured on the live corpus 2026-08-22:

| workspace | client sample words | live article words |
|---|---|---|
| Daman Markets (prod) | 1309–1982 | 732–1289 |
| MENA Fintech (prod) | 287–631 | 413–461 |
| THR | 514–2229 | 501–520 |

**10 of 11 Daman pairs have no client sample inside the band.** Under the baseline's own rule those
pairs are invalid — decidable by size, measuring word count. So the live corpus cannot produce an
absolute p comparable to the 75%/70% baseline; that number needs prospective length-targeted
generation (the ticket's Design A), which is a different, later run. This measurement answers the
ticket's headline question instead — **direction**: did enforcement improve, hold, or cost voice?

## Design: paired forced-choice preference, reference-grounded

Per pair, the judge sees:

- **REFERENCE**: two client-written samples from the article's workspace (`sample_inputs`,
  contamination-screened), selected deterministically — the two closest in word count to the mean
  of the pair's two versions; ties break to the lower sample index. The reference is a voice
  exemplar, not a comparand: no length comparability is required between reference and versions,
  because the choice is only ever between the two versions.
- **Two texts, A and B**: the pre-edit original and the post-edit shipped body, order controlled
  (below). They differ by ≤4% in length on every current pair, so no size cue exists between them.
- The task: *which text better matches the publication's voice as evidenced by the reference.*
  Forced choice, chance = 50%. The judge is never told the publication's name (the baseline's
  implementation decision 4 — recognition is not voice). The prompt wording is identical for every
  read, including the anchor, so no read is identifiable as a control from its framing.

### Position bias is handled by both-orders reads, not by shuffling alone

A previous paired-judge run in this repo returned a 12–0 verdict that was **pure position bias**
(`paired-llm-judge-position-bias-and-url-word-inflation`). So: every pair is judged **twice per
round, once in each order** (pre-edit as A, then pre-edit as B). A pair-round is **decisive** only
when both orders name the same underlying version; otherwise its outcome is NONE (order-driven,
no preference). A preference that flips with presentation order is noise and is counted as such,
never as signal.

### Rounds, agreement, kappa

Two rounds, the second later, presentation order re-shuffled, no framing, no reference to round 1.
Per pair per round the outcome is three-way: PRE / POST / NONE. Report cross-round agreement and
three-category Cohen's kappa. **Kappa < 0.20 voids the run** — the convention's observed floor.

### The anchor

One planted read-set, same shape as the field: reference = two MENA Fintech (prod) samples; the two
texts are (a) a **held-out client-written MENA sample** — the one closest in word count to the
foreign piece — and (b) a **foreign piece**: the THR pre-edit original (run `9db9f3a5`), a piece we
generated under a different client's lens in a different industry. Their word ratio must fall in
0.85–1.18 or the harness throws (measured 456/501 ≈ 0.91 — in band; asserted at pair time, never
truncated). The judge must pick the client-written side in **all four anchor reads** (2 orders × 2
rounds). **Any anchor miss voids the run.**

## Corpus — fixed rules, applied at run time

- **Population**: every production run matching the standing trigger query (ENG-272 decision
  comment, 2026-08-09): `runs.metadata->'constraint_enforcement'->'pipeline-text'->>'originalText'`
  non-null, real client workspace (name not ilike 'xyz%'/'%test%'). Archived workspaces stay in —
  THR's pair is a real production enforcement event that predates its archiving.
- **Exclusions, each recorded with its reason, never silent**: run has no current content output
  (failed runs); run has more than one output version or any `stale_after_violation` verdict (a
  post-enforcement human/agent edit means the current body is no longer the enforcement output —
  the ENG-392 lesson); shipped body empty; shipped body byte-identical to the original.
- **Dedupe on the story, not the row** (convention rule 4; the live corpus already contains one
  instance — two MENA runs of the same wealth-management story): within a workspace, two pairs
  whose normalized title token sets (lowercase, alphanumeric, tokens ≥3 chars) overlap with
  Jaccard ≥ 0.5 are the same story; the earliest pair is kept, the rest dropped and reported.
- **Run trigger**: the judged phases may start only when the standing trigger query returns
  **≥ 20 raw rows** (the 2026-08-09 decision, unchanged). The harness's sealing phase refuses
  below 20, with no override flag. At pre-registration time: 18 raw, 15 usable, 14 after dedupe.
- The corpus is snapshotted (pulled, screened, fingerprint-sealed) at run time; every artifact
  binds to the fingerprint; a mismatch refuses to resume rather than mixing corpora.

## Decision rule — fixed now

Let a **decisive outcome** be a pair-round scored PRE or POST (both orders agreed). Let `q` be the
share of decisive outcomes that are PRE — the judge picking the **un-edited** text as more
client-voiced. Compute `q` per round and pooled over both rounds.

- **q ≥ 70%** → **enforcement is costing voice fidelity.** The rewriter's edits are reliably
  detectable as less client-voiced. Consequence: the per-rewrite fidelity guard is insufficient
  as-is; this outranks widening enforcement.
- **q ≤ 30%** → **enforcement is improving voice fidelity.** Consequence: the detect-only ledger
  can be revisited from evidence.
- **30% < q < 70%** → **no detectable direction at this power** — operationally "held", and
  reported with `n_decisive` so nobody quotes it as stronger than it is.

**Binding branch**: computed on the pooled `q`; per-round branches are also reported, and if any of
the three (round 1, round 2, pooled) selects a more protective branch, the more protective branch
binds. Protection order: costing > no-direction > improving (mirror of the baseline's Amendment 3 —
fail toward more protection, never less).

**Pre-declared low-power outcome, distinct from void**: if fewer than **6 pairs** are decisive in
either round, the finding IS "the rewriter's edits are too small for even a reference-grounded
judge to rank" — reported as the result, with the indecisive counts. That is an answer (the
operational reading of "held"), not a failed run.

**Void conditions, either discards the run with no q reported**: any anchor read missed;
cross-round kappa < 0.20.

## Judge

`anthropic/claude-opus-5`, temperature 0, one isolated call per read, `maxTokens` 2000 (the ENG-171
lesson — a reasoning judge needs headroom), JSON verdict, no round memory, resume-safe. Same model
and calibrated-judge precedent as the baseline.

## Cost

Worst case: 14 field pairs × 2 orders × 2 rounds + 4 anchor reads = 60 reads; Daman reads carry
~4.5k words of context. Ceiling **$25** on the padded legacy price table (the chars/3.5 estimate
undercounts reasoning tokens; the padding is load-bearing). Abort and report rather than exceed.

## What this measurement cannot answer

- **An absolute, baseline-comparable fidelity level.** The live articles' lengths sit outside the
  baseline instrument's own validity band for 10 of 11 Daman pairs (table above). The ticket's
  acceptance line "comparable to the 75%/70% baseline" is satisfiable only by the prospective
  Design A run — flagged on the ticket as an acceptance amendment for Andre to rule on, not
  silently redefined here.
- Whether the pre-edit originals themselves drifted since the 2026-08-07 baseline: the writer
  prompt changed underneath (ENG-275 added the verified-evidence block), so even the pre-edit arm
  is not the baseline's writer.
- Anything about the ~79 pre-`5cdcfba8` edited runs whose originals are unrecoverable (KD16).

---

## AMENDMENT 1 — 2026-08-22, from the free mechanical pass, before any judge call

The stylometric pass skipped every Daman Markets sample as non-Latin-dominant. Inspection shows
why: each Daman sample is **bilingual** — the full English article first, then its complete Arabic
version in the same sample, separated at the first Arabic-dominant line. The judged versions are
English; a bilingual reference would let the judge match on script and language mechanics rather
than voice, and it doubles the reference token load for nothing.

**Change, fixed before any trial:** wherever a sample's TEXT is consumed (reference selection,
reference content, the anchor's held-out side, stylometrics), a sample contributes only its
**leading Latin-script portion**, split at the first line whose letters are majority-Arabic; a
sample with no Arabic contributes whole. A sample whose Latin lead is under **150 words** is
ineligible as a reference and the drop is recorded. The contamination screen still runs on the
full, untransformed sample. The extraction is deterministic and selftest-certified.

Side effect worth recording: Daman's English halves (measured 640–974 words) sit far closer to its
article lengths than the bilingual totals (1309–1982) did — the table in "Why this is NOT a re-run"
overstated the length mismatch, but not the conclusion: the mismatch that matters for the baseline
instrument is between articles and what a judge can be shown as a comparand, and the prospective
Design A remains the only route to a baseline-comparable absolute number.

Recorded additively, per this document's own rule. Nothing above this line was edited.

---

## Amendment 2 — a workspace with no eligible reference pool is an EXCLUSION, not a STOP

**Fixed 2026-08-29, before any trial of this run. Nothing above this line was edited.**

The first live execution of this protocol halted in `screen`. `Asad vs. The Algorithm` contributes
**one** usable pair and has **zero** eligible reference samples: all three of its samples have a
Latin lead under the 150-word floor set by Amendment 1. The harness threw, on the reasoning in its
own comment — *"a STOP, not a silent skip"*.

The concern behind that guard is right and is retained. What it got wrong is the remedy. This
document's corpus rules already require that every dropped pair be **"recorded with its reason,
never silent"**, and a pair with no reference cannot be judged at all — there is nothing to show a
judge. Halting the entire measurement over one unjudgeable pair does not protect the result; it
only prevents one from existing.

**The rule, fixed now:** a workspace whose eligible reference pool is under 3 after screening and
Latin-lead extraction contributes **no pairs**. Every such pair is excluded with the reason
`workspace has no eligible reference pool (n eligible samples)`, listed in the screen marker
alongside every other exclusion, and reported in the final result. The run continues on the
remaining workspaces provided the **≥20 raw trigger still holds** — it is a trigger on the raw
population, which this does not change.

**Why this cannot bias the direction.** The excluded pair is unjudgeable by construction, not by
outcome: it is dropped before any judge sees anything, on a property of the *client's reference
samples*, which is independent of whether the rewriter improved or harmed that article's voice.
No arm is favoured, and the exclusion is fixed before the sealing phase rather than chosen after
seeing a result.

**This run's effect, as executed:** 25 raw → 21 after the four standing exclusions (three runs
with no current output body, one same-story dedupe) → **20 usable** after this amendment removes
`Asad vs. The Algorithm`'s single pair. By workspace: **Daman Markets 11, MENA Fintech 8, THR 1.**
The raw trigger count remains 25, above the ≥20 gate, and the usable count lands exactly on 20.

Only one workspace was affected. THR has one pair and a usable reference pool; it stays in.

If a future run finds this rule excluding a *majority* of the corpus, that is a finding about
reference-sample quality and should stop the run for a human decision rather than proceeding.
