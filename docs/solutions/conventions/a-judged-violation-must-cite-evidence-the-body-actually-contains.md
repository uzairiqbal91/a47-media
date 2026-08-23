---
title: "A judged violation must cite evidence the body actually contains — a rule that quotes its own banned phrase hands the judge the string it is asked to find"
date: "2026-08-22"
category: "conventions"
module: "src/lib/content/red-line-check.ts, src/lib/content/__tests__/red-line-check.test.ts"
problem_type: "convention"
component: "service_object"
severity: "high"
applies_when:
  - a rule, policy, or prompt block given to a model quotes examples of the very thing it prohibits
  - "an LLM judge's finding cites a passage as evidence — a violation, a match, a compliance failure"
  - "two calls to the same judge return character-identical output, and a copied record looks like the explanation"
  - diagnosing a "replayed" or "stale body" verdict before assuming the sequencing code is at fault
  - adding a field to a structured model response, which changes the worst-case output size
symptoms:
  - a stored verdict says violated while citing a phrase the shipped body contains zero times
  - "two judge records carry a violation entry character-identical down to the reason string, though their checkedAt and latencyMs differ"
  - the cited phrase is traceable to the client's own rule text rather than to the article
  - a clean article is sent through a billed model rewrite because a fabricated violation armed the repair
root_cause: "logic_error"
resolution_type: "code_fix"
related_components:
  - "src/lib/content/guideline-check-pass.ts — the judge/repair/re-judge sequence the wrong hypothesis would have sent someone to rewrite"
  - "src/lib/content/gate-body-hash.ts — the binding that ruled out the wrong-body theory in one recomputation"
  - "src/lib/content/slop/enforce-constraints.ts — the sibling detector that already grounds its quote by construction"
  - "docs/analysis/2026-08-22-eng384-ghost-verdict-diagnosis.md — the row-level receipts"
tags:
  - llm-judge
  - guideline-compliance
  - evidence-grounding
  - hallucination
  - fail-open
  - red-line-check
  - eng-384
---

# A judged violation must cite evidence the body actually contains — a rule that quotes its own banned phrase hands the judge the string it is asked to find

**A rule that quotes its own counterexample puts the forbidden string into the judge's context, where the judge can report it as found in the subject.** Nothing in this repo's code had ever compared a judge's quoted evidence to the text it judged — every human reading did it, and no line of code did.

> **Scope.** This doc's rule is about any model-produced finding that *cites text*. Its incident is the §15 red-line judge. Where a claim is only established for that judge, this says so — because the mistake that produced the incident was a lesson generalised past its own evidence, and this doc is filed in the same directory under the same convention.

## Context

Content output `67cd33a0` (Daman Markets, production, 2026-08-17) shipped a clean article carrying a §15 verdict of `violated`. The stored `guideline_check` record reads like a bug in our own sequencing:

```
preRepair.outcome  violated   checkedAt 17:52:03.576   latencyMs 3854
repair.outcome     accepted   mismatches []
final.outcome      violated   checkedAt 17:52:17.928   latencyMs 4673
```

The `final` violation entry is **character-identical** to `preRepair`'s, down to the reason string, and it cites the formulaic phrase *"the move is being driven by"* — which occurs **zero** times in the shipped body. A repair ran, succeeded, removed nothing else, and the piece came back condemned by a sentence that is not in it.

ENG-384 named two candidate mechanisms. Both were disproven in minutes, and the disproof is the reusable half of this document.

**"The record writer copies `preRepair`'s violations into `final`."** No. The two records carry different `checkedAt` *and* different `latencyMs` — 3,854 ms against 4,673 ms, 14.4 seconds apart. A copy clones its telemetry. These are two real, independent model calls.

**"The final judge was handed the pre-repair body."** No. The stored `guideline_verdict_body_hash` recomputes **exactly** over the stored clean body. In the deployed code the final judge's input and the hashed body are the same local variable: `runGuidelineCheckPass` judges `attempt.body` (`src/lib/content/guideline-check-pass.ts:231`) and returns that same `attempt.body` as the shipping body (`:246`); the pipeline assigns it (`src/lib/automation/pipeline.ts:2049`) and stamps the hash from it (`:2307`). No path lets them diverge. The matching hash also rules out a post-insert body edit — the ENG-392 stale-verdict class — because any such edit would have broken the binding.

The mechanism was a third thing, sitting in the client's own words. Daman's approved guideline v2 states:

> Never retire formulaic phrases like "markets head into" and **"the move is being driven by"** — use specific, concrete language instead.

The phrase the verdict cites was in the judge's prompt on **every call** — inside the RULES block, never in the article. The judge (`anthropic/claude-sonnet-4.5`, temperature 0 — `src/lib/content/red-line-check.ts:79`, `:463`) fabricated a violation out of the rule's own example phrase.

**A second production row has the identical signature and shows the anatomy in miniature.** `293b58c7` (2026-08-18, a different workspace) was judged against *"Never use formal academic transitions like 'Furthermore,' 'Moreover,' 'In conclusion'"* and cited *"Furthermore, they wanted protecting rights under the Malaysia Agreement 1963"*. The body contains no "Furthermore", "Moreover" or "In conclusion" anywhere — but it **does** contain "they wanted protecting rights under the Malaysia Agreement 1963", at position 4132. The judge read the repaired sentence, read `'Furthermore,'` in the rule, and **reassembled the pre-repair sentence** out of the two. The hash matches on that row as well.

Every row that carried a final `violated` verdict **as of 2026-08-22, before this fix and before the row corrections noted below** — 11 of them — was then swept with a script that greps every double-quoted fragment of each violation's `reason` against that row's own resolved body. Exactly two are fabrications: these two. (Beware a coincidence: the *post*-correction production bucket also totals 11 rows, of which 2 are violated. Different count, different thing, same number.)

The honest contrast matters as much as the finding. Row `c3c81370` — where a required phrase (`"I love you, Michael Jackson!"`) really was missing, both before and after an accepted repair — produced **differently-worded** verdicts across its two calls. It was deliberately left uncorrected: its violation is real, and the final judge catching it is the system working.

## Guidance

### 1. Refute the cheap mechanisms first, in this order

Identical output from two model calls looks exactly like a copy, and "the record writer is copying" costs a redesign of the sequencing code to act on. Refuting it costs three lookups. Run them in this order, because each one that survives narrows the next.

**(a) Compare the telemetry to rule out a copy.** Every completed judgement stamps its own `latencyMs` and `checkedAt` (`red-line-check.ts:517-518`). Two records differing on either are two real calls; a copy carries its source's numbers.

```sql
select guideline_check->'preRepair'->>'checkedAt' as pre_at,
       guideline_check->'preRepair'->>'latencyMs' as pre_ms,
       guideline_check->'final'    ->>'checkedAt' as final_at,
       guideline_check->'final'    ->>'latencyMs' as final_ms
from content_outputs where id = '…';
```

**(b) Recompute the body hash to rule out a wrong-body handoff — and a later edit, in the same step.** `guidelineBodyHash(outputId, body)` (`gate-body-hash.ts:122-124`) is pure and recomputable months later; it hashes the normalised judged prose (`normalizeJudgedBody`, `:107-111`), so the Sources footnote and inlined images the pipeline adds after the verdict do not perturb it. A match proves two things at once: the judge saw the body you are looking at, and nothing has replaced that body since.

**(c) Only then suspect the judge.** Grep every quoted fragment of the violation's `reason` and `evidence` against the row's own body. `position('<fragment>' in body) = 0` on a phrase the verdict is built around is the whole diagnosis.

That sequence took minutes. Either mechanism it eliminated would have sent someone into the judge→repair→re-judge sequencing to fix code that was behaving correctly — and the actual defect, that no code ever checked the judge's quote, would have survived the repair of an imaginary one.

### 2. Identical output is what a fabrication looks like when it is anchored on an unchanging prompt block

The inference that sent ENG-384 after a replay was written into the ticket: *"Character-identical judge output across two independent calls 14 seconds apart is improbable — the judge is not deterministic even at temperature 0 (ENG-135)."*

Two separate things went wrong there, and both are worth carrying.

**The cited measurement was about a different judge.** [`llm-judge-verdicts-are-not-deterministic-measure-rates.md`](llm-judge-verdicts-are-not-deterministic-measure-rates.md) is a real, careful measurement — of `judgeGrounded`, the U2/U8 source-verification and claim-check judge. Its own `module:` names `grounded-judge.ts`, `verify-sources.ts` and `claim-check.ts`, and its "When to Apply" scopes it explicitly: *"whenever the outcome you are claiming depends on a `judgeGrounded` verdict."* The §15 red-line judge is a different function calling `callOpenRouter` directly (`red-line-check.ts:461`), with a different prompt and a different model constant. It is not in that doc's scope — and could not have been: the convention landed 2026-07-25 (`8bf42384`), and `red-line-check.ts` did not exist until 2026-08-17 (`6bf1be16`), twenty-three days later. **A measurement of one instrument was applied to another by the word "judge".**

**And the general claim is under-specified anyway.** This incident supplies the missing half, evidenced *within* the §15 judge rather than borrowed: non-determinism is real over the space of answers the model is *composing*, and it collapses when the output is a near-copy of a string already in the prompt. A verdict the model derives from the article (row `c3c81370`: "the required phrase is absent") is composed, and it varied across two calls. A verdict the model lifts from the rules block ("the article uses 'the move is being driven by'") is anchored on text that is byte-identical across both calls, and it reproduced exactly. The rules block does not change between the pre-repair and post-repair judgements — only the article does — so the more a completion leans on the rules block, the more stable it is.

The practical consequence: **the stability of a repeated LLM output is evidence about where the output came from, not about whether it is correct.** A verdict that reproduces exactly across two calls on two *different* inputs is more suspicious than one that wobbles, not less.

The meta-lesson is uncomfortable for this directory. A filename that states a lesson generally will be applied more generally than the body's scope, because the filename is what gets remembered and cited. That doc's body is correctly scoped; its title is not, and the title is what travelled. That is why this doc opens with a scope note.

### 3. Verify the judge's evidence in code, at the seam that consumes the verdict

The fix (PR #648) is entirely in `src/lib/content/red-line-check.ts`.

**The judge must name the passage.** `RedLineViolation` gains `evidence` — "the offending passage, copied verbatim from the article by the judge — or null when the violation is an OMISSION (a required thing that is absent has no passage to quote)" (`:130-138`). The response schema asks for it directly (`:208`), with the rule stated twice: evidence is "copied character-for-character from the article — never paraphrased, never taken from the rule text", and omissions set it to `null` (`:211-213`).

**The prompt names the trap** (`:202-205`):

```
⚠ Rules often QUOTE example phrases ("never use phrases like 'X' and 'Y'"). A phrase appearing
inside a rule is NOT evidence it appears in the article. Before reporting that the article uses a
banned phrase or construction, find it in the article text itself; if you cannot copy the offending
passage out of the article verbatim, the rule was not broken.
```

That paragraph is a *request*, in the sense this repo has already priced ([`a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md`](a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md)). It improves the odds; it is not the fix.

**The code greps.** Every violation carrying evidence is checked for literal containment in the judged body, through a normaliser (`:360-372`) covering exactly the ways an honest verbatim copy drifts from the stored string:

```ts
function normalizeForGrounding(text: string): string {
  return text
    .replace(/[‘’‚]/g, "'").replace(/[“”„]/g, '"')   // curly → straight
    .replace(/[—–]/g, '-').replace(/…/g, '...')       // dash and ellipsis forms
    .replace(/[*_`~]/g, '')                           // markdown emphasis the judge reads past
    .replace(/\[\^?\d+\]/g, '')                       // [7], [^7]
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁽⁾]/g, '')                   // superscript citation markers
    .toLowerCase().replace(/\s+/g, ' ').trim()
}
```

Every normalisation missing from that list converts a **real** violation into an ungrounded one, which is why the drift cases are pinned by their own test (`red-line-check.test.ts:419-435`).

**A violation the body checkably lacks is kept, but demoted.** The split (`:494-505`) partitions the parsed list; the outcome is decided on the grounded half alone (`:511`), while the ungrounded half is stored for forensics (`:516`), never repaired and never blocking.

### 4. Make the check itself fail toward doing nothing

The predicate is deliberately narrow, and the file says so: "the failure direction of this check is fail-open by design: it may only kill a violation the judge itself evidenced and the body checkably lacks" (`:354-356`). Three arms enforce it:

- **`null`, absent, or non-string evidence stands.** The parser collapses anything that is not a non-blank string to `null` (`:331-333`), and the split only acts on `typeof … === 'string'`. An omission-class violation, and any response in the pre-fix shape with no `evidence` field at all, is untouched (tests at `:381`, `:395`).
- **A too-short quote stands.** `passageOccursIn` returns `true` for a needle under 4 normalised characters (`:374-378`) — a fragment that short is not a check.
- **Truncation still grounds.** The check is containment, so "a prefix of a passage that is really in the body is itself really in the body" (`:328-330`), and the 300-character clamp (`:121`) cannot manufacture a fabrication.

An all-ungrounded verdict is still a **completed, measured read** — `compliant`, not `judge_failed` (`:511`, test at `:437`). That is the four-outcome discipline this file has carried from the start (`:58-67`): a judge that ran and found nothing real is a fact; a judge that did not run is a hole; and `judge_failed` **publishes**.

The list is written on **every** completed judgement, empty or not (`:513-516`), so "grounding ran and dropped nothing" stays distinguishable on disk from "written before grounding existed" — the [record-the-decline](a-correct-skip-must-record-that-it-skipped.md) rule one field over (test at `:450`).

⚠ The fail-open direction buys a known false-negative class — dropped normalisations, and any response that ignores the schema — and the code comment argues the direction without enumerating the misses. Per [`a-guard-documenting-only-false-positives-leaves-false-negatives-unlooked-for.md`](a-guard-documenting-only-false-positives-leaves-false-negatives-unlooked-for.md), that enumeration is still owed.

### 5. Adding a field to a model's response changes the token budget, and a short cap on a judge publishes

`JUDGE_MAX_TOKENS` moved 2,000 → 2,600 in the same PR (`:109`), re-derived rather than nudged. The worst case is all 16 live rules violated at once; with `evidence` added, each violation is roughly 560 characters ≈ 150 tokens, so ~2,400 tokens plus the wrapper (`:90-95`). A cap left at 2,000 would have sat **under the model's own output** — and that failure is not a visibly truncated answer. It is an unterminated object, `extractFirstJsonObject` returning `null`, and a recorded `judge_failed`, which publishes (`:97-102`). An undersized cap silently converts "this article broke eleven of your rules" into "ship it", preferentially for the clients who wrote the most rules.

**The general rule: any change that lengthens a structured model response is a change to the output cap, and on a judge the cap's failure mode is a fabricated non-finding.**

### 6. The hazard is in the rule text, not in the client

Both incident rules are well-written English. "Never use phrases like 'X' and 'Y'" is *clearer* than "avoid formulaic phrasing" — it is what a good editor writes, and what onboarding will keep producing, because the example is the part that makes the rule actionable.

So this is not a rule-authoring convention to enforce against clients. **The rule text is data, and the consuming code has to be safe against it.**

The same hazard exists anywhere a prohibition and its subject share a prompt: a spam classifier given banned words, a PII detector given example identifiers, a policy checker given sample violations. **A model handed a forbidden string and asked whether the subject contains it will sometimes answer from the string it was given.**

## Why This Matters

**We already knew how to do this one seam over.** Every other §15-adjacent detector grounds its finding by construction: the word band counts, ENG-326's structure check measures, ENG-371's cap counter measures, and the enforcement scanner re-slices the **original** text at measured offsets for its verbatim quote rather than accepting a model's copy — `scanEnforceableViolations` (`src/lib/content/slop/enforce-constraints.ts:800-818`) says so in its own docblock. The judge was the only detector in the content pipeline whose finding came from a model, and the only one whose evidence was never checked. (`judgeGrounded` is not a counterexample: it returns `{verdict, score}` and no passage, so it has no citation to ground.)

**The harm was live, and it predates any blocking decision.** §15 does not block publishing today — `isRefusingGuidelineVerdict` (`src/lib/content/guideline-verdict.ts:124`) has zero callers in the tree, and PR #586 was closed unmerged. What a fabricated first verdict *did* do is arm the repair: `runGuidelineCheckPass` short-circuits only when there are no blocking violations (`guideline-check-pass.ts:158`), so a phantom violation sent a clean, on-brand article through a billed model rewrite (`:177-183`) and a second paid judge call. Two production articles were rewritten to remove sentences they did not contain.

**Under the blocking proposal, both rows would have refused compliant client work with no operator recourse.** The repair had already succeeded; re-clearing would re-judge into the same fabrication, because the rules block that anchors it is unchanged. An instrument's own false alarms had become part of the evidence for arming it — the same shape as ENG-270 ([`../logic-errors/narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md`](../logic-errors/narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md)).

**The near-miss is the argument for putting it in code.** [ENG-382's reading](../../analysis/2026-08-21-eng382-prod-violation-reading.md) got further than anyone might expect: it swept every judge quote with SQL `position()`, found this phrase absent, and correctly labelled the row an *instrument defect* rather than a writer failure. It was right about **what** and wrong about **why** — and the wrong why became a filed ticket pointing at innocent code. A human applying the lesson perfectly still mis-routed a day of work, because a human applies it to the rows they happen to open. **A verification step that exists only in a reading protocol is not a check on the system; it is a check on the sample.**

**One obligation is open; the second was discharged by the same change that filed it.**

1. `ungroundedViolations` is written and read by nothing. Outside tests, `rg -n "ungroundedViolations" src` returns its declaration (`:165`) and its write (`:516`) — no report, route or panel. The judge's over-fire rate is on disk and unreachable, which is [a finding that stops blocking and therefore stops being rendered](a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md) arriving through a third door: born with no reader rather than losing one.
2. ~~The production correction of the two rows is not reproducible from this repo.~~ **Discharged — it is reproducible.** `scripts/eng384-correct-fabricated-verdicts.ts` reached `main` in the same change as this doc (PR #656) — it had been committed on the branch before this section was written, so the sentence above was already false when it landed. The committed script is idempotent, re-checks four guards at write time (column, record, body hash, fabrication signature) and writes an `eng384Correction` receipt preserving each original verdict. It ran with `--apply` on 2026-08-22: both rows corrected, post-write census zero column/record disagreements across 34 verdict-bearing rows. **Any census quoted against these rows must still be dated and labelled pre- or post-correction** — that part stands.

## When to Apply

- **At any seam that consumes an LLM judgement, ask one question: does the *code* verify the judge's evidence, or only a human?** If the answer is "a human, when they look", the check does not exist.
- **Before believing that two identical model outputs prove a copy.** Compare telemetry first, then recompute whatever hash binds the decision to its subject. Both are cheap; both mechanisms they eliminate are expensive to act on.
- **Whenever a prompt contains both a prohibition and the subject it applies to.** Every string in the instruction block is a candidate for being reported as found in the subject block — and the instruction block is usually the half that does *not* change between calls, so the error is stable.
- **Before importing a measured property of one model-backed component onto another.** Check the source doc's own scope line and the date it was written against the date the target came into existence.
- **When adding a field to a structured model response.** Re-derive the output cap in the same change. On a judge, an over-run cap is a silent pass.
- **When a fix removes findings.** Enumerate every way it could remove a *real* one, and pin each as a test.
- **Before an instrument's own output becomes the evidence for arming it.** Audit the population first — 2 of 11 here — and correct the record before the decision reads it.

## Examples

**The incident, in the shape the test now pins** (`red-line-check.test.ts:345-364`). The rule quotes its banned phrase; the body does not contain it; the judge's `evidence` is the phrase copied out of the rule:

```ts
const FORMULAIC_RULE = 'Never retire formulaic phrases like "markets head into" and "the move is being driven by" — use specific, concrete language instead.'
const CLEAN_BODY = 'Gold-standard adoption mechanics run through three channels.\n\nCentral banks accumulate reserves while retail demand stays flat.'

// judge returns: { reason: 'The article uses the formulaic phrase "the move is being driven by" …',
//                  evidence: 'The move is being driven by' }
expect(result.outcome).toBe('compliant')
expect(result.violations).toEqual([])
expect(result.ungroundedViolations).toHaveLength(1)
expect(isMeasuredOutcome(result.outcome)).toBe(true)   // a completed read, not judge_failed
```

**The mixed case, which is why this is a per-violation split and not a per-verdict one** (`:404-417`). One judge response carried a real finding and a fabricated one; the fix keeps the first and demotes the second, rather than accepting or rejecting the verdict whole.

**The second row's anatomy, which is the part to remember.** The judge did not simply echo the rule — it *assembled*:

```
rule says:      Never use formal academic transitions like 'Furthermore,' 'Moreover,' 'In conclusion'
body contains:  "they wanted protecting rights under the Malaysia Agreement 1963"   (position 4132)
body contains:  no "Furthermore" / "Moreover" / "In conclusion", anywhere
judge cited:    "Furthermore, they wanted protecting rights under the Malaysia Agreement 1963"
```

A banned token from the rule, welded onto a real sentence the repair had already cleaned. A check that only asked "is this phrase in the rules block?" would have passed it, because the cited string as a whole is in neither the rule nor the body. Containment against the **article** is the only test that catches it.

**The contrast that was left alone.** Row `c3c81370` — a required phrase genuinely absent after an "accepted" repair that failed to add it — produced differently-worded verdicts across its two calls and was deliberately **not** corrected. Its violation is real, it is an omission (`evidence: null`), and under the new check it still stands. A fix that also silenced this row would have been a worse bug than the one it repaired.

## Related

- [`gate-evidence-must-be-about-the-exact-thing-being-gated.md`](gate-evidence-must-be-about-the-exact-thing-being-gated.md) — the family root, and its three-line test derives this fix. This is its most extreme member: the evidence was not about a different resource, it was about no resource at all.
- [`a-repair-layer-is-a-liability-on-a-judge.md`](a-repair-layer-is-a-liability-on-a-judge.md) — the same file and the same maxim (a fabricated finding is worse than a missing one, so fail open). That doc locates the fabrication in the *parser's* repair layer and closes "neither is a judge, so neither can fabricate a finding"; here the model fabricated with the parser working perfectly. Its `JUDGE_MAX_TOKENS` derivation is also superseded.
- [`llm-judge-verdicts-are-not-deterministic-measure-rates.md`](llm-judge-verdicts-are-not-deterministic-measure-rates.md) — **refined, not contradicted**, and see §2 on how its title outran its scope.
- [`a-hash-that-binds-two-seams-must-be-tested-across-both.md`](a-hash-that-binds-two-seams-must-be-tested-across-both.md) — the binding that made step (b) a lookup rather than an argument. A gate hash earns its keep in diagnosis long after it ships.
- [`a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md`](a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md) — why the new prompt warning is the hint and the grep is the rule.
- [`an-odd-vote-count-with-swapped-order-measures-position-not-preference.md`](an-odd-vote-count-with-swapped-order-measures-position-not-preference.md) — the same week's other LLM instrument whose clean-looking output was an artifact of its own setup. A lopsided margin, and a character-identical verdict, are both evidence of a broken harness before they are evidence of an effect.
- [`a-harness-that-mirrors-production-inherits-the-bug-it-measures.md`](a-harness-that-mirrors-production-inherits-the-bug-it-measures.md) — its question, asked of a production judge instead of a script: can this instrument produce this finding for a reason unrelated to the article?
- [`a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md`](a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md) — the inverse failure on the same record: there the row named nothing and was right; here it named a sentence and was wrong. Its census method is what found the second row; its SQL does not yet cover the new `compliant`-with-findings shape.
- [`a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md`](a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md) — the open obligation above: the over-fire rate is on the row and has no reader.
- [`a-guard-documenting-only-false-positives-leaves-false-negatives-unlooked-for.md`](a-guard-documenting-only-false-positives-leaves-false-negatives-unlooked-for.md) — the fail-open direction's miss classes, still owed.
- [ENG-384 diagnosis](../../analysis/2026-08-22-eng384-ghost-verdict-diagnosis.md) — the two rows with receipts. [ENG-382 reading](../../analysis/2026-08-21-eng382-prod-violation-reading.md) — where the absent phrase was found and the mechanism was mis-named.

**Standing correction:** the §15 verdict does not block publishing today. `isRefusingGuidelineVerdict` has zero callers, `publish-guideline-gate.ts` is not in the tree (PR #586 closed unmerged), and all six publish surfaces gate on `blockedByApprovalGate`.
