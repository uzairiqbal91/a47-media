---
title: Voice fidelity — does our output sound like the client? (pre-registration)
date: 2026-08-07
status: pre-registered, NOT YET RUN
governed_by: docs/solutions/conventions/measuring-a-subjective-quality-claim.md
---

# Is our generated output distinguishable from the client's own writing?

Written **before** any model call. Fixed at this content; if anything below changes after the first
trial, the run is void and restarts.

## Why now, and why this is the last honest moment to run it

The plan's Scope Boundaries opened with this exemption:

> *"A voice-fidelity metric. Nothing scores whether output sounds like the client, so these changes
> ship on the argument that the machine should receive documents it already holds, not on measured
> improvement."*

That held while the work only changed what the model READ. ENG-245 shipped rules that will edit what
it WRITES — currently detect-only, deliberately, but the gaps list names what narrowing that
requires. **Once anything rewrites client prose, the un-edited baseline is gone permanently.** This
measures it while it still exists.

## Governed by the ENG-126 protocol

`docs/solutions/conventions/measuring-a-subjective-quality-claim.md` is binding here, and one of its
findings dictates the design rather than merely informing it:

> *"Five byte-identical drafts marked S or M in one session came back F an hour later… 6/10
> agreement, kappa 0.20. All four disagreements explained by position… The reader is reliable at the
> extreme and noise in the middle."*

So **a rating instrument is ruled out.** "Score this 1–5 for how much it sounds like the client"
would measure session-level severity drift, not voice. Any result in the middle — which is where the
answer almost certainly lives — would be noise wearing a number.

## Design: forced-choice discrimination

The judge sees **two pieces for the same client** — one the client actually wrote, one we generated —
in shuffled order, and must say which the publication wrote.

**Chance is 50%, known in advance.** That is the property a rating scale lacks: the instrument
calibrates itself, and the result is a distance from a fixed point rather than a position on a scale
whose middle drifts.

- **At chance** → our output is indistinguishable from the client's writing. Voice fidelity is as
  good as this instrument can detect.
- **Well above chance** → our output is distinguishable, and the margin over 50% is the number any
  future work has to move.

Note the asymmetry, because it decides how the result may be read: a result at chance does NOT prove
the voice is right. It proves this judge could not tell. A result above chance DOES prove it is
wrong, because something detectable separates them.

### Protocol steps, per the convention

1. **Mechanical first.** Before any judge call, compute stylometric distance between each client's
   samples and our output for that client: sentence-length distribution, paragraph-length
   distribution, and vocabulary overlap. Costs nothing and bounds the problem — ENG-126's scan
   reframed its question before a human read anything.
2. **Blind, key sealed.** The pairing key is written to a separate file and not read until the
   judgements are in.
3. **Paired, shuffled per pair.** Same client, both conditions, order randomised per pair.
4. **Dedupe on the CLIENT, not the row.** ENG-126 drew ten runs and got six distinct stories because
   one client re-ran a story five times. Here: at most two pairs per client, and clients counted
   distinctly.
5. **Anchor, same shape as the field.** One pair where the "generated" side was produced under a
   DIFFERENT client's lens. The judge must catch it. Length held to the field's range — ENG-126's
   first anchor was 696 words against a 282–401 field and would have been caught by size rather than
   by writing, which tests nothing. **Both the anchor check and the length check throw, not warn.**
6. **Re-read later, shuffled, unframed.** The step the convention says everyone skips and that
   decides whether the rest means anything. Report agreement and kappa against round 1.

## Corpus, and its contamination risk

Client writing comes from `client_workspaces.sample_inputs` — the samples pasted to build each lens.
Five genuine clients carry them: Daman Markets, MENA Fintech, takaful emarat, south asian desk,
South Era Network.

**Excluded:** `ZZ Gate Test 5 Aug`, `ZZ U9b Test` and `xyz-2`. The first two are my own smoke-test
workspaces — I pasted those samples and cannot vouch for their provenance. `xyz-2` is a test
workspace whose lens I have used throughout this work, so it is the least independent client here.

**Every sample is screened with `looksPlatformGenerated` from `human-corpus.ts` before use.** ENG-126
recorded exactly this failure — *"the corpus was contaminated with our own output"* — and built that
screen. Reusing it rather than writing a second one. A sample that trips it is dropped and the drop
is reported, not silently skipped.

## Decision rule — fixed now

Let `p` be the judge's accuracy at identifying the client's own piece, over n≥20 pairs.

- **p ≤ 60%** → indistinguishable at this power. Voice fidelity is not the problem to work on next,
  and enforcement may proceed without a fidelity guard.
- **60% < p < 80%** → partially distinguishable. Report the margin; enforcement should carry a
  fidelity check on its rewrites, because a rewriter is free to move a piece further from the voice.
- **p ≥ 80%** → our output is reliably identifiable as not-the-client. That is a product finding
  independent of enforcement, and it outranks the remaining enforcement gaps.

**Void conditions, either of which discards the run:**
- the anchor is not caught,
- round-2 agreement with round 1 is below the convention's own observed floor (kappa 0.20).

## Cost

Judge calls only: 2 rounds × ~20 pairs. Ceiling **$6**; abort and report rather than exceed it.

## What this cannot answer

Whether a *rewrite* damages voice — that needs the same instrument run before and after enforcement,
which is a second measurement this one makes possible by establishing the baseline.

It also cannot distinguish "sounds like this client" from "sounds like competent trade press". A
judge picking at chance may be telling us both pieces read the same way because the client's own
writing is unremarkable, not because we matched it.

---

## AMENDMENT — 2026-08-07, before any trial ran

**n raised from ~10 to 20 pairs**, at the user's direction, after I flagged that five clients at two
pairs each gives ~10 — and that a forced choice at n=10 cannot separate 7/10 from chance.

Recorded as an amendment rather than edited into the text above, because a pre-registration that
changes silently is not one. Nothing had run when this was made; no result influenced it.

**What changes:** four pairs per client across five clients. Each pair uses a DISTINCT client sample
and a DISTINCT generated piece, so no pair is a repeat. Every client carries ≥5 samples, so this is
feasible without reuse.

**What does not change:** the dedupe rule's intent is preserved — each client is exactly 20% of the
field, so no client can dominate the way ENG-126's five re-runs of one story did. The decision rule,
both void conditions, and the anchor requirement are untouched.

**Generation method:** pieces are produced by calling the production writer prompt directly with each
client's approved lens, as the projection spike did. No pipeline run, no DB rows, no credits — only
model tokens. This measures what the writer produces, which is the thing under test.

**Revised ceiling:** $12 (20 generations + 2 judge rounds over 20 pairs). Abort and report rather
than exceed it.

---

## AMENDMENT 2 — 2026-08-07, from step 1, still before any judge call

The mechanical pass found a defect the design would otherwise have carried into the judgements.

**Sample lengths are not comparable across clients:**

| client | sample words |
|---|---|
| south asian desk | 177–284 |
| South Era Network | 279–464 |
| MENA Fintech | 287–631 |
| takaful emarat | 337–702 |
| **Daman Markets** | **1308–1981** |

Generating a uniform ~400-word piece would make every Daman pair decidable **by size alone**. That is
precisely the anchor failure the convention records — *"would have been caught by size rather than by
writing, which tests nothing"* — and step 5 already forbids it for the anchor. It has to hold for
every pair, not just the anchor, or four of the twenty pairs measure word count.

**Change:** each generated piece targets the word count of the sample it is paired with, ±15%. A
hard check throws on any pair whose length ratio falls outside 0.85–1.18, so a pair that could be
decided by size never reaches the judge.

Recorded here rather than edited above. No judge call has run; this was found by the free mechanical
pass, which is what that step exists for.

**Contamination screen result:** 35 samples across five clients, **zero dropped**. ENG-126's
`looksPlatformGenerated` flagged nothing, so the corpus is client-written as far as that guard can
tell. That is a weaker statement than "verified human" and is reported as such.

---

## AMENDMENT 3 — 2026-08-07, recorded at write-up, AFTER the run's scores were visible

Stated plainly, because a pre-registration must not hide when its amendments were made: this one
was recorded after scoring, unlike Amendments 1 and 2. It closes a gap the run exposed without
needing it — the decision rule reads on a single `p`, but the protocol produces two, one per
round, and the text above never says which binds when the rounds straddle a decision boundary.

**Rule, fixed now for every run of this instrument:** when the two rounds' p values select
different branches, the binding branch is the one selected by the **HIGHER p** — the stricter
consequence. The branches are ordered by how much protection they demand (no fidelity guard →
fidelity check required → product finding outranking everything), so failing toward the higher p
is failing toward more protection, never less.

**This run's verdict is unaffected**: 75% and 70% select the same branch (60% < p < 80%), so no
choice made after seeing the numbers could have moved the outcome — which is the only reason an
after-the-fact amendment is tolerable here. Any future run where the rule DOES bite inherits it
sight-unseen.

Recorded additively, per this document's own rule that a pre-registration that changes silently is
not one. Nothing above this line was edited.
