---
title: Lens Constraint Enforcement — Plan
type: feat
date: 2026-08-06
topic: lens-constraint-enforcement
status: ready-for-implementation
measurement: docs/analysis/2026-08-06-enforcement-annotation-spike.md
---

# Lens Constraint Enforcement

## Why this is not what the measurement's brief assumed

The enforcement spike recommended building `score → annotate → constrained rewrite → re-score`.
Tracing the codebase before writing it turned up that **most of that already exists and is wired
in**, and the parts that exist are better defended than a new build would start out.

`src/lib/content/slop/` runs at every generation seam (`pipeline.ts:1011` for article bodies, plus a
spoken-body branch). It carries:

- **`rewrite-span.ts`** — one flagged sentence in, one out, never the whole draft. Its header records
  why: an eight-draft trial that rewrote whole drafts cut approved drafts 20.7% against 6.4% for
  rejected ones and pushed half under the format floor. *"Blast radius is the untested variable, so
  this stage bounds it by construction."*
- Per-seam **ceilings** (`seam-ceilings.ts`), **protected ranges**, nonce-suffixed prompt wrapping
  with strip-list registration, a **no-override rule enforced at the type boundary**, and an R17
  re-entry marker so a seam cannot filter the same text twice.

The spike independently rediscovered the same finding: its safest arm was *"change only the flagged
spans"* — **0 damaged pieces against 10**. That is what `rewrite-span` already does.

So enforcement is **four new rules in an existing system**, not a second system beside it.

## The measurement this rests on

`docs/analysis/2026-08-06-enforcement-annotation-spike.md`, n=30 paired pieces:

| Arm | Violations after | Clean | Damaged |
|---|---|---|---|
| before | 6.77 | 0/30 | — |
| blind "revise this" | 5.77 | 0/30 | deleted the CTA 30/30 |
| rules only | 2.20 | 0/30 | 2 |
| + enumerated violations with spans | 0.83 | 16/30 | 1 |
| + "change only the flagged spans" | 1.03 | 14/30 | **0** |
| then a second pass | **0.13** | **26/30** | **0** |

The preservation instruction costs nothing on violations (+0.20, p=0.28) and is the whole safety
margin — 0 vs 10 damaged, McNemar p=0.002. Two passes; **one provably cannot reach zero**, because
splitting long sentences *creates* paragraph-length violations in 12/30 pieces.

## Decisions taken

- **D1. Extend the existing filter; do not build a parallel loop.** (user-directed) It inherits the
  span-scoping, ceilings, injection wrapping and no-override rule.
- **D2. The four new rules MAY edit; the existing 30 stay detect-only.** (user-directed) `detectOnly`
  is not an oversight — `config.ts` records that the rules were switched off because the human
  corpus was contaminated, and re-enabling needs two named gates. That argument is about *learned
  classification*. These four **count** — words per sentence, sentences per paragraph — so the
  corpus argument does not reach them. The 30 stay off; re-enabling them is a separate decision
  needing its own evidence.

## The one thing that shapes the implementation

`SlopRule.scan(text: string)` takes **only text**. The four new rules need per-client thresholds
(20 words, 4 sentences — read from the lens), so they cannot be static members of `RULES`.

**Build them with a factory**: `makeLensConstraintRules(c: DerivedConstraints): SlopRule[]`,
constructed per call and appended to the rule set the filter runs. `RULES` stays static for the 30.
This avoids changing `scan`'s signature, which would touch all 30.

The thresholds arrive as a `DerivedConstraints`, resolved **once per artifact** and passed on
`SeamContext` — the same treatment `declaration` already gets, and for the same reason recorded
there: a 10-slide carousel was making 42 serialised queries for one constant value.

**DO NOT source them from `deriveConstraintsFromLens` directly.** An earlier draft of this line said
the thresholds "come from `deriveConstraintsFromLens` (shipped in #526)". Both halves were wrong.
#526 has not shipped, and its extraction reads the four numbers out of prose with regexes that four
review rounds could not make correct — 24 of 45 realistic lens lines produce a wrong answer, five of
them inventing a limit the client never stated. That was tolerable while the numbers only shaped a
prompt (the delivery spike found no detectable per-client benefit, 5.65 vs 5.77, p=0.79 — a
correct-vs-LOOSER contrast that never tested a wrong-tighter value). It is not tolerable here,
because these rules EDIT: a `max_sentence_words: 8` recovered from a headline rule rewrites every
sentence in that client's copy to eight words, and the failure is silent because the piece simply
reads differently.

`docs/plans/2026-08-06-002-feat-lens-constraint-provenance-plan.md` is where the values come from —
an operator confirms them at Master Lens approval. It preserves this `DerivedConstraints` shape
precisely so this unit does not change, and it makes the absent case explicit: a client with nothing
confirmed resolves to house defaults, which is the fallback U2 already describes. The two plans can
land in either order; this one landing first simply means every client is on house defaults until
confirmations arrive.

## Units

### U1 — the four rules
- `src/lib/content/slop/lens-constraints-rules.ts` (new). Factory returning four `SlopRule`s.
- Four new `PatternId`s. `catalogue.test.ts` asserts the catalogue is exactly PILOT + R2's 15 — that
  assertion must be updated **deliberately**, not deleted.
- Disposition: `structural` for sentence/paragraph length (fixing means restating), `mechanical` is
  wrong here — a long sentence has no deterministic replacement.
- **Position-awareness is required, not optional.** The lens exempts the closing engagement prompt
  from the no-questions rule and headlines from the no-exclamations rule. The spike's scorer honours
  both; a rule that does not would flag the CTA on every piece — which is exactly what the blind arm
  destroyed 30/30 times.

### U2 — thresholds reach the filter
- `lensConstraints?: DerivedConstraints` on `SeamContext`.
- `pipeline.ts` resolves it once where `lensMarkdown` already exists (`:516`) and passes it into the
  seam context.
- Absent ⇒ house defaults, and the rules still run. They are not lens-gated; the lens only moves the
  numbers.

### U3 — let them edit
- `SHIPPED_SLOP_CONFIG.detectOnly` becomes `PATTERN_IDS` **minus the four**. Today it is
  `PATTERN_IDS` wholesale, so adding ids without this change ships them detect-only and the whole
  unit does nothing — the failure this plan exists to avoid.
- A test must assert the four are NOT in `detectOnly` and the other 30 ARE. Both halves: a test that
  only checks the four would stay green if someone switched all 30 on.

### U4 — the second pass
- The spike's 0.13 needs **two** passes; one reaches 1.03. A hard cap of 2 — never "repeat until
  clean". 12/30 pieces *gained* a paragraph violation from pass 1, so an uncapped loop can oscillate.
- Four pieces still sat at one violation after pass 2. Whether a third closes them, oscillates, or
  starts damaging is **unmeasured** — do not add one without measuring it.
- Check `seam-ceilings.ts` before adding a pass: the residual budget per seam is finite and a second
  rewrite round spends it.

### U5 — the fact-diff backstop
- Run `factDiff` (ENG-227) on the fix output. The spike measured 0 genuine losses on the preserve
  arm, but its own damage instrument was mostly false positives and it says so.

## Verification

Measure the shipped path the way the spike measured its harness — pre-registered, scorer proven
non-vacuous, distribution not just the mean, and the failure cases reported. **The spike's numbers
are from its own harness, not from this integration**; they justify building it, they do not
describe it.

## What this does not do

Voice fidelity is untouched. The fix rewrites the lead of nearly every piece (~6 of ~26 sentences),
and while the preserve arm leaves the other 20 byte-identical, nothing here shows the split sentences
still sound like the client.
