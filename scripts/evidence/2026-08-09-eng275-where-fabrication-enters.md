# ENG-275 — where the fabrication enters

**Date:** 2026-08-09 · **Issue:** ENG-275 · **Audit it explains:** `2026-08-09-eng274-machine-preread.md`

Four pieces reached the publish gate carrying invented figures, invented quotations, and one
misattributed referent. This traces where that happens. It is not the writer being careless inside a
sound design; it is a corpus divergence plus a length target, and either one alone would be survivable.

## Not the rewriter

All four runs recorded **`original-kept`** at generation time — the constraint enforcement loop
produced no shipped edit for any of them. The bodies audited in ENG-274 are the writer's own output,
untouched. The rewriter and its furniture-parity gate are not involved.

## Not the research stage either

The stage-1 synthesis (`news.deep_research_article`) for P01 names the five Dow components and the
89% concentration figure, and stops there:

> "Five Dow components—Caterpillar, Goldman Sachs, Sherwin-Williams, Boeing, and Nvidia—accounted
> for approximately 89% of the index's overall drop [ts2.tech]."

**No per-stock dollar moves. No point impacts.** The published article carries a whole paragraph of
them. Checked directly: `54.76`, `10.41`, `36.13` and `21.01` are all absent from the stage-1 text.

## The writer and the gate read different corpora

`src/lib/automation/pipeline.ts` builds the free-form writer prompt from:

```
## SOURCE ARTICLE   ← news.deep_research_article  (or news.summary)
## CREATOR LENS
## REQUESTED FORMAT + "Target length: about N words."
```

**`news.sources[].excerpt` is not in it.** `excerpt` does not appear anywhere in `pipeline.ts` or
`orchestrator.ts`. The writer never sees the verified evidence.

The claim check judges the finished body **against those excerpts**.

| run | writer receives | judge receives |
| -- | -- | -- |
| `0ce8ad37` | 3,785 chars | **18,695 chars** |
| `6bfb1c4f` | 3,785 chars | **18,695 chars** |
| `8d453988` | 3,646 chars | **16,000 chars** |
| `da9762c8` | 4,106 chars | **15,998 chars** |

Roughly **four times more material on the judge's side**, and the writer is graded on evidence it
was never shown.

This is exactly the defect class ENG-170 exists for — *"the writer drafts from Tavily `raw_content`,
U8 judges our cheerio extract."* ENG-170 fixed the **research → verifier** seam and made
`buildSynthesisInput` carry `sv.excerpt`, the same string persisted to `sources[].excerpt`. The
**news → writer** seam was never in its scope, and the same divergence lives there untouched.

## And the writer is asked to expand

| run | summary given | words requested | words produced |
| -- | -- | -- | -- |
| `0ce8ad37` | ~631 words | ~800 | 798 |
| `6bfb1c4f` | ~631 words | ~800 | 823 |
| `8d453988` | ~608 words | ~800 | 798 |
| `da9762c8` | ~684 words | ~800 | 798 |

Every piece is a **17–31% expansion of its own input**, and it lands on the target almost exactly.

`GENERATE_FREEFORM_TEXT` states the two governing rules with very different force:

> **1)** Honor the requested format exactly — its form, register, and (if given) its length target.
> **Never collapse** a long-form request into a short post, or vice versa.
>
> **3)** Ground every claim in the source article — do not invent facts.

Rule 1 carries an absolute ("Never collapse"). Rule 3 is a clause. When the input cannot fill the
target, they conflict, and the prompt has already said which one wins.

## The mechanism, stated once

> The writer is handed a ~630-word summary stripped of specifics, told to produce ~800 words and
> never to come up short, and never shown the 18,000 characters of evidence it will be judged
> against. The only place the missing specificity can come from is the model.

Which is what the audit found. Note that in P01 **three of the five** invented per-stock figures
happen to match the real source excerpt exactly. That is not the writer being partly grounded — it
never saw the excerpt. It is recall, and recall that is right 60% of the time is worse than recall
that is obviously wrong, because nothing in the output marks which is which.

P03's failure is the same mechanism in a subtler register: given a summary that mentions the Nasdaq
Composite and the Nasdaq 100 loosely, the writer reconstructed the detail from memory and attached
the 100's weights and three-year gain to the Composite.

## Three fixes, and what each costs

**A — give the writer the excerpts.** Restores ENG-170's parity at this seam: the writer drafts from
the string the gate judges. Directly removes the mechanism. Costs prompt tokens — roughly 4× the
current article context, on every text generation. `MAX_MULTI_SOURCE_BODY_LENGTH` (24,000) already
bounds it on the judge side, so the ceiling is known.

**B — stop demanding a length the evidence cannot support.** Derive the target from available
material rather than the operator's request, or let the piece come in short. Cheap, but it fights an
explicit product promise ("honor the requested format exactly") and an operator expectation.

**C — soften rule 1 / harden rule 3.** Cheapest, and least likely to be sufficient on its own: the
model still has no material to be faithful *to*. Worth doing alongside A, not instead of it.

**Recommendation: A, measured.** It is the one that removes the cause rather than the pressure, it
re-applies a fix this codebase has already reasoned through once, and its effect is measurable with
the instrument that found the problem — re-run the ENG-273 harness and watch the refusal rate.

## What this does not establish

n = 4, one workspace, one content class, all four already selected for having been refused. This
explains the mechanism behind those four; it does not measure how often it fires. A larger sample
across live workspaces is still ENG-275's first scope item.
