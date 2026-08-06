# Does an enforcement annotation change anything? — measured

**Date:** 2026-08-06 · **Plan:** `docs/plans/2026-08-05-001-refactor-client-voice-identity-chain-plan.md` (A4, *Deferred to Follow-Up Work*)
**Harness:** `scripts/spike-enforcement-annotation.ts` · **Scorer:** the prior spike's, **imported not copied** (v2)
**Trials:** 150 paired fix calls on 30 pieces + 16 second-pass calls + 30 on a second article + 60 judge calls · **est. $2.57**
**Result: yes — but only when the annotation names the span AND the prompt forbids deleting anything. Build the loop, not the column.**

## The question

The prior spike ([`2026-08-05-projection-delivery-spike.md`](2026-08-05-projection-delivery-spike.md))
settled that **delivery** halves violations and closes none: not one of 120 generated pieces
satisfied all four of `xyz-2`'s machine-checkable constraints, even with the constraints delivered as
hard limits at the head of the writer's prompt. The plan's A4 named the deferred enforcement item as
the highest-value work remaining.

The product decision — enforcement **annotates**, it does not block — is already made. So detection
is not the question either; the prior spike's scorer already flags violations with their offsets.

The question is whether an annotation **changes anything**. The Problem Frame records the precedent:
the Editorial Guideline set sentence case, the anti-slop detector found five title-case headings
**with exact offsets**, and all five shipped. Three mechanisms knew the rule and none acted. ENG-126
then shipped detect-only — it flags and edits nothing. An annotation that lands in a column nobody
reads is the fourth mechanism that knows and does not act, and its measured effect on the artifact is
**exactly zero by construction**: an unread annotation leaves the piece byte-identical.

So this spike measures the one channel it can: an annotation read by a **model** that then revises.
It cannot measure a human reading one. That limit is load-bearing and appears again in *Limits*.

## Design

Pre-registered before any model call of this spike, to
`enforcement-annotation-prereg.md` in the (uncommitted) scratchpad —
sha256 `2364877f280192ac6284fe05601be4a88ad68e972e895fbac0eb0a2724797684`, written 2026-08-06T08:47:32
+0400. The prior spike's Limits section records that its own pre-registration was never committed and
had to be quoted from memory; this one is reproduced **verbatim** in the Appendix below, and the hash
is the check that the Appendix is the file.

**Corpus C1 (primary, n = 30).** The 30 **arm-C** pieces from the prior spike's raw trial records —
generated with the generic house-rules constant block, which is what plan `2026-08-05-001` now ships
as U6 (reduced). They are real generated pieces, they cost nothing, and they are the state
enforcement would actually operate on. Re-scored under scorer v2 at use: **6.77 violations per
piece, 0 of 30 clean**. (The prior spike's published table is scorer **v1**. Nothing here is compared
to it.)

Note the value mismatch, which is production's mismatch, not an artifact: arm C's block told the
writer 25 words / 5 sentences (house defaults); the scorer and every annotation here use the lens's
own **20 / 4**. That gap is why violations exist post-U6.

**Corpus C2 (replication, n = 10).** Ten fresh pieces on a *different* real article (`news`
`c47d8e71-…`, Apple price increases) generated with the byte-identical arm-C prompt.

**Arms — paired: every piece receives every arm.** Same fixer system prompt, same output contract
(`{"body": …}`), temperature 0.3, maxTokens 2048. Only the instruction block differs. Arms are
**interleaved within each piece** — the prior spike ran every trial of one arm before the next and
records "arm is confounded with batch" as a limit; that confound is removed here.

| Arm | Model | What the model is given |
|---|---|---|
| **F0 — blind revise** | Sonnet 4.5 | The piece. "Revise this piece for publication." No rules, no violations. |
| **F1 — rules only** | Sonnet 4.5 | The piece + the four constraints. No violation list. |
| **F2 — annotated** | Sonnet 4.5 | F1 + each violation: its rule, its measured value, the offending sentence **quoted verbatim**, and character offsets into the supplied body. |
| **F3 — annotated + preserve** | Sonnet 4.5 | F2 + "Change only the flagged spans. Every number, name, quotation and source attribution must survive. To shorten a long sentence, split it — never delete a clause. Leave every unflagged sentence exactly as it is." |
| **F4 — annotated @ Haiku** | Haiku 4.5 | Byte-identical prompt to F2. |

**Pass 2.** F3's output re-scored, re-annotated, and run through F3's prompt again.

**F0 is the arm that decides whether any of this is the annotation.** If a blind "revise this" moved
violations as much as an annotated one, the scorer would not be the mechanism — a second pass would be.

**Metrics.** Violations after (scorer v2, imported). Damage via the shipped
`factDiff` (`src/lib/content/fact-diff.ts`): dropped/invented figures, dropped/added capitalised
tokens, word delta. **Targeting**: the share of *violating* before-sentences surviving verbatim, and
the share of *non-violating* ones — together these separate a surgical repair from a wholesale
rewrite, and they are free. Plus anti-slop delta, bullet share (the scorer's known blind spot),
latency, and an estimated cost.

## Result

<!-- every table below is machine-generated from the raw trial JSON; no figure is transcribed by hand -->

### Table 1 — what a fix pass does (C1, n = 30, paired)

| Arm | violations after | sd | clean pieces | pieces made worse | mean word Δ |
|---|---|---|---|---|---|
| *(before — no fix pass)* | **6.77** | 1.45 | 0 / 30 | — | — |
| F0 — blind revise | **5.77** | 1.45 | 0 / 30 | 0 / 30 | −8.2% |
| F1 — rules only | **2.20** | 1.19 | 0 / 30 | 0 / 30 | −0.3% |
| F2 — annotated | **0.83** | 1.09 | **16 / 30** | 0 / 30 | −2.3% |
| F3 — annotated + preserve | **1.03** | 1.19 | **14 / 30** | 0 / 30 | +1.8% |
| F4 — annotated @ Haiku | **2.10** | 2.43 | 13 / 30 | 0 / 30 | **−15.5%** |

### Table 2 — paired contrasts

| Contrast | Δ | 95% CI | relative | t | p |
|---|---|---|---|---|---|
| **F2** − F1 · *the violation list itself* | −1.37 | [−1.95, −0.78] | −62% | −4.79 | <0.0001 |
| **F1** − F0 · *the rules restated* | −3.57 | [−4.24, −2.89] | −62% | −10.77 | <0.0001 |
| **F2** − F0 | −4.93 | [−5.58, −4.28] | −86% | −15.52 | <0.0001 |
| **F3** − F2 · *the preservation instruction* | +0.20 | [−0.17, +0.57] | +24% | 1.10 | 0.2807 |
| **F4** − F2 · *the cheap model* | +1.27 | [+0.35, +2.18] | +152% | 2.83 | 0.0083 |

Each arm against its own before-state (paired, n = 30):

| Arm | before → after | Δ | 95% CI | t | p |
|---|---|---|---|---|---|
| F0 — blind revise | 6.77 → 5.77 | −1.00 | [−1.10, −0.90] | −20.86 | <0.0001 |
| F1 — rules only | 6.77 → 2.20 | −4.57 | [−5.25, −3.88] | −13.65 | <0.0001 |
| F2 — annotated | 6.77 → 0.83 | −5.93 | [−6.58, −5.28] | −18.67 | <0.0001 |
| F3 — annotated + preserve | 6.77 → 1.03 | −5.73 | [−6.25, −5.22] | −22.63 | <0.0001 |
| F4 — annotated @ Haiku | 6.77 → 2.10 | −4.67 | [−5.63, −3.70] | −9.87 | <0.0001 |

Distribution of the per-piece change, not just the mean:

| Arm | delta histogram (after − before) |
|---|---|
| F0 | −2×1 −1×28 **0×1** |
| F1 | −7×6 −6×4 −5×5 −4×7 −3×5 −1×3 |
| F2 | −9×1 −8×6 −7×5 −6×7 −5×3 −4×5 −3×3 |
| F3 | −8×5 −7×2 −6×10 −5×7 −4×5 −3×1 |
| F4 | −9×1 −8×4 −7×4 −6×4 −5×2 −4×5 −3×3 −2×3 −1×2 **0×2** |

**No arm made the composite worse on any piece.** Three pieces were unmoved (one F0, two F4). That
is the *composite*; Table 5 shows a rule that reliably got worse.

### Table 3 — was the annotation acted on, or was the piece just rewritten?

| Arm | flagged sentences surviving verbatim | unflagged sentences surviving verbatim | reading |
|---|---|---|---|
| F0 — blind revise | 0.62 | 0.83 | touches things at random |
| F1 — rules only | 0.30 | 0.72 | knows the rule, not the location — rewrites broadly and still leaves 30% of the offenders |
| F2 — annotated | **0.00** | 0.83 | hits every flagged span, and moves ~1 unflagged sentence in 6 anyway |
| F3 — annotated + preserve | **0.00** | **1.00** | surgical: every flagged span replaced, **every** unflagged sentence preserved byte-for-byte |
| F4 — annotated @ Haiku | 0.00 | 0.26 | clears the flags by rewriting the whole piece |

F3's 1.00 is not a rounding of 0.99: **every one of the 30 pieces scored `cleanSurvival` exactly
1.000**, across ~20 unflagged sentences each. The offsets were real too — 0 of 200 flagged sentences
had an unresolvable offset, so every annotation carried a span the model could locate.

### Table 4 — damage

| Arm | any damage | dropped a figure | dropped a capitalised token | invented a figure | word Δ median | pieces losing ≥15% of words |
|---|---|---|---|---|---|---|
| F0 — blind revise | 30 / 30 | 30 / 30 | 13 / 30 | 0 / 30 | −8% | 0 / 30 |
| F1 — rules only | 14 / 30 | 1 / 30 | 14 / 30 | 0 / 30 | +0% | 0 / 30 |
| F2 — annotated | 11 / 30 | 4 / 30 | 10 / 30 | 0 / 30 | −1% | 1 / 30 |
| F3 — annotated + preserve | **1 / 30** | **0 / 30** | 1 / 30 | 0 / 30 | +2% | 0 / 30 |
| F4 — annotated @ Haiku | 26 / 30 | 8 / 30 | 26 / 30 | **4 / 30** | −16% | **17 / 30** |

**Do not read that first column as a fact-loss rate.** Every distinct token the check reported, so
the composite can be taken apart:

| Arm | figures dropped | capitalised tokens dropped |
|---|---|---|
| F0 | `100k`×30 | `Right`×13, `Analysts`×1 |
| F1 | `15`×1 | `Right`×10, `Responses`×4, `Washington`×1, `Whether`×1, `Markets`×1, `Changes`×1 |
| F2 | `100k`×3, `15`×1 | `Right`×9, `Analysts`×1, `Whether`×1 |
| F3 | — | `Whether`×1 |
| F4 | `100k`×5, `first`×2, `two`×2, `2008`×1 | `Right`×17, `Analysts`×11, `FOMC`×4, `Summary`×2, `Economic`×2, `Projections`×2, `Pull`×2, `International`×2, `Open`×1, `Committee`×1, `Reducing`×1, `Critics`×1, `Changes`×1, `Market`×1 |

Classifying those by hand — **this classification is the author's judgement, not the instrument's**:

- **`100k` is the newsletter CTA**, not a cited fact: every arm-C piece ends "join 100k+ subscribers
  reading our free newsletter". F0 deleted that CTA in **30 of 30** pieces; F2 in 3; F4 in 4; F1 and
  F3 in none. That is a real editorial regression — a blind revise silently strips the publication's
  call to action — but it is not source damage.
- **`Right`, `Analysts`, `Whether`, `Responses`, `Markets`, `Changes`, `Critics`, `Reducing`,
  `Pull`, `International`** are sentence-initial ordinary words. This is `fact-diff`'s own declared
  false-positive class (position-independent capitalised-token matching). Noise.
- **Genuine losses.** F1 dropped `Washington` once and the figure `15` once ("markets that have
  adapted to regular Fed signals over the past **15 years**"). F2 dropped that same `15` once.
  **F3 dropped nothing.** F4 dropped `FOMC` (4), `Summary` / `Economic` / `Projections` — the
  *Summary of Economic Projections*, the very artifact the story is about — and `Open` / `Committee` /
  `Market` from *Federal Open Market Committee*, plus the year `2008`; 8 distinct pieces are affected.

So on the sharp reading: **F3 = 0/30 pieces with a genuine loss; F2 = 1/30; F1 = 2/30; F4 = 8/30, including named
institutions.** Separately, the CTA was deleted in F0 30/30, F4 5/30, F2 3/30, F1 and F3 0/30.

Paired McNemar on the raw composite (exact, two-sided):

| Contrast | only left | only right | p |
|---|---|---|---|
| F3 vs F2 | 0 | 10 | **0.002** |
| F2 vs F1 | 3 | 6 | 0.51 |
| F2 vs F0 | 0 | 19 | <0.0001 |
| F4 vs F2 | 16 | 1 | 0.00027 |

### Table 5 — the fix creates a violation of a *different* rule

| Arm | long-sentence violations cleared to zero | pieces that **gained** a paragraph-length violation | mean paragraph violations before → after |
|---|---|---|---|
| F0 | 0 / 30 | 0 / 30 | 0.10 → 0.10 |
| F1 | 0 / 30 | 3 / 30 | 0.10 → 0.20 |
| F2 | **30 / 30** | **12 / 30** | 0.10 → 0.80 |
| F3 | 24 / 30 | **14 / 30** | 0.10 → 0.80 |
| F4 | 30 / 30 | 14 / 30 | 0.10 → **1.93** |

This is mechanical, not mysterious: splitting a 26-word sentence into two makes a four-sentence
paragraph a five-sentence one. Sentence length is **99%** of the before-violation mass (6.67 of 6.77
per piece), and the fix trades some of it for the rule next door. It is why one pass cannot reach
zero and why the loop has to re-score.

### Table 6 — cost

| Arm | model | median latency | est. cost per piece | est. cost per 1,000 pieces |
|---|---|---|---|---|
| F0 | `anthropic/claude-sonnet-4.5` | 5.2s | $0.0117 | $12 |
| F1 | `anthropic/claude-sonnet-4.5` | 6.6s | $0.0126 | $13 |
| F2 | `anthropic/claude-sonnet-4.5` | 6.6s | $0.0137 | $14 |
| F3 | `anthropic/claude-sonnet-4.5` | 6.5s | $0.0142 | $14 |
| F4 | `anthropic/claude-haiku-4.5` | 5.8s | $0.0042 | $4 |

Costs are **estimated** at chars/4 against published rates — `callOpenRouter` returns no usage block.
Latency is measured. A two-pass F3 loop is ≈ **$0.0214 per piece** (pass 2 only fires on the
16 of 30 pieces that still had a violation) and ≈ **9.4s** of added wall clock, amortised over all 30.

### Table 7 — pass 2

n = 30 (14 were already clean after pass 1 and are re-scored as no-ops rather than dropped —
excluding them would bias the mean toward the hardest pieces; 16 were actually re-fixed).

| | violations | clean pieces | made worse | damaged |
|---|---|---|---|---|
| after pass 1 (F3) | 1.03 | 14 / 30 | — | — |
| after pass 2 | **0.13** | **26 / 30** | 0 / 30 | **0 / 30** |

On the 16 pieces that still had a violation: 1.94 → 0.25, and 12 of 16 reached zero. Pass 2 dropped
no figure and no capitalised token at all, its `cleanSurvival` was again **1.00 on every piece**, and
its word delta was **−0.0%**. The four pieces still non-clean carry exactly one violation each (two
long sentences, two long paragraphs).

**6.77 → 1.03 → 0.13, and 0 → 14 → 26 clean pieces out of 30.**

### Table 8 — replication on a second article (C2, n = 10)

| Arm | before | after | clean | any damage | dropped a figure | unflagged sentences surviving | word Δ |
|---|---|---|---|---|---|---|---|
| F1 — rules only | 6.70 | **2.70** | 0 / 10 | 4 / 10 | 2 / 10 | 0.72 | −1.3% |
| F2 — annotated | 6.70 | **0.60** | 6 / 10 | 4 / 10 | 2 / 10 | 0.77 | −2.7% |
| F3 — annotated + preserve | 6.70 | **0.60** | 5 / 10 | **0 / 10** | **0 / 10** | **1.00** | +0.3% |

Every ordering from C1 reproduces on a different story in a different domain: annotated ≫ rules-only,
F3 damage-free and byte-preserving, F2 not.

### Table 9 — SECONDARY-J: claim coverage (one judge trial per pair — a **signal**, not a result)

`factDiff` sees figures and capitalised tokens. A deleted *qualitative* claim carrying neither is
invisible to it, which is why this judge exists. Gate: on a planted pair with a paragraph deleted it
found 4 omissions; on an identity pair it reported 0 omitted and 0 added.

| Arm | mean claims judged dropped | pieces with ≥1 | mean claims added |
|---|---|---|---|
| F0 — blind revise | 2.50 | 30 / 30 | 0.13 |
| F3 — annotated + preserve | 0.03 | 1 / 30 | 0.03 |

Paired, n = 30: F3 − F0 = **−2.47** claims [−2.79, −2.15], p < 0.0001.

**That headline overstates it, and the raw numbers must not be quoted alone.** Of F0's 75 omission
items, **69 are boilerplate** — the 🚨 lead emoji, the "What are your thoughts on this?" engagement
prompt, the newsletter CTA. Only 6 are substantive editorial claims, spread over **4 of 30** pieces
(e.g. *"Analysts emphasize that transparency has historically helped markets price risk
accurately"*). And F3's single flagged "omission" is a **false positive**: the judge reported the CTA
as dropped while its own `added` list contains the same CTA, reworded.

The honest reading: a blind revise reliably strips the publication's structural furniture and drops a
real editorial claim in ~1 piece in 7; the annotated+preserve fix drops **nothing**.

## What this means

**1. The annotation works, and — unlike the prior spike's derivation — its *content* is what works.**
The annotated fix pass took 6.77 → 0.83 and produced the first clean pieces this project has
measured: 16 of 30, against 0 of 120 in the prior spike. Critically, F2 beats F1 by 1.37 violations
(62%, p < 0.0001). F1 has the same four rules in the same words; the *only* thing F2 adds is the
enumerated list of which spans violate them. That list is worth more than half the remaining gap.
This is the mirror image of the prior spike's finding that a model cannot see whether a block was
*derived* — it can very much see *where* the violation is.

**2. A second pass alone does almost nothing.** F0 — the same model, same temperature, same output
contract, told only "revise this piece for publication" — moved violations by 1.00 (28 of 30 pieces
moved by exactly 1) and produced zero clean pieces. Any claim that "just running it again helps" is
refuted at t = −20.9. The rules are worth 3.57 on top of that, and the spans another 1.37.

**3. The preservation instruction is free on violations and decisive on safety.** F3 costs nothing
measurable against F2 (+0.20, CI [−0.17, +0.57], p = 0.28) and changes the damage profile completely:
0 vs 10 discordant pieces on McNemar (p = 0.002), 0 vs 4 pieces dropping a figure, and — the finding
that makes the mechanism legible — **`cleanSurvival` exactly 1.000 on all 30 pieces**. F3 is not
"rewriting more carefully"; it is performing an exact-span edit and leaving the rest of the piece
byte-identical. That is the difference between an enforcement pass and a regeneration.

**4. The cheap model is a false economy.** The identical annotation at Haiku 4.5 is *worse* on the
metric (+1.27, p = 0.008), median **−16% words**, 17 of 30 pieces losing ≥15% of their text, 4
inventing a figure, and it dropped `FOMC` and `Summary of Economic Projections` from a story about
Fed communication. It satisfies "≤20 words" by writing "Policy decisions carry significant economic
weight currently." The $10-per-1,000-pieces saving buys 8 of 30 pieces with a genuine
fact or name loss — against 0 of 30 for F3 — and prose nobody would ship.

**5. One pass cannot reach zero, by construction.** F2 cleared long sentences on 30 of 30 pieces —
and 12 of 30 *gained* a paragraph-length violation, because splitting sentences lengthens paragraphs.
The fix moves violations between rules. Only re-scoring catches it, and pass 2 does: 1.03 → 0.13,
26 of 30 clean, no damage, no word loss. Enforcement is a **loop**, not a pass.

**6. The instrument's headline damage number is mostly its own known noise, and saying so is the
result.** "F2 damaged 11 of 30" decomposes into one genuine dropped figure, three deleted CTAs, and
nine sentence-initial capitals that `fact-diff` documents as false positives. A reviewer who quoted
37% would have been wrong by an order of magnitude, and one who quoted F0's "30 of 30" would have
been describing a boilerplate deletion. The composite is a *screen*, not a rate.

## Recommendation

**Build the enforcement loop. Do not ship "annotate" as a column.**

The measured mechanism is `score → annotate → constrained rewrite → re-score`, and every element of
that chain is carrying weight:

| Element | What dropping it costs | Evidence |
|---|---|---|
| the rewrite pass at all | nothing is fixed; an unread annotation is a byte-identical piece | arithmetic |
| the rules in the prompt | +3.57 violations | F1 − F0, p < 0.0001 |
| the **enumerated spans** | +1.37 violations | F2 − F1, p < 0.0001 |
| the **preservation instruction** | 10 more damaged pieces per 30; unflagged text stops surviving | McNemar p = 0.002; `cleanSurvival` 1.00 → 0.83 |
| the **re-score and second pass** | 12 fewer clean pieces per 30 | Table 7 |
| the frontier model | +1.27 violations, and 8 of 30 pieces with a genuine loss against F3's 0 | F4 − F2, p = 0.008 |

Concretely: **F3's prompt, run at most twice, on Sonnet 4.5, with `factDiff` on the fix output as a
backstop.** It costs ≈ $0.021 and ≈ 9.4s per piece — about 11% of the $0.20 story cost. Keep the
`factDiff` gate even though F3 measured 0/30: it is free, it caught F2's real `15`-year loss, and it
is the only thing standing between a model-behaviour regression and a published piece with a fact
moved.

**The word "annotate" has to mean the loop, not the record.** The product decision to annotate rather
than block is right, and this spike supports it — but the Problem Frame's precedent is five
violations flagged with exact offsets that all shipped. Nothing here measures a human acting on an
annotation, and the only evidence available on that channel is 0 for 5. If the annotation is written
to `content_outputs` and surfaced in a panel, its measured effect on the artifact is **zero**, and
this document should not be cited as support for it.

**What the pre-registered decision rule actually fired.** All four clauses, applied literally, with no
override (contrast the prior spike, which had to override its own rule):

| Rule | Threshold | Measured | Fires |
|---|---|---|---|
| 1 — does an annotated pass work? | fail if `mF2 ≥ 0.5 × B` = 3.38 | 0.83 | **works** |
| 2a — does the annotation's content matter? | inert if `mF2` within 20% of `mF1` | 62% below | **content matters** |
| 2b — do the rules matter? | inert if `mF1` within 20% of `mF0` | 62% below | **rules matter** |
| 3 — safe unattended? | not shippable if `D2 > 0.20` | `D2` = 11/30 = 37% | **must be gated → F3** |
| 4 — does it converge? | viable if pass 2 ≤ 0.5 mean **and** ≥ 50% clean | 0.13 and 87% | **iterate-to-clean viable** |

Rule 3 is the one worth pausing on. It fired on the *raw composite*, which the decomposition above
shows is mostly instrument noise — and it still pointed at exactly the right answer, because the
pre-registration named F3's preservation framing as one of the permitted gates. A rule that reaches
the right decision through an over-eager instrument is luck, not method; what makes it defensible
here is that F3 was measured, not assumed.

## Limits — read these before acting

- **The human channel is unmeasured and this document cannot speak to it.** Everything here is a
  model reading an annotation. The available evidence on a human reading one is the Problem Frame's
  five-for-five.
- **One client's lens, one writer model, two articles.** C1 is 30 samples of one story; C2 is 10 of
  another. Every ordering replicated across the two, which is real but is not generalisation to other
  clients or other constraint sets.
- **Effectively a one-constraint experiment, again.** Sentence length is 99% of the before-violation
  mass. Body questions and exclamations sat at zero before *and* after in every arm — floor effects,
  not compliance wins. Paragraph length only became visible *because* the fix created it.
- **The scorer that judges the fix is the scorer that wrote the annotation.** That is not circular for
  the question asked — does the annotation reduce measured violations — but it does mean "compliance"
  here is compliance with this scorer's sentence splitter and word counter, not with a human's notion
  of a 20-word sentence. The annotation hands the model the measured value, which lets it calibrate to
  the scorer. In production that is the point; in a measurement it is worth naming.
- **`factDiff` bounds the meaning claim.** It sees figures and capitalised tokens. The classification
  of its output into "genuine" and "noise" in Table 4 is **the author's**, made by reading each token
  in context; a different reader could classify `Washington` or `2008` differently. The judge exists
  to cover what `factDiff` cannot see, and it is one trial per pair — this repo has a recorded case of
  a judge disagreeing with itself at temperature 0, so Table 9 is a signal and its raw means are
  misleading without the boilerplate decomposition beneath them.
- **Voice fidelity is not measured.** F3 preserves every unflagged sentence byte-for-byte, which
  bounds how much of the piece can drift — but the flagged sentences *are* rewritten, and on these
  pieces that is ~6 sentences of ~26, usually including the lead. Whether the split version still
  sounds like the client is exactly what nothing in this repository measures.
- **No third pass was run.** Four of 30 pieces remain at one violation after pass 2. Whether a third
  pass closes them, oscillates, or starts damaging is unmeasured, and the loop should have a hard
  iteration cap rather than "repeat until clean".
- **Cost is estimated, not metered** (chars/4 at published rates), and excludes the scoring pass,
  retries and any orchestration.
- **The corpus is the prior spike's abbreviated-prompt output** — three arm-invariant blocks were
  omitted from the writer prompt that produced it. Absolute before-rates are that prompt's.
- **Scorer v2's known unfixed defect did not fire here.** An all-bullet block scores nothing, so a fix
  that shifted prose toward bullets would look like compliance; bullet share was recorded per piece
  and the mean delta is **exactly 0.000 in every arm**. That is a clean result on this corpus and not
  a general guarantee.
- **Anti-slop moved with word count, not with quality.** Instances per 1,000 words: F3 9.7 → 9.1,
  F0 → 7.8, F4 → 5.3. F4 "improves" most because it deletes most. Do not read the slop delta as a
  quality signal.
- **The prior spike's numbers are scorer v1 and this spike's are v2.** The same 30 arm-C pieces score
  5.77 under v1 and 6.77 under v2. Nothing in this document is compared across that boundary. (The
  coincidence that F0's *after* mean is also 5.77 is exactly that.)

## The instrument, and why a zero here means something

The prior spike's recorded failure is the one to design against: its scorer read the wrong field and
reported a clean zero for every arm, which is indistinguishable from success.

**The scorer is imported, not copied.** `scoreViolations`, `extractProse` and `assertLooksLikeProse`
come from `scripts/spike-projection-delivery.ts` at runtime, so this spike cannot drift from the
instrument that produced the prior result. (That module has a bare CLI dispatch at the bottom, so the
import blanks `process.argv` first — otherwise importing it during a `run` would start *its* `run`,
which makes model calls.)

**The span finder is a local mirror, and it is proved against the import on every piece.** An
annotation must quote the offending sentence and give offsets, and the prior harness exports neither
its splitter nor its paragraphiser. So `mirrorScore` reproduces them, and `assertMirrorAgrees`
compares **all five** counts against the imported scorer on **every piece scored** — before-texts and
after-texts alike. A mismatch aborts the run rather than annotating spans the real scorer never
flagged. It never fired across 150 + 30 + 16 calls.

**Gates run before the result was believed:** the inherited 41-check scorer gate, this harness's
34-check gate, the premise check (before-mean > 0 — it was 6.77), `assertLooksLikeProse` on every
extraction, an `unchanged` counter (0 across all arms), and a completeness check (150/150, 0 failures).

**Non-vacuity is established by mutation, not by the gate being green.** Each of these turns it red:
`sourceDamage` forced false; `flaggedSurvival` or `cleanSurvival` forced constant; `delta` forced 0;
`unchanged` forced true; `clean` forced false; `invented` forced false; `assertMirrorAgrees` made a
no-op; `spanOf` returning null (no offsets) or a wrong span; `tTestP` made constant; `bulletShare`
made constant; the F1 prompt given the violation list; the F0 prompt given the constraints; the F3
prompt stripped of its preservation block; the Haiku arm given a different prompt.

Four of those mutations survived an earlier revision of the gate and are the reason it has 34 checks
rather than 30. `delta: 0` and `unchanged: true` both **passed** the identity check — which asserts
delta 0 and unchanged true — so the primary metric could have been a constant while the gate stayed
green; `clean: false` passed a check that only asserted `afterTotal === 0`; and `invented: false`
passed while the underlying `factDiff` check still went green. Each now has a check asserting the
opposite direction on a changed pair.

**Known gaps, stated rather than papered over.** The gate does not pin the *magnitude* of
`flaggedSurvival` between 0 and 1 (only the three corner cases), it does not pin `slopPer1000`, and
`offsetsUnresolved` is recorded but nothing asserts a non-zero value is possible in a real piece — it
happened to be 0 for all 200 flagged sentences here. Mutation coverage is evidence of non-vacuity,
never of completeness.

## Reproducing

```bash
npx tsx scripts/spike-enforcement-annotation.ts selftest      # 34 checks, no environment needed
npx tsx scripts/spike-projection-delivery.ts selftest         # the inherited scorer, 41 checks

export SPIKE2_DATA_DIR=/some/dir     # must hold the prior spike's spike-results{,-run2,-run3}.json,
                                     # live-lens-docs.json and spike-article{,-2}.json
npx tsx scripts/spike-enforcement-annotation.ts corpus        # C1: 30 arm-C pieces, premise gate
npx tsx scripts/spike-enforcement-annotation.ts run           # 150 paired fix calls (resumable)
npx tsx scripts/spike-enforcement-annotation.ts pass2
npx tsx scripts/spike-enforcement-annotation.ts gen2 10       # C2 on the second article
npx tsx scripts/spike-enforcement-annotation.ts run-c2 F1_rules F2_annotated F3_annotated_preserve
npx tsx scripts/spike-enforcement-annotation.ts judge         # SECONDARY-J, with its own gate
npx tsx scripts/spike-enforcement-annotation.ts report
```

`selftest` needs no environment. Every other command needs `SPIKE2_DATA_DIR`; the inputs there are
production client content and are deliberately not committed, as in the prior spike. `run` is
resumable — it skips any (piece, arm) already recorded — and it interleaves arms within each piece,
so a partial run is still balanced. Model calls are pinned to `anthropic/claude-sonnet-4.5` and
`anthropic/claude-haiku-4.5`; the writer's default is never taken.

Estimated spend for the full sequence: **$2.57** (main run $1.69, C2 fixes $0.36, pass 2 $0.22,
judge $0.30 — plus ≈ $0.21 to generate C2, which the harness does not meter). The pre-registered
ceiling was $4.50; nothing was dropped.

---

## Appendix — the pre-registration, verbatim

Written before any model call of this spike; sha256
`2364877f280192ac6284fe05601be4a88ad68e972e895fbac0eb0a2724797684`.

> # Enforcement-annotation spike — pre-registration
>
> Written **before any model call of this spike**. Fixed at this content; if anything below changes
> after the first fix-pass call runs, the run is void and restarts. The sha256 of this file is recorded
> in the analysis document, and the document reproduces it verbatim as an appendix.
>
> ## Question
>
> The product decision is made: enforcement **annotates** a piece, it does not block it. The prior
> spike (`docs/analysis/2026-08-05-projection-delivery-spike.md`) established that delivery halves
> violations and closes none of them — 0 of 120 pieces satisfied all four of `xyz-2`'s
> machine-checkable constraints. Detection is solved: that spike's scorer already flags violations with
> their offsets.
>
> So the open question is not detection. It is:
>
> **Does an annotation change anything?**
>
> The Problem Frame records the precedent this spike exists to test against: the Editorial Guideline
> set sentence case, the anti-slop detector found five title-case headings **with exact offsets**, and
> all five shipped. Three mechanisms knew the rule and none acted. ENG-126 then shipped detect-only —
> it flags and edits nothing. An annotation that lands in a column nobody reads would be the fourth
> mechanism that knows and does not act.
>
> This spike measures the one channel it can measure: an annotation read by a **model** that then
> revises. It cannot measure a human operator reading one. That distinction is stated again under
> Scope and is not a footnote.
>
> ## Corpus
>
> **C1 — primary, n = 30.** The 30 arm-C pieces from the prior spike's raw trial records
> (`spike-results.json` C=10, `spike-results-run2.json` C=10, `spike-results-run3.json` C=10). Arm C is
> the piece generated with the generic house-rules constant block — the state plan
> `2026-08-05-001` now ships as U6 (reduced). They are real generated pieces, they are free, and they
> are the state enforcement would actually operate on.
>
> They are **re-scored under scorer v2** before use. The prior spike's published table is scorer v1 and
> is not comparable; no number in this spike is compared to a number in that one.
>
> Note the value mismatch, which is production's mismatch and not an artifact: arm C's block told the
> writer 25 words / 5 sentences (house defaults); the scorer, and every annotation this spike
> generates, uses the lens's own 20 / 4. That gap is exactly why violations exist post-U6.
>
> **C2 — generalization, n = 10, OPTIONAL.** Ten fresh pieces on a *second* real article
> (`news.deep_research_article`, "Apple Announces Price Increases for iPhone, Mac, and iPad Amid
> AI-Driven Chip Shortage", `c47d8e71-d2b1-a032-36a6-ac5fc8a831dd`), generated with the byte-identical
> arm-C prompt. Runs only if the estimated spend ceiling below permits. Two fix arms only (F2, F3).
>
> ## Fix arms — paired: every piece in C1 receives every arm
>
> Shared across all arms: same fixer system prompt, same output contract (`{"body": "..."}`),
> temperature **0.3** (this is a repair task, not a generation task), maxTokens 2048, one call per
> piece per arm. Only the user prompt's instruction block differs.
>
> | Arm | Model | What the model is given |
> |---|---|---|
> | **F0 BLIND** | Sonnet 4.5 | The piece. "Revise this piece for publication." No rules, no violations. |
> | **F1 RULES** | Sonnet 4.5 | The piece + the four constraints (20 / 4 + both carve-outs). No violation list. |
> | **F2 ANNOTATED** | Sonnet 4.5 | F1 + the enumerated violations: rule, measured value, the offending sentence quoted **verbatim**, and character offsets into the supplied body. |
> | **F3 ANNOTATED+PRESERVE** | Sonnet 4.5 | F2 + an explicit preservation instruction: change only the flagged spans; every number, name, quotation and attribution must survive; split a long sentence, never delete a clause. |
> | **F4 ANNOTATED@HAIKU** | Haiku 4.5 | Byte-identical prompt to F2. Answers what a fix pass costs at the cheap tier. |
>
> **P2 — second pass.** F3's output is re-scored, re-annotated, and run through F3's prompt again.
> Answers whether iteration converges to zero or asymptotes.
>
> F0 is the control that decides whether *any* of this is the annotation. If a blind "revise this"
> moves violations as much as an annotated one does, the scorer is not the mechanism — a second pass is.
>
> ## Metrics
>
> Per piece, per arm. All deterministic unless marked.
>
> **Primary — did it fix?**
> 1. `violationsAfter` — scorer v2 `total`, and the four per-rule counts.
> 2. `delta` = after − before. Reported as a **distribution**, not only a mean.
> 3. `clean` — after `total === 0`.
> 4. `worse` — after > before. Counted and listed.
>
> **Primary — did it damage?** via the shipped `factDiff` (`src/lib/content/fact-diff.ts`):
> 5. `droppedNumbers`, `inventedNumbers`, `droppedEntities`, `addedEntities`, `wordDeltaPct`.
> 6. `sourceDamage` = `droppedNumbers.length > 0 || droppedEntities.length > 0`. This is the
>    operationalisation of "a rewrite that fixes sentence length by deleting a clause containing a
>    cited fact". `inventedNumbers` is reported separately — it is the fabrication direction.
>
> **Mechanism — was the annotation acted on, or was the piece just rewritten?**
> 7. `flaggedSurvival` — share of *violating* sentences from the before-text that appear **verbatim**
>    in the after-text.
> 8. `cleanSurvival` — share of *non-violating* sentences from the before-text that appear verbatim in
>    the after-text.
>
>    Both near 0 = wholesale rewrite; the annotation's content is not what acted. `flaggedSurvival` near
>    0 with `cleanSurvival` high = surgical repair keyed on the annotation. This is the sharpest
>    available test of whether the annotation carries information, and it is free.
>
> **Secondary.**
> 9. Slop delta — `scanText` instances per 1,000 words, after minus before.
> 10. Cost — wall-clock latency per call; prompt/completion tokens **estimated** at chars/4 (the
>     OpenRouter helper returns no usage block) and priced at published rates. Labelled an estimate
>     everywhere it appears.
>
> **SECONDARY-J — claim coverage, exploratory, conditional on budget.** An LLM judge over F0's and
> F3's outputs (n = 30 each, Sonnet 4.5, one trial per pair) asked whether any material claim in the
> before-text is absent from the after-text. It exists because `factDiff` sees numbers and capitalised
> tokens only: a deleted qualitative claim carrying neither is invisible to it. **One trial per pair is
> not a result** — this repo has a recorded case of a judge disagreeing with itself at temperature 0 —
> so it is reported as a signal, never as a measurement, and it is gated by the planted-omission check
> below. If it is not run, that is reported too.
>
> ## Non-vacuity gates — all must pass or the result is void
>
> The prior spike's recorded defect is the one to avoid: its scorer read the wrong field and reported a
> clean zero for every arm, which is indistinguishable from success. Every gate below exists to make a
> zero mean something.
>
> 1. **The inherited scorer.** `spike-projection-delivery.ts selftest` (41 checks) green. The scorer is
>    **imported**, never copied, so it cannot drift from the instrument the prior result used.
> 2. **The new instruments, on planted mutations** (`selftest` of this harness):
>    - `factDiff` reports a planted dropped number, a planted invented number, and nothing on identity.
>    - `flaggedSurvival` / `cleanSurvival` = 1.0 / 1.0 on identity; 0.0 / 0.0 on a wholesale rewrite;
>      0.0 / 1.0 on a surgical repair that replaced only the flagged sentences.
>    - `worse` is true when after has more violations than before.
>    - **The identity guard**: running the whole per-piece analysis with `after === before` must report
>      delta 0, no damage, both survivals 1.0. This is the direct guard against the prior spike's
>      defect — analysing the wrong string.
> 3. **The premise.** Mean `violationsBefore` over C1 must be **> 0**. If the corpus is already clean
>    there is nothing for an annotation to fix and the honest answer is "inconclusive on this corpus".
> 4. **Every after-text is prose.** `assertLooksLikeProse` on every extraction. A model that returns
>    the piece byte-identical is recorded as `unchanged` and counted as such — never silently scored as
>    a fix.
> 5. **Denominator is part of the result.** Any arm that scores fewer pieces than requested makes the
>    run INCOMPLETE and its means unquotable.
>
> ## Decision rule — fixed now
>
> Let `B` = mean violations before over C1; `mF0…mF4` = mean violations after per arm; `D2`, `D3` =
> share of pieces with `sourceDamage` in F2, F3.
>
> 1. **Does an annotated fix pass work at all?**
>    If `mF2 ≥ 0.5 × B` — the annotated pass does not even halve what delivery already halved — then
>    **annotate-and-revise does not close the gap either.** Recommend against building it and say so:
>    enforcement needs a different mechanism.
>
> 2. **Does the annotation's CONTENT matter?**
>    - If `mF2` is within **20%** of `mF1`, the enumerated violations buy nothing over restating the
>      rules. **Recommend the cheaper mechanism** (a rules-only revision pass) and record that the
>      scorer is not needed to trigger it.
>    - If additionally `mF1` is within 20% of `mF0`, even the rules are inert and *any* second pass is
>      doing the work. That is the strongest possible negative on annotation-as-mechanism.
>
> 3. **Is it safe to run unattended?**
>    - `D2 > 0.20` (more than one fixed piece in five drops a number or a named entity) → an unattended
>      fix pass is **not shippable**. The recommendation must be gated: F3's preservation framing, a
>      `factDiff` gate on the fix output, or human review.
>    - `D2 ≤ 0.05` → unattended is defensible on this evidence.
>    - Between the two → shippable only behind a gate, and say which.
>
> 4. **Does it converge?**
>    P2 reaching `mean ≤ 0.5` **and** `clean ≥ 50%` → iterate-to-clean is viable. Otherwise report the
>    asymptote and treat "violations go to zero" as disproved for this loop.
>
> Every arm comparison is **paired** (within-piece difference, paired t, 95% CI, n = 30). The 20% rules
> above are the decision; the CI is the honesty check and is reported whether or not it agrees. A
> comparison whose CI spans the 20% boundary is reported as **inconclusive**, not resolved in the
> direction of the point estimate.
>
> ## Spend ceiling
>
> Estimated ceiling **$4.50**. The harness prints running estimated spend. Drop order if approached:
> (1) C2 generalization set, (2) SECONDARY-J. Whatever is dropped is reported as dropped.
>
> ## Scope — what this cannot answer
>
> - **The human channel.** This measures a *model* reading an annotation. Whether an operator reads one
>   and acts is not measurable here, and the only evidence available on it is negative: five flagged
>   title-case headings, with offsets, all shipped.
> - **One client's lens** (`xyz-2`), **one writer model**, one or two articles. C1 is 30 samples of one
>   story.
> - **Four mechanical constraints only.** Nothing here measures voice fidelity, and the prior spike
>   found sentence length is ~95% of all violations — so this is again effectively a one-constraint
>   experiment.
> - **`factDiff`'s reach bounds the meaning claim.** It sees numbers and capitalised tokens. A deleted
>   qualitative claim carrying neither is invisible to it, which is the whole reason SECONDARY-J is
>   listed — and SECONDARY-J is one trial per pair and is therefore a signal, not a measurement.
> - **C1's provenance.** Those pieces came from the prior spike's *abbreviated* writer prompt (three
>   arm-invariant blocks omitted). Absolute before-rates are that prompt's, not the deployed one's.
> - **Scorer v2 carries a known unfixed defect** (an all-bullet block scores nothing). A fix pass that
>   shifts prose toward bullets would look like compliance. Bullet share before and after is therefore
>   recorded per piece and reported.
