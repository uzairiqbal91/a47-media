---
title: "A repair layer is a liability on a judge — the shared parser would have read the response we hand-rolled past, and fabricated a verdict from one we did not"
date: "2026-08-17"
category: "conventions"
module: "src/lib/content/red-line-check.ts, src/lib/ai/openrouter.ts"
problem_type: "convention"
component: "service_object"
root_cause: "logic_error"
resolution_type: "code_fix"
severity: "high"
applies_when:
  - parsing a model response with a hand-written strip instead of the shared parseAIResponse
  - a repair layer may complete a TRUNCATED response into a valid-looking one, and the caller is a gate
  - "passing responseFormat: { type: 'json_object' } and treating it as a guarantee about the whole response"
  - a fixture for a model response is written from the prompt's contract rather than captured from a real call
  - an unparseable result is silently counted out of a rate's denominator
tags: [llm-output-parsing, json-repair, llm-judge, measurement, denominator, non-event, fixture-provenance, response-format, reuse-vs-rewrite]
related_components:
  - "src/lib/ai/openrouter.ts — parseAIResponse, whose Layer 2 already handled the observed failure"
  - "src/lib/ai/grounded-judge.ts — the sibling judge that does import it"
  - "src/lib/content/slop/enforce-constraints.ts — extractRevisedBody, the same refuse-on-unterminated rule"
  - "src/app/api/ai-videos/swap-frame/route.ts — unswept same-class fence strip"
  - "src/lib/story-studio/optimize-render-prompt.ts — unswept same-class fence strip"
---

# A repair layer is a liability on a judge

## Context

A new LLM-judge gate recorded `judge_failed` on its first production verdict, for a piece it had judged **correctly**. Reproduced against the live model, the response was fenced JSON followed by an English sentence:

````text
```json
{"violations":[]}
```

The article honours the red line by including the required phrase "…" in the content output.
````

The gate's parser stripped a *trailing* fence, which only matches when the fence is last. The postscript reached `JSON.parse`, and a correct judgment was discarded. `responseFormat: { type: 'json_object' }` was set on the request and did not prevent the postscript — it constrains the object, not the envelope.

Two things about this are more interesting than the fence.

**The repo had already solved it.** `parseAIResponse` (`src/lib/ai/openrouter.ts`) is a three-layer fallback whose Layer 2 regex — `/```(?:json)?\s*([\s\S]*?)```/` — is non-greedy and *unanchored*, so it does not care what follows the closing fence. Run against the real failing response, it returns `{"violations":[]}`. The sibling judge imports it (`src/lib/ai/grounded-judge.ts:39`) and is immune. This gate imported only `callOpenRouter` and `wrapUserContent`, and hand-rolled the rest.

**And reusing it would have been worse.** Layer 3 repairs malformed JSON with `jsonrepair`. Given a verdict truncated by the judge's own token cap, it does not fail — it completes:

```
in:  {"violations":[{"red_line":"Never publish an unverified claim to be fir
out: {"violations":[{"red_line":"Never publish an unverified claim to be fir"}]}
```

That is a `violated` verdict against a rule that was never fully read. On a compliance gate, a fabricated finding is far worse than a missing one — and with a 900-token cap, truncation is a live case, not a hypothetical.

> **Cap figure, updated 2026-08-22.** The 900 above is the figure this incident was measured against. The cap has since been re-derived twice — to 2,000 when the judge began reading two rule categories, and to 2,600 (ENG-384, #648) when violations gained a required `evidence` field that lengthens the worst-case response. The *reasoning* is what matters and it has not changed: a cap under the model's own output does not truncate visibly, it produces an unterminated object and a recorded `judge_failed`, which publishes. Re-derive the cap in the same change that lengthens the response.

## Guidance

**Import the shared parser by default. A judge is the exception, and the exception must be argued in the file.** For most callers, a lenient multi-layer parser is strictly better than a hand-written strip: it has absorbed failures your call site has not seen yet. For a caller whose output is a *verdict*, the same leniency is the hazard — a repair layer's job is to guess, and a guess recorded as a judgment is indistinguishable from a real one.

**The test is not "can this parse more inputs" but "what does it do with an input it cannot honestly read".** Refusing is a recordable outcome. Completing is a fabricated finding wearing the same shape as a real one.

```ts
// src/lib/content/red-line-check.ts — balanced-brace scan, strings and escapes tracked,
// null on an unterminated object rather than a truncated guess
export function extractFirstJsonObject(raw: string): string | null
```

String tracking is load-bearing: a `reason` quoting the article can contain a brace, and ending the object there would truncate a real verdict into unparseable JSON — the same failure through a different door.

**Write model-response fixtures from a captured response, never from the prompt.** The unit test written to cover exactly this case used `'```json\n{"violations":[]}\n```'` — a fence with nothing after it. It passed. It encoded what the model was *asked for*. Capture one real response during development and paste it in verbatim, postscript and all.

**Ask which direction a new gate fails in.** If a bug makes it report a *wrong* answer, review and tests will find it. If a bug makes it report *no* answer, the metric quietly improves and nobody looks. This gate keeps four outcomes distinct — `not_applicable`, `judge_failed`, `compliant`, `violated` — with the denominator being only the last two, precisely so a parse bug shows up as a hole rather than as a better-looking rate. **⚠ This property was broken for four days and has been restored — the history is the lesson.** ENG-317 (PR #624) added a deterministic word-band arm ranked *above* the judge in `verdictFrom`, so an out-of-band article stored `violated` whatever the judge returned, including a parse failure; the report switches on the stored `guideline_verdict`, so those parse failures were counted as blocks rather than as holes and `judgeFailedShare` undercounted against its own "under 2%" criterion. PR #645 (ENG-327) deleted that arm — `verdictFrom` now begins at the judge's own outcome (`src/lib/content/guideline-check-pass.ts:106`) and a word-band miss warns instead of refusing, so the undercount no longer occurs by this route. The report's length counters were moved outside the verdict switch in the same change (`src/lib/content/guideline-compliance-report.ts:284-293`; the switch begins at `:298`).

The lesson survives its own instance, and is worth more now that the instance is closed: **an outcome enum is only as honest as the *last* function that can overwrite it** — and a second writer can be added, removed, and added again without anyone revisiting the readers downstream. It gained another writer on 2026-08-22: the ENG-384 grounding split can turn a judge's `violated` into `compliant` when every violation it reported cites text the body does not contain. What that costs on the read side is documented in [a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md](a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md).

**A failure record that cannot explain itself is unfinished.** The row said "verdict was not parseable" and kept nothing else, so the response had to be reproduced by hand against the live model to learn what that meant. It now stores a bounded `rawSample` — on the parse path only, where an input actually exists.

## Why This Matters

The costly half was not the discarded verdict. It was that a correct judgment became a **non-event**: the measurement lost a real observation and reported a smaller, cleaner denominator. That is the same defect as counting a skip as a pass or an outage as a block, arriving through the parser instead of the logic — and this repo has published that error three times.

The reuse question is the durable part. "Use the shared helper" and "don't hand-roll a parser" are both good rules that would each have produced a *different* wrong answer here. What decides it is the caller's tolerance for a guess, and that is a property of the caller, not of the parser.

## When to Apply

- Adding any new LLM call site that parses structured output — reach for `parseAIResponse` first, and justify in the file if you do not.
- Building a gate, judge, or classifier whose output is recorded as a finding: audit every layer of whatever parser you use for one that *repairs* rather than rejects.
- Reviewing a model-response fixture: ask whether it was captured or composed.
- Any measurement whose failure mode removes observations rather than corrupting them.

## Examples

**The same rule, already reasoned out elsewhere in this repo.** `src/lib/content/slop/enforce-constraints.ts` reaches the identical conclusion for a different contract — *a repair layer that has to guess where a string ends is a worse place to fix it than the contract*, and *a missing closing marker is not a body*. That code refuses rather than returning a truncated piece past a gate that cannot see the difference. This is that rule for JSON verdicts.

**Two same-class strips this fix did not sweep**, both still live and both anchored the way the broken one was:

```ts
// src/app/api/ai-videos/swap-frame/route.ts — a postscript survives and 500s the request
analysisRaw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim()

// src/lib/story-studio/optimize-render-prompt.ts — `$`-anchored close; a postscript leaves the fence in the prompt
out.trim().replace(/^```[a-z]*\n?|\n?```$/g, '').trim()
```

Neither is a judge, so neither can fabricate a *parsed* finding — the failure there is a 500 and a polluted prompt. Worth fixing, lower stakes, listed so the next sweep has the targets.

> **⚠ Narrowed 2026-08-22 (ENG-384, #648).** Read as written, the sentence above implies that fabrication is a property of a repair layer — that without a parser guessing, a finding cannot be invented. That is false, and this doc's own file supplied the counterexample two weeks later: the §15 judge fabricated a violation out of a banned phrase quoted inside the client's rule text, with the parser working perfectly and nothing truncated. A repair layer is one way a fabricated finding enters the record; **the model is another, and it needs no defect to do it.** The defence there is not a stricter parser but a check on the model's own citation — make the judge quote the offending passage, then grep that quote against the judged body. See [`a-judged-violation-must-cite-evidence-the-body-actually-contains.md`](a-judged-violation-must-cite-evidence-the-body-actually-contains.md).

## Related

- [`llm-judge-verdicts-are-not-deterministic-measure-rates.md`](llm-judge-verdicts-are-not-deterministic-measure-rates.md) — the corpus's other judge doc, and the one that treats `responseFormat: { type: 'json_object' }` as settled config. This is the disproof of that half.
- [`a-correct-skip-must-record-that-it-skipped.md`](a-correct-skip-must-record-that-it-skipped.md) — an absent record is ambiguous. A record naming a reason but not the evidence is ambiguous in the same way, one step later.
- [`a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md`](a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md) — its hand-written-fixture rule, in the LLM case.
- [`a-correlation-over-three-samples-is-the-noise-floor.md`](a-correlation-over-three-samples-is-the-noise-floor.md) — the gate this parser serves, and why it ships detect-only.
- [`a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md`](a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md) — the *other* repair path in the same pipeline function, with the opposite harm. This document's rule is that refusing must be a recordable outcome while completing is a fabricated finding; that arm shows a third outcome — refusing by **throwing**, which is neither recordable nor recoverable, and destroys the artifact the judge was about to rule on.
- [`a-hash-that-binds-two-seams-must-be-tested-across-both.md`](a-hash-that-binds-two-seams-must-be-tested-across-both.md) — the sibling defect on this same §15 gate, found the same day by the same route: the first real production verdict, not the suite.
