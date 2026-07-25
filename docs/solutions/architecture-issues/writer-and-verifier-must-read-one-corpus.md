---
title: "Two renderings of one page = a gate that refuses correct work — the writer and the verifier must read ONE corpus"
date: "2026-07-25"
category: "architecture-issues"
module: "src/lib/ai/research-topic.ts, src/lib/ai/verify-sources.ts, src/lib/content/claim-check.ts"
problem_type: "architecture_issue"
component: "service_object"
severity: "high"
symptoms:
  - "Correctly-sourced factual pieces refused at publish by the U8 claim check with 'a claim its verified sources do not support'"
  - "Production publish rate on the factual happy path measured 0/16 — the gate had never let one through"
  - "Excerpt-relevance scoring looked broken (a body about X, with hasX=false on every persisted excerpt)"
  - "A full-length excerpt silently lost its tail inside a prompt block that looked like it had room"
root_cause: "architecture_issue"
resolution_type: "code_fix"
applies_when:
  - a writer and a gate both consume 'the page' but obtain it through different fetches or different parsers
  - adding a field to a prompt block that is truncated as a whole
  - measuring whether a change moved an LLM-judge-gated outcome
tags:
  - source-verification
  - claim-check
  - grounded-judge
  - prompt-budget
  - corpus-alignment
  - measurement
---

# Two renderings of one page = a gate that refuses correct work

## Problem

A47's research path fetches web sources, verifies each one with a grounded judge (U2), writes an
article from them, and — at publish time — re-judges the shipping body against the verified evidence
(U8, `checkClaims`). The publish gate refused essentially every genuine factual piece. Measured on
live pages with the real judges: **0/16** publish rate over 4 topics × 4 trials, while the
misattribution control blocked **16/16**. The gate worked; it just never said yes.

The obvious reads were all wrong. The judge was not miscalibrated in an interesting way, the excerpt
window was not scored against the wrong thing by accident, and the writer was not hallucinating.

## Root cause

**The writer and the gate were reading two different renderings of the same URL.**

- The writer drafted from Tavily's parse: `research-topic.ts` set `summary: r.raw_content ?? r.content`
  and passed it into the synthesis prompt as `Summary:`.
- U8 judged *our* `safeFetch` + cheerio extract of that same URL, persisted as
  `content_outputs.sources[].excerpt` and read at publish time with no re-fetch.

Any fact present in one rendering and absent from the other — a paywalled tail, a JS-rendered
section, an A/B layout variant, a different snapshot moment — let the writer state something *true*
that the gate could not substantiate. The refusal was correct on its own terms and wrong about the
world.

Two consequences that looked like separate bugs were the same cause:

1. **The window-scoring "bug" was a symptom.** The persisted excerpt is scored against the research
   *topic* while U8 judges the *body's claims*. That mismatch is only reachable because the writer
   read a larger, different corpus and could therefore assert things outside the window.
2. **There were three writer-only channels, not one.** `Summary:` was the obvious one. `Key facts:`
   came from the search provider's own summary, and `Title:` from page metadata. A fact reaching the
   writer through `key_facts` produced exactly the same false block.
3. **And a fourth channel that is not a field at all — the survivor LIST.** Synthesis took the whole
   `verification.verified` array while persistence took `filter(citable).slice(0, 5)`. `tavilySearch`
   asks for `max_results: 8` and the verifier caps nothing, so with 6+ survivors the writer drafted
   from excerpts that were in *no* persisted row. Aligning each block's text would have left this
   untouched: parity is a property of the **set** as much as of the string.

And underneath both, a silent truncation: `wrapUserContent('web_source', block, 4000)` →
`sanitizeForPrompt` → `.slice(0, maxLength)` slices the **whole block**. `Title:` + `Source:` +
`URL:` + the field labels were spending budget the corpus could not, so a full-length body lost its
tail and `Key facts:` was cut off entirely. The writer was *already* reading a head-truncated body,
which independently pushed asserted facts outside the judged window.

## Solution

Make the two corpora the same string **by construction**, rather than making them merely similar.

`verifySources` already runs *before* synthesis, and `sv.excerpt` — our verified text — was in scope
at the synthesis site and simply unused. So the fix is a field swap, not an added fetch: no extra
latency, no schema change.

```ts
// src/lib/ai/research-topic.ts
export function buildSourceBlock(sv: VerifiedSource, corpus: string): string {
  const s = sv.candidate
  return `Title: ${scrubLabel(s.title) || 'Untitled'}
Source: ${scrubLabel(s.source_name) || 'Unknown'}
URL: ${scrubLabel(sv.finalUrl || s.url) || 'N/A'}
Summary: ${corpus}`          // ← the corpus is the LAST field, by design
}

export function buildSynthesisInput(topic: string, survivors: VerifiedSource[]): string {
  // …
  const corpus = sv.excerpt                             // NOT sv.candidate.summary (Tavily's parse)
  const framingChars = buildSourceBlock(sv, '').length  // framing MEASURED, not estimated
  return wrapUserContent('web_source', buildSourceBlock(sv, corpus), EXCERPT_MAX_CHARS + framingChars)
}
```

Five properties carry it:

1. **One corpus.** `Summary:` is `sv.excerpt` — the same string persisted to `sources[].excerpt`. A
   *verbatim* factual assertion outside the judged window is now structurally impossible.
   That equality is byte-exact only because `extractHtmlText` collapses `\s+` → one space before
   excerpting, so `sanitizeForPrompt`'s `\s{3,}` rule can never fire on a persisted excerpt. Relax
   that collapse and this quietly degrades from equality to approximation.
2. **No fallback, no threshold.** There is deliberately no `sv.excerpt.length < N ? s.summary : …`
   escape for thin extracts. Falling back would reintroduce divergence on exactly the sources most
   likely to produce it. A source that passed verification already substantiated the topic; if its
   extract is thin, the right outcome is that it *contributes little*, not that it smuggles in
   unverified text. (Truly unextractable pages never arrive: `verify-sources.ts` rejects them as
   `empty_body`.)
3. **`Key facts:` deleted, not re-derived.** It was a search-provider summary with no verified
   counterpart; synthesising one would be inventing evidence. `Title:`/`Source:`/`URL:` stay as the
   named identification-only exceptions — the writer needs them to attribute correctly, which is
   exactly what the misattribution control tests.
4. **The wrap cap is computed.** `EXCERPT_MAX_CHARS + measured framing`, so a field added to the
   block cannot silently re-open the truncation. Labels are length-bounded and newline-scrubbed, so a
   hostile title can neither starve the corpus nor forge a second `Summary:` line.
5. **One cut, not two.** `selectCitedSurvivors` (filter-to-citable, then cap at `MAX_CITED_SOURCES`)
   runs **once**, before synthesis, and its result is the array handed to *both* the writer and
   persistence — so the writer can never see a source the gate was not given. Cutting before the
   writer rather than widening persistence is deliberate: the other direction would push
   `content_outputs.sources` past the ≈20KB/row and 24k-judge-budget envelope `EXCERPT_MAX_CHARS` is
   sized against. If that leaves nothing citable, the route returns `no_survivors` rather than
   writing a factual article with an empty `sources` array.

## Why this matters

The corpus split is invisible from either side. Read the writer's code and it is fetching a page.
Read the gate's code and it is judging a page. Nothing in either file says "a different page." The
only way it surfaces is a gate that refuses work you know is correct — and the natural response to
that is to weaken the gate, which is the one change that would have been actively harmful.

The general shape: **when a producer and a checker both consume "the resource", they must consume the
same bytes, not the same URL.** Same-sized windows, same extraction settings, and same-day fetches
are all approximations of parity, and every one of them false-blocks eventually. Parity has to come
from a shared value, not from two paths that agree today.

The prompt-budget half generalises too: **framing length is budget the payload cannot spend.** If a
block is truncated as a whole, every label in it is subtracted from the payload's allowance. Assuming
it fits is arithmetic luck the next field addition breaks — which is why the overhead here is
measured (`buildSourceBlock(sv, '').length`) rather than guessed at a round number.

## Guarding it

The load-bearing test is a **key-derived sentinel guard**, not a hardcoded field list: it walks the
candidate object's own keys, seeds a distinct sentinel into every non-identification string field,
and asserts none reaches the synthesis input. A field added tomorrow is covered the day it appears.

Proven non-vacuous by mutating the source one change at a time:

| Reverted | Tests red |
|---|---|
| U2 (corpus back to `raw_content`) | 12 |
| U3 (`Key facts:` restored) | 10 |
| U5 (flat 4,000 wrap cap) | 2 |

A guard that nobody has watched fail is a guard nobody has tested.

## Measuring it

Judge verdicts are **not** deterministic at temperature 0 — see
`docs/solutions/conventions/llm-judge-verdicts-are-not-deterministic-measure-rates.md`. Every number
here comes from `scripts/corpus-parity-harness.ts`, which:

- gathers retrieval + verification **once** per topic and caches it, so each trial varies exactly one
  thing (which corpus the writer read) and live pages cannot move under the comparison;
- keeps a **frozen replica** of the pre-fix block builder alongside the live one, and asserts they
  are byte-identical before the change lands — that is what makes the baseline a measurement rather
  than a memory;
- judges the misattribution control on **every** trial;
- **refuses to print a rate with n=1**;
- excludes judge *outages* from the rate instead of letting a fail-closed network error land in the
  block column and understate the fix.

It lives in `scripts/` and is deliberately not named `*.test.ts`: it makes real `safeFetch` calls and
real billed judge calls, and a file vitest collected would put live network traffic inside
`npm run test:run`.

## What it actually bought

Acceptance run: 23 topics × 3 trials × both conditions, one fixed evidence set, control judged every
trial.

| Condition | Publish rate | Control blocked | Always-pass | Mixed | Always-block |
|---|---|---|---|---|---|
| production (Tavily `raw_content` + `key_facts`) | **26/69 (38%)** | 68/68 (100%) | 6 | 5 | 12 |
| aligned (our verified excerpt, budgeted) | **37/69 (54%)** | 65/65 (100%) | 10 | 4 | 9 |

Paired per topic: **7 improved, 14 unchanged, 2 regressed.** The largest moves are the two that
defined the original complaint — *European Central Bank interest rate decision* and *US Federal
Reserve inflation outlook* both went **0/3 → 3/3**.

**Report the distribution, not the mean.** The mean hides the shape: this is not "everything lifted
to ~0.5". It is nine topics that never publish under either condition, plus a set that moves cleanly
from never to always. The nine are the residual, and they are a judge-calibration problem (ENG-171),
not a corpus gap — the writer literally cannot assert outside the window any more.

**Four honest caveats, because the alternative is the unfalsifiable claim this whole exercise
exists to avoid:**

0. **Both numbers were measured before the set-level fix, so 54% is a FLOOR, not the aligned rate.**
   The harness at acceptance time fed the writer `verification.verified` while judging only
   `toPersisted(…)` — the ≤5 cut — so on any topic with 6+ survivors it reproduced the R2 mismatch
   *inside the instrument*, and those trials could block on evidence the judge was never shown.
   Both conditions carried the artefact equally, so the 38% → 54% **delta** is sound; the absolute
   aligned rate is understated by an unknown amount. The harness now cuts once (and re-cuts a stale
   evidence cache on load), so ENG-171 re-measures on a correct instrument rather than inheriting
   this. Do not quote 54% as the post-ENG-170 ceiling.

1. **The famous "0/4 production baseline" is topic-specific.** It reproduces exactly — 0/16 at n=4 on
   the four topics that produced it — but over a broad 23-topic set the *same* production code
   publishes 38% of the time. "0% → 54%" would be a false headline. The honest one is
   **38% → 54% overall, 0% → 100% on the topics that defined the baseline.**
2. **Two topics regressed (2/3 → 0/3 and 1/3 → 0/3), and neither is an extraction shortfall** — both
   filled their window. With n=3 per topic and 4–5 topics observed flipping verdicts across
   *identical* trials in each condition, a single topic's per-topic delta is not separable from
   noise. The aggregate over 69 trials per condition is the reportable number; the per-topic column
   is a distribution, not 23 independent findings.
3. **Parse quality — Option 1's only genuine cost — did not show up.** 70 of 77 verified sources
   filled at least half the 4,000-char window; 7 fell short where the search provider's parse had
   ≥1.5× more text. The topics containing those thin sources show no systematic harm (the one
   carrying the thinnest extract, a CNBC video page, is on a topic that went 0/3 → 3/3). So KTD5's
   "no Tavily fallback, no thinness threshold" stands: nothing here justifies reintroducing
   divergence on exactly the sources most likely to produce it.

## Related

- `docs/solutions/conventions/llm-judge-verdicts-are-not-deterministic-measure-rates.md` — the
  measurement discipline every number here follows
- `docs/solutions/security-issues/bare-substring-dedupe-drops-verified-sources.md` — the other
  source-verification defect where a plausible-looking check silently did nothing
- ENG-135 (persisted-evidence window), ENG-170 (this), ENG-171 (U8 calibration — the residual)
- `docs/plans/2026-07-25-004-fix-eng170-writer-verifier-corpus-alignment-plan.md`
