# Spec — the publish gate blocks on MATERIAL unsupported claims, not on any

**Date:** 2026-08-09 · **Decided by:** Andre · **Evidence:** [`2026-08-09-eng274-blind-read-result.md`](./2026-08-09-eng274-blind-read-result.md)
**Corpus:** `2026-08-09-eng274-blind-read-labels.json` — 50 human claim labels + 18 verdicts on production bodies

The blind read found the gate refusing 46.4% of live client articles with **75% of those refusals
wrong**, and agreement with the editor **indistinguishable from chance**. Three of nine false flags
were a threshold difference: the reader confirmed a claim genuinely unsupported and would still
publish. Decision: **the gate blocks on material unsupported claims only.**

## The finding that reshapes this spec

**A materiality clause is already in the shipped prompt, and the judge is not obeying it.**
`narrowCheckableInstruction()`, which `balanced` (the shipped variant) inherits, ends with:

> *"Judge the text as a WHOLE. One sentence you are unsure about, in a piece whose factual spine is
> otherwise excerpt-backed, is not grounds to reject the piece."*

And it already excludes characterisation from checkability. So **this is not an un-attempted wording
change.** Writing a new "please consider materiality" instruction would be re-doing something that is
in production and demonstrably not working.

## Why wording cannot fix it: the verdict vocabulary has no word for it

The judge answers with one of three values and an integer:

```
"supported"   — ONLY if every factual assertion is substantiated … AND every attribution matches
"unsupported" — if the text asserts any fact no excerpt contains …
"unclear"     — if you genuinely cannot tell.
```

Two things collide:

1. **The decision rule is absolute** — *ONLY if EVERY … any fact* — while the materiality clause is
   advisory. When a judge finds one unsupported sentence, its only truthful answer under this
   vocabulary is `unsupported`. The advisory sentence asks it to answer untruthfully.
2. **There is no way to say "unsupported but immaterial."** That state does not exist in the enum, so
   it cannot be reported, so it cannot be gated on.

**A prompt cannot express a distinction its answer format cannot carry.** That is the actual defect,
and it is why the existing clause fails.

## The free axis nobody defined

`judgeGrounded` already requires `{ verdict, score }` with `score` an integer 0–10, and
`ClaimCheckDiagnostics` already persists it. **No claim-check instruction ever defines what the score
means.** Refusals in the logs carry scores of 2 and 3, so the judge is filling it with an implicit
"degree of support".

That is an unused, already-plumbed severity channel. It is the cheapest possible place to put
materiality — no schema change, no new enum value, no call-site change.

## Plan — cheapest test first

### U1 · Does the score we already collect separate the editor's calls? (~15 min, ~$3)

Re-run `scripts/eng275-live-refusal-rate.ts` over the same 18 articles. It now records
`diagnostics.score` (fixed in `8d99db80`; the original run stored `undefined`). Then compare the score
against the human verdicts in the labels file.

**If the existing score already separates PUBLISH from BLOCK, the fix is a threshold on a field we
already have** — `verdict === 'unsupported' && score <= T` — and no prompt change is needed at all.
Pre-register T's selection on the 18 labelled articles and hold it fixed thereafter.

Do U1 before anything else. It is the only step that could make the rest unnecessary.

### U2 · If the score does not separate: a new instruction variant that DEFINES it

Add `'materiality'` to `InstructionVariantName` and a `materiality` entry to `CLAIM_CHECK_CONFIGS`.
**Do not touch `SHIPPED_CLAIM_CHECK_CONFIG`** — see the constraint below. Two changes to the wording,
and only two:

1. **Define the score** as the severity of the worst unsupported claim: 10 = the piece's central
   factual assertion is unsupported; 1 = an incidental characterisation is unsupported. State that a
   piece with no unsupported claim scores 0.
2. **Make the decision rule non-absolute** so `unsupported` is answerable without perfection: keep
   `unsupported` as the verdict for *any* unsupported claim, and let the SCORE carry whether it
   matters. The gate, not the judge, applies the threshold.

That split matters: the judge keeps answering a factual question it can answer reliably ("is this
claim in the evidence?") and stops being asked an editorial one it has no standing to answer ("should
this be published?"). The editorial threshold lives in code, where it is visible, versioned and
tunable without a model call.

### U3 · Measure against the new corpus, reporting BOTH numbers

ENG-171's record is explicit and must not be re-learned the hard way:

> *"Every instruction that lowered false flags raised misses; the misses were deterministic, so
> repeat-and-vote reproduced them exactly at 3× the price. Only model capability moved both numbers at
> once."*

So U3 reports **false-flag rate AND miss rate**, never one alone. Andre's read already shows the gate
missing 2 of 5 passed articles, so it is not sitting on ENG-171's measured frontier — which is itself
evidence that ENG-171's synthetic corpus was unrepresentative. **Measure on the 18-article human
corpus, not the frozen synthetic one.**

### U4 · Promote only on both numbers

Ship `materiality` as the default only if false flags fall **and** misses do not rise. Freeze the
labelled corpus before any labelling of new items, per
`docs/solutions/best-practices/a-labeled-corpus-must-be-frozen-before-anyone-labels-it.md`.

## Constraint: `SHIPPED_CLAIM_CHECK_CONFIG` is load-bearing

Its docstring says: *"Before editing any field here, re-read [the frozen-corpus best practice]. The
pair above cost three people half a day each to establish, and a change to this object invalidates
it."*

Every change here is therefore a **new named config**, promoted by measurement. That is precisely the
mechanism ENG-171 built `CLAIM_CHECK_CONFIGS` for, and it is why no code in this plan edits the
shipped object until U4.

## The materiality rule, derived from the marks — and its one conflict

From the 12 claims the reader labelled NOT SUPPORTED, split by whether he still published:

**Immaterial** (he published): a hedged or illustrative characterisation — a range standing in for
volatility (`Brent swung between $72 and $115`), an unattributed background generalisation (`other
sessions saw crude fall more than five percent`).

**Material** (he blocked): a specific checkable assertion about the real world — a named institution's
dated action (`the European Commission published guidelines in July 2026`), a dated market statistic
(`Turkish lira carry trade positioning stands at $47 billion`), per-entity figures carrying causal
reasons (`Nvidia +1.59% on AI demand`), a concrete money amount presented as the reader's own fact
(`You spent AED 50,000 renovating your kitchen`).

**Candidate rule:** material = *a specific, checkable assertion about the world* AND *load-bearing for
the piece's argument*.

**One label conflicts and needs Andre to resolve it.** Claim 8.2 (`Dow −0.16%, S&P +0.12%, Nasdaq
+0.28%` on a named date) is the same *shape* as 11.1 (`S&P 500 +0.54%, Nasdaq +0.77%, Dow +0.66%`) —
dated index moves — but 8.2 was published and 11.1 blocked. The second clause reconciles them: 8.2 sits
in an illustrative aside, 11.1 is the article's central assertion.

**That reconciliation is a hypothesis fitted to seven data points, not a derived law**, and adding a
second dimension to absorb the single conflict is exactly how a rule gets overfitted. It must be
validated on claims outside this set before it gates anything.

## Do not

- **Do not loosen the gate as a first move.** It already misses 2 of 5. Loosening something near chance
  makes it worse where it counts.
- **Do not put the editorial threshold in the prompt.** It belongs in code: visible, versioned, and
  changeable without re-measuring a model.
- **Do not re-add a "consider materiality" sentence.** One is already there and is not obeyed; the gap
  is the answer format, not the wording.
- **Do not measure false flags alone.** ENG-171 paid for that lesson twice.

## Open question for Andre — one

**8.2 vs 11.1: is a dated set of index moves material or not?** If the difference really is
"load-bearing vs aside", the rule stands. If you would now block both, the rule simplifies to "any
specific checkable assertion is material" and gets safer. Your answer decides whether U2's score
definition needs the load-bearing clause at all.
