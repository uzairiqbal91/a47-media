# Does delivering the lens's constraints as a structured projection work? — measured

**Date:** 2026-08-05 · **Plan:** `docs/plans/2026-08-05-001-refactor-client-voice-identity-chain-plan.md` (U4, U5)
**Harness:** `scripts/spike-projection-delivery.ts` (**scorer v1** — see *Instrument defects found after
the run*; the committed harness is v2 and will not reproduce these numbers) · **Trials:** 120
**Result: cut U4 and U5 as specified.**

## The question

U4 and U5 build a lifecycle: the synthesiser emits a structured projection of the lens's
machine-checkable constraints, every lens save regenerates it, staleness is marked and retried, and
three defences keep it from drifting from its prose (KTD1, KTD6, R7). All of it exists so the writer
receives those constraints as structured data at the head of its prompt.

The plan's own Deferred section says nothing validates finished output against them. So delivery is
the entire mechanism, and the question is whether delivery changes anything.

## Design

Pre-registered before any model call. One client (`xyz-2`), one real source article, temperature 0.7,
`anthropic/claude-sonnet-4.5`. Arms differ **only** in the block inserted at the head of the
`## CREATOR LENS` section.

The writer prompt is the production free-form-text system prompt (`GENERATE_FREEFORM_TEXT`) with an
**abbreviated** user prompt: it reproduces `pipeline.ts`'s free-form-text branch minus three blocks
that branch also injects — `## SELECTED ANGLE`, the `## NARRATIVE OUTLINE` storyboard block, and
`brandContext`. Those three are identical across arms, so every between-arm Δ in this document is
unaffected. The **absolute** rates (7.60, 3.97, "0 of 120") are rates for this abbreviated prompt and
are not measurements of the deployed one.

Constraints scored are the ones `xyz-2`'s approved lens actually states, not a generic list:
sentences ≤ 20 words, paragraphs ≤ 4 sentences, no rhetorical questions in body, no exclamation
points in body. The scorer honours the lens's own carve-outs (closing engagement prompt; headlines).

| Arm | Heading | Values | Exemption wording | Pre-registered |
|---|---|---|---|---|
| A | *(no block)* | — | — | yes |
| B | "derived from this lens" | 20 / 4 | lens's own vocabulary | yes |
| C | "applies to every publication" | 25 / 5 | generic | yes |
| D | "applies to every publication" | **20 / 4** | generic | no |
| E | **"derived from this lens"** | 20 / 4 | **generic** | no |

## Result

All figures below are **scorer v1**. Four scoring defects were found after the run — three fixed, one
still present in v2; the absolute
counts are wrong and the Δ are probably-but-not-provably intact. See *Instrument defects found after
the run* before quoting any single number.

| Arm | n | Violations per piece | sd | Clean pieces |
|---|---|---|---|---|
| A — control | 20 | **7.60** | 1.76 | 0 |
| B — derived projection | 30 | **3.97** | 1.99 | 0 |
| E — derived heading, generic body | 20 | **4.25** | 1.89 | 0 |
| D — generic heading, correct values | 20 | **5.65** | 1.73 | 0 |
| C — generic heading, loose values | 30 | **5.77** | 1.45 | 0 |

Decomposing the 3.63-violation gap between control and the full derived projection:

| Step | Δ | Share | 95% CI | Significant |
|---|---|---|---|---|
| A → C · a structured block exists at all | −1.83 | 50% | [−2.75, −0.91] | yes (t=4.01, p=0.0002) |
| C → D · per-client **values** instead of house defaults | −0.12 | 3% | [−1.03, +0.79] | **no** (t=0.27, p=0.79) |
| D → E · the **heading line** (section label *and* derivation claim) | −1.40 | 39% | [−2.56, −0.24] | yes (t=2.44, p=0.019) |
| E → B · exemptions in the client's **own vocabulary** | −0.28 | 8% | [−1.41, +0.85] | **no** (t=0.50, p=0.62) |

The four t above are pooled two-sample on sample standard deviations; Welch agrees to the second
decimal except A → C (3.86) and C → D (0.26). (The A → B headline t below is pooled 6.61, Welch 6.78.) The four Δ telescope to the 3.63 A → B gap **by construction** — that sum is arithmetic,
not a consistency check, and must not be cited as one.

**Read the D → E row narrowly.** Arm D's heading is `HOUSE STYLE CONSTRAINTS (apply to every
publication — these are hard limits)`; arm E's is `STRUCTURED CONSTRAINTS (derived from this lens —
these are hard limits)`. Two things change at once — the section label and the derivation claim — and
note that it is **D**, not E, that contains the words "every publication". So this step measures "the
heading line", and the one wording it definitely contains is a **claim of derivation**. No arm tested
a heading that asserts the limits bind this publication *without* also claiming derivation.

## What this means

**1. Delivery works, and the lens prose does not.** Control fell 7.60 → 3.97 (t=6.6, p<0.0001). This
is not a case of the writer never being told: `xyz-2`'s Tone & Style section says "Sentences are
short and direct, typically 10-20 words" and "No paragraph exceeds four sentences", and after
PR #511 arm A received that document **in full**. It still violated 7.6 times per piece. Prose
delivery of a constraint is not delivery of a constraint.

**2. The two things U4/U5 exist to produce measured ~11% of the gain, neither significant — but the
study is not powered to call them zero.** Per-client values bought nothing measurable: D carries B's
exact numbers with generic framing and is indistinguishable from C, which carries *looser* numbers
(5.65 vs 5.77). Per-client exemption vocabulary bought 0.28 (n.s.). **Both nulls are wide.** At these
sample sizes the smallest effect this design could reliably detect (80% power, α=0.05) is ~1.3
violations for C → D and ~1.6 for E → B, and the confidence intervals above admit effects up to ~1.0
and ~1.4 respectively — as much as ~39% of the whole gap. So the honest statement is *"no detectable
per-client benefit at n≈20–30, and an effect worth building for is not ruled out"*, not *"the
derivation is inert"*. The decision below is a cost-benefit call under that uncertainty, not a
measurement of zero.

**3. A model cannot see whether text was derived.** It sees the block. Once D showed the values were
undetectable, "derivation" had no remaining causal channel except wording — and E confirms a heading
reproduces it. Anything a derived projection can say to the writer, a constant can say.

**But note the sting in that.** The one wording E is known to carry is the phrase *"derived from this
lens"*. A constant block can print that sentence, and the model will respond to it — but printing it
would be a claim the artifact does not satisfy. The measured 39% is therefore available only to a
block that either really is derived, or lies. That tension is not resolved by this spike; see the
Recommendation.

**4. Nothing achieved compliance — read this as "no piece came close", not as an exact count** (it is
a scorer-v1 figure). Not one piece in any arm satisfied all four
constraints; the best arm still averaged 3.97 violations. Delivery halves the problem. The plan
already knew what closes it and deferred it: validating finished output against the constraints.

## Recommendation

**Cut U4 and U5 as specified.** Ship instead a constant constraints block at the head of the lens
section of the writer prompt — roughly ten lines, honestly framed as binding for the publication,
carrying house-default values. That drops the synthesiser change, the projection payload, the
regeneration-on-save lifecycle, the staleness marker, the retry UI, and the three drift defences.
U6's "projection first, prose below" collapses into it.

**What that block is actually worth: about half the gap, not 89%.** The honest block — generic
heading, house-default values, no derivation claim — is closest to the arms that were actually
measured with a generic heading:

| Closest measured arm | Δ vs control | Share of the A → B gap | 95% CI on the share | Significance |
|---|---|---|---|---|
| A → C (generic heading, house-default 25/5) | −1.83 | **50%** | 25% – 76% | t=4.01, p=0.0002 |

Arm C is the only honest comparator, and the interval is wide. Do not quote "50%" without it. The
share interval divides the Δ interval by the point-estimate gap, treating 3.63 as fixed when it is
itself estimated and correlated with the numerator through arm A — a proper ratio interval is wider
still, so 25–76% is the optimistic reading.

Arm D (generic heading, *per-client* 20/4) scored −1.95 / 54%, and an earlier revision of this
document quoted "~50–54%" as a range. That was wrong twice over. D carries the per-client values this
recommendation forbids, and D was handed **the exact thresholds the scorer measures against** — the
same teach-to-the-test confound the Limits section names as the reason B-vs-C could not be trusted.
The width of that range is also just the C → D step, which this document reports as −0.12, p=0.79,
i.e. not a detectable difference. A null cannot be the upper bound of a range.

The earlier draft of this document credited the recommendation with ~89%, by adding the A → C step
(50%) to the D → E heading step (39%). **That addition is not available to this recommendation.** The
39% was produced by arm E's heading, whose text is "derived from this lens" — exactly the wording the
next paragraph forbids. No arm ever tested the heading this recommendation actually mandates, so its
value is bounded below by arm C's 50% (95% CI 25–76%) and is unmeasured above that.

**Frame it honestly, and accept the cost of doing so.** A hardcoded block must carry limits that
genuinely bind — house defaults the publication is held to — rather than claiming a derivation that
did not happen. Note this is a real trade, not a free one: the derivation claim is the one heading
wording measured to buy 1.40 violations, and refusing to fake it gives that up.

**The open question this spike does not answer.** If a *truthful* "derived from this lens" heading is
worth ~1.40 violations, that is an argument for the projection U4 would build — the very unit being
cut. What the spike does establish is narrower and still decisive for U4/U5 as scoped: the per-client
**values** showed no detectable benefit (C → D, 3%, n.s.), and U4/U5's entire machinery exists to keep those values
fresh. A one-line honest attribution does not need a synthesiser, a payload, a regeneration
lifecycle, a staleness marker, or three drift defences. Before building any of that, run the missing
arm. And name it honestly: a block carrying **the client's own values** under a heading that
truthfully says they come from this publication's approved lens *is a projection* — a scoped-down U4.
A generic-values block cannot truthfully claim to attribute anything to a lens that says something
different, so "truthful attribution" and "house defaults" cannot both hold. Such a block would also
inherit the staleness question U5 existed to answer, though the cheapest defence is regenerate-or-omit
rather than the full lifecycle. That is the experiment; it is not free, and this spike did not run
it.

**The remaining value is in enforcement, not delivery.** That is the plan's deferred item and, on
this evidence, the only thing that would move violations to zero.

## Limits — read these before acting

- **Effectively a one-constraint experiment.** Sentence length is ~95% of all violations recorded.
  Paragraph length, body questions and exclamations sat near zero in *every* arm including the
  control — floor effects, not compliance wins. A constraint the control already satisfies cannot
  show an effect.
- **Arms D and E were not pre-registered.** They were added after run 1 to break a confound (B was
  given the exact thresholds it is scored against). Their p-values carry no multiple-comparison
  protection. They are a mechanistic decomposition, not a re-slice hunting for significance — but
  the pre-registered rule, applied literally to arms A/B/C alone, fires "build U4/U5 as planned".
  **That rule is being overridden deliberately**, because D and E show the contrast it rested on
  (B beats C) conflated framing with values, and the values were the half with no detectable effect.
- **The two nulls are underpowered, not zero.** Smallest reliably detectable effect at these sample
  sizes is ~1.3 (C → D) and ~1.6 (E → B) violations; the CIs admit up to ~1.0 and ~1.4. Read "no
  detectable benefit", never "inert".
- **The recommended heading was never tested.** Every measured heading either says "apply to every
  publication" (C, D) or "derived from this lens" (B, E). A truthful "these bind this publication's
  approved lens" heading is an untested fifth wording. This is why the Recommendation claims ~50%
  (CI 25–76%)
  and not the ~89% an earlier draft of this document claimed.
- **The prompt is abbreviated** — see Design. Between-arm Δ unaffected; absolute rates are not the
  deployed prompt's.
- **Arm is confounded with batch.** `run()` completes every trial of one arm before starting the
  next, and D/E were run in a later session than A/B/C. Provider-side drift between sessions is not
  separable from the D → E and E → B contrasts. The published run also did not pin a model — it took
  `callOpenRouter`'s default, which was `anthropic/claude-sonnet-4.5` on the day. The harness now
  pins it explicitly.
- **Unequal n came from `SPIKE_ARMS`, not from a single invocation.** `run(n)` requests the same n for
  every arm it runs; the 20/30/20/20/30 split is the result of several invocations filtered by that
  env var, merged by hand. The raw per-trial JSON stays out of the repo (production client content),
  so neither the merge nor the per-constraint "~95% sentence length" split can be reproduced from
  this repository. Both are reported on the author's record.
- **The pre-registration file is not committed** — it lives in the untracked `scratchpad/`. The rule
  it fixed is quoted above; treat that quote as the record.
- One client, one article, one model, one wording per arm. A different heading might beat E.
- Nothing here measures voice fidelity, only these four mechanical constraints.
- U5's regeneration half is untested by construction — the spike never edits a lens.

## Instrument defects found after the run

Code review of this PR found four scoring defects in the harness **as it stood when the table above
was produced** (scorer v1). Three are fixed in the committed harness, which is now **scorer v2**; the
fourth is in the table below and is **still present in v2**. A v2 run will not reproduce the v1
numbers.

**How far the Δ survive is not established.** Each defect is a constant *procedure*, but its
*magnitude* on a given piece depends on that piece's formatting — whether the model wrote a heading
with no blank line after it, how many paragraphs it produced. Formatting is exactly what a block
instructing the model on sentence and paragraph structure may change, so the bias is potentially
differential across arms rather than constant. This is checkable and has not been checked: scorer v1
retained the full `prose` string of every trial, so per-arm paragraph counts and tight-heading
frequency can be recomputed from the raw results with no new model calls. (v2 also records
`scoredParagraphs` per trial directly; v1 did not, so this is a recomputation, not a column read.) Until that is done, treat the **absolute** counts
as wrong and the **Δ** as probably-but-not-provably intact. (Contrast the three omitted prompt blocks
in Design, which are byte-identical across arms — that constancy claim is sound; this one is not.)

| v1 defect | Effect on the numbers |
|---|---|
| `paragraphsOf` split on blank lines, then discarded any *whole block* starting with `#`, `-`, `>` or a fence. A model writing `## Heading` and its body on the next line lost the body **and its violations**. | Under-counts. Verified on a fixture: identical prose scored 4 violations with blank lines after headings and **0** with tight headings. |
| `sentencesOf` required whitespace immediately after `.!?`, with no allowance for a closing quote or a following `**bold**`/`(`, and no `u` flag. Real prose (`."  The next…`) merged two sentences into one. | Over-counts the primary metric. Merged sentences are longer, and sentence length is ~95% of all violations. |
| List blocks are dropped whole. When a block's first line is a list marker every line of it is treated as scaffolding, so an all-bullet passage contributes nothing. Present in v1 **and v2**. | Under-counts, and differentially: a block instructing the model on sentence and paragraph structure plausibly shifts it toward bullets, and bullets are unscored. |
| `scoreViolations` exempted the **last two** paragraphs from *every* rule. The lens's carve-out is narrower (rhetorical questions in the closing prompt). A piece of ≤2 paragraphs scored an empty body and reported a clean zero — and `assertLooksLikeProse` only requires one paragraph break, so it passed the guard. | Under-counts, and re-opens the blind-zero class the harness was hardened against. |

The first two push in opposite directions and neither magnitude is recoverable without the raw
trials. Treat the absolute rates as indicative; treat the ordering and the Δ as the result.

The `selftest` gate covers the three that were fixed, plus `extractProse` and `assertLooksLikeProse`
(it cannot cover the fourth while that defect stands), and each
check is an independently-caught thunk — an earlier version built the checks eagerly, so a check that
*threw* aborted the whole gate and printed nothing, which reads identically to "no failures".

The gate is 41 checks and its non-vacuity is established by **mutation, not by it being green**:
reverts of the closing-paragraph skip, the paragraph threshold, fence stripping, the emoji
alternative, the abbreviation list's case-sensitivity and its anchoring, the empty-body throw, the
scaffold classification, and each of the four summands of `total` all turn it red and set a non-zero
exit.
Two earlier revisions of this gate were green while a real defect was reinstated — one passed 20/20
with the closing-paragraph skip restored, and one passed 34/34 with `total` reduced to
`longSentences` alone. Both are now pinned.

**Known gaps, stated rather than papered over.** Removing the `(?:^|\s)` token anchor from the
abbreviation list still passes — it defends against a mid-word match, and no natural sentence
discriminates it. The individual bullet, ordered-list and blockquote alternatives of the scaffold
pattern are also unpinned; they only vary behaviour inside the list-block defect tabulated above,
which is unfixed anyway. Mutation coverage is evidence of non-vacuity, never of completeness.

## Reproducing

```bash
npx tsx scripts/spike-projection-delivery.ts selftest     # scorer non-vacuity gate, 41 checks
SPIKE_DATA_DIR=/some/dir npx tsx scripts/spike-projection-delivery.ts run 10
SPIKE_ARMS=A_control,B_derived SPIKE_RUN_TAG=r2 \
  SPIKE_DATA_DIR=/some/dir npx tsx scripts/spike-projection-delivery.ts run 10   # subset of arms
```

`selftest` needs no environment. `run` needs `SPIKE_DATA_DIR` to hold `live-lens-docs.json` and
`spike-article.json`, both hand-extracted from production and deliberately not committed. **The
harness is now scorer v2 and will not reproduce the table above** — see *Instrument defects found
after the run*. `run` exits non-zero if any arm scores fewer trials than requested, or if the control
arm scores zero.

A scorer defect worth recording — this is the one found *during* the run, before the table was
believed; the four found afterwards are tabulated above. The first pass reported **zero violations
in all three arms**,
which read as a clean result. The writer returns `content` as an *object*, the extractor only handled
strings, so it stringified the JSON and scored a blob with no line breaks — every paragraph check saw
one giant paragraph of escaped `\n`. A zero from a blind scorer is indistinguishable from a compliant
model. The harness now refuses to score anything that starts with `{` or lacks paragraph breaks, on
every trial rather than a sample, and the pre-registration required the control to show violations
> 0 before any arm could be believed.
