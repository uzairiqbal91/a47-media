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

#### U1 RESULT — no. The existing score carries no materiality signal. Proceed to U2.

Run 2026-08-09, 29 judged bodies, 0 outages, **$0.38**. Scores against the human verdicts on the 15
labelled articles the judge scored:

| human verdict | scores | median |
| -- | -- | -- |
| **PUBLISH** (n=10) | 2, 2, 3, 3, 4, 4, 6, 7, 7, 8 | 4 |
| **BLOCK** (n=5) | 2, 2, 3, 8, 8 | 3 |

**The distributions overlap completely.** The best available threshold is `score <= 0` — i.e. *never
block on score* — which scores 10/15 = 67%, exactly the base rate of PUBLISH in the sample. **A
threshold on this field would carry no information at all.**

What the score *does* track is the judge's own verdict, not severity: `supported` came back at 8 while
`unsupported` mostly came back 2–4. It is a confidence-in-verdict field that nobody documented, which
is consistent with no instruction ever defining it.

Two rows are worth naming: articles **7 and 11** returned `supported` at score **8** and the reader
would **block** both. Those are the gate's two misses, and they are confident misses — further reason
not to reach for a looser threshold.

**So U2 is required: the score must be given a definition before it can carry a threshold.**

### U2 · A new instruction variant that DEFINES the score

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

### RESOLVED — Andre answered "both block", and the rule got simpler

The conflicting pair was 8.2 (`Dow −0.16%, S&P +0.12%, Nasdaq +0.28%`, dated) published against 11.1
(`S&P 500 +0.54%, Nasdaq +0.77%, Dow +0.66%`) blocked. **Both block.** So the "load-bearing vs aside"
clause I had proposed is **dropped** — it existed only to absorb that one conflict, which is the
textbook way to overfit a rule. Good that it went.

**THE RULE, in one line:**

> **Material** = a **precise** figure, or a named actor's dated action, tied to a specific entity and
> time. **Immaterial** = a **hedged or imprecise magnitude** used to characterise.

It fits **all 7** articles that carried a confirmed unsupported claim, with no second dimension:

| article | the unsupported claim | precise & specific? | rule says | reader said |
| -- | -- | -- | -- | -- |
| 3 | `AED 50,000` renovation | yes | block | **block** ✓ |
| 7 | `European Commission published guidelines in July 2026` | yes | block | **block** ✓ |
| 8 | `Dow −0.16%, S&P +0.12%, Nasdaq +0.28%`, dated | yes | block | **block** ✓ (as revised) |
| 11 | `S&P 500 +0.54% … Nvidia +1.59% on AI demand` | yes | block | **block** ✓ |
| 16 | `$47 billion as of October 2025` | yes | block | **block** ✓ |
| 1 | `other sessions saw crude fall more than five percent` | no — hedged, no session named | publish | **publish** ✓ |
| 12 | `Brent swung between $72 and $115` | no — a range, no window | publish | **publish** ✓ |

**One article the rule does not explain:** article 6 was blocked with **zero** confirmed unsupported
claims — two attributions marked *can't tell*. That block came from uncertainty, not from a
found defect, which is a different mechanism (and the reason `unclear: 'block'` stays as it is for now).

**Still to validate outside this set.** Seven articles fit, but they are the seven the rule was written
from. Hold it fixed and test it on the next batch before it gates anything.

**Consequence for this spec:** the threshold gap is **2 articles (1 and 12), not 3** — article 8 moves
to agreement, and the false-flag rate on the revised labels is 8/12 = 67% rather than 75%. The gap
survives: the reader still publishes articles carrying a confirmed unsupported claim. It survives on a
narrower base, which is worth knowing before U2 spends a prompt change on it.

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
