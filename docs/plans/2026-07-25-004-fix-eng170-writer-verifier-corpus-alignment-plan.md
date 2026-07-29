---
title: "fix: Writer/verifier corpus alignment (ENG-170)"
type: fix
date: 2026-07-25
topic: writer-verifier-corpus-alignment
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
origin: docs/plans/2026-07-25-002-fix-u8-claim-check-evidence-plan.md
issue: ENG-170
---

# fix: Writer/verifier corpus alignment (ENG-170)

## Goal Capsule

- **Objective:** Make the corpus the writer drafts from and the corpus U8 judges the *same
  text by construction*, so a correctly-sourced factual piece stops being refused for
  evidence the gate never saw.
- **Baseline to beat:** the production writer (Tavily `raw_content`) publishes **0/4**.
  Reading our verified excerpt instead measured **2/4**; with ENG-135's post-fix 4k
  evidence, **3/8 (~37%)**. Misattribution controls block **8/8** throughout.
- **Not this plan's job:** raising the absolute pass rate to the operator bar. The residual
  after corpus alignment is U8's own calibration — ENG-171.
- **Open blockers:** none.

---

## Problem Frame

Two different renderings of the same page reach two different consumers:

- **The writer** drafts from Tavily's parse. `research-topic.ts:192` sets
  `summary: r.raw_content ?? r.content`, and `research-topic.ts:370` passes that as
  `Summary:` into the synthesis prompt.
- **U8** judges our own `safeFetch` + cheerio extract of the same URL, persisted as
  `content_outputs.sources[].excerpt` and read at publish time with no re-fetch (KTD15).

A fact present in one and absent from the other — paywalled tail, JS-rendered content, an
A/B layout variant, a different snapshot moment — makes the writer state something true
that the gate cannot substantiate. ENG-135 made the persisted window topic-relevant and
4,000 chars, which narrows the gap but cannot close it: **a perfect window over the wrong
corpus still false-blocks.**

### What the code read added to the ticket's framing

**1. Verification already runs before the writer, so the fix is structural, not additive.**
`verifySources` is `research-topic.ts:328`; synthesis is line 380. `sv.excerpt` — our
verified text, already 4,000 chars — is in scope at the synthesis site and simply unused.
No extra fetch, no added latency, no schema change.

**2. The topic-vs-claims window problem is a symptom of the same cause, not a second bug.**
ENG-135's residual was that `selectRelevantExcerpt` scores the window against the *research
topic* while U8 judges the *body's claims* (measured: a Yamal-focused body with
`hasYamal=false` on every excerpt). That mismatch is only reachable because the writer reads
a *larger, different* corpus and can therefore assert things outside the window. Once the
writer's corpus **is** the persisted excerpt, a *verbatim factual assertion* outside the window
becomes structurally impossible. It does not make every out-of-window sentence impossible: the
writer can still combine, infer, and frame, producing interpretive prose that lives in no
excerpt. That residual is real — and it is exactly ENG-171's calibration problem, not a corpus
gap. This fix retires the corpus half of both symptoms and no more.

**3. There are three writer-only channels, not one.** The ticket names `Summary:`. But
`Key facts:` (line 371) comes from the Tavily/Grok search response (`research-topic.ts:252`)
and `Title:` from page metadata. Neither is visible to U8. A fact reaching the writer
through `key_facts` produces exactly the same false block.

**4. The per-source block is already silently truncating.** `wrapUserContent('web_source',
block, 4000)` → `sanitizeForPrompt` → `.slice(0, maxLength)` slices the **whole block**,
framing included. `Title:` + `Source:` + `URL:` + the field labels consume budget the
excerpt cannot spend, so a full-length excerpt loses its tail and `Key facts:` is cut
entirely. This is the same bug class ENG-135 fixed inside `buildVerifiedSet` — and it means
today's writer is *already* reading a head-truncated Tavily body, which independently pushes
asserted facts outside our window.

---

## Requirements

- **R1.** Every field of the per-source synthesis block that can carry a factual assertion is
  derived from the text U2 verified and persisted — not from a search-provider parse.
- **R2.** The writer's per-source text is the *same string* that lands in
  `content_outputs.sources[].excerpt`, so "what the writer read" and "what was verified" are
  equal by construction rather than by approximation.
- **R3.** No writer-visible field is silently truncated by the prompt-block budget. The
  excerpt's allowance is computed against measured framing overhead, not assumed.
- **R4.** The prompt-injection posture is unchanged in **kind**, and the plan says plainly that
  it changes in **volume**: U5 raises the per-source wrap cap, so more attacker-influenced page
  text reaches the synthesis prompt than before. That is a deliberate consequence of feeding the
  writer a full 4,000-char excerpt, not an oversight. The properties that actually carry the
  safety are what must hold, and each is asserted: per-source text stays inside
  `wrapUserContent('web_source', …)`; it stays subject to the strip-list so a page cannot close
  the wrapper and inject instructions; no new trust boundary is introduced (the text was already
  untrusted page content, merely from a different fetch); and the page title stays a data field
  inside the block rather than an interpolated markdown heading.
- **R5.** The change is measured, not asserted — repeated trials on a fixed evidence set with
  the misattribution control judged every trial.
- **R6.** AE7 detection does not regress: genuinely misattributed pieces still block.

---

## Key Technical Decisions

**KTD1 — Option 1 (writer reads our verified text), not Option 2 (persist and judge both).**
*(session-settled: user-directed — chosen over "persist and judge both corpora": Option 2
roughly doubles `content_outputs.sources` size and the U8 prompt and needs a rule for which
corpus an outlet attribution is checked against, while Option 1 is a field swap against a
value already in scope and makes the two corpora identical rather than merely overlapping.)*

**KTD2 — Close all three channels, not just `Summary:`.** *(session-settled: user-directed.)*
`key_facts` is dropped from the block rather than re-derived — it is a search-provider
summary with no verified counterpart, and synthesizing one would be inventing evidence.
`Title:` is retained but explicitly reclassified as identification metadata, never a factual
source (see KTD4).

**KTD3 — Budget the excerpt against measured framing, mirroring `buildVerifiedSet`.** Compute
the framing length explicitly and size the wrap cap as `EXCERPT_MAX_CHARS + framing`, rather
than leaving a 4,000-char excerpt to be silently clipped inside a 4,000-char block budget.
ENG-135's lesson: *framing length is budget the excerpt cannot spend*, and assuming it fits
is arithmetic luck that the next field addition breaks.

**KTD4 — `Title:` stays, and is not a corpus channel.** The writer needs it to tell sources
apart and to attribute correctly. It is page-controlled text already, already inside the
wrapper, and dropping it would degrade attribution — the thing AE7 tests. It is not a
divergence channel in the R1 sense because it carries identification, not assertions. The U4
guard treats it as an explicit, named exception so that a *fourth* channel cannot appear by
accident under cover of this one.

**KTD5 — No Tavily fallback when the excerpt is thin, and no thinness threshold either.**
Falling back to `raw_content` for short excerpts would silently reintroduce divergence on
exactly the sources most likely to produce it. A source that passed U2 verification already
substantiated the topic; if its extract is too thin to write from, the correct outcome is that
it contributes little, not that it smuggles in unverified text.

*Empty is already handled upstream, so there is no gap to close.* `verify-sources.ts` throws
`SourceRejection('empty_body')` at `:507` and `:525` whenever extraction yields no text, so a
page we cannot extract never becomes a survivor and never reaches the writer at all — verified
against the code, not assumed. What remains is only the **thin-but-non-empty** case, and that
needs no threshold: a short excerpt is a source that contributes little, which is precisely the
outcome this KTD wants.

A minimum-excerpt rejection code was considered and rejected: it would cut source recall and
can push a marginal run into the `no_survivors` 422, which is a worse operator outcome than a
thin source. Omitting a thin source from the writer's block while still persisting and citing
it was also considered and rejected outright — that produces a piece citing a source the writer
never read, which is a provenance lie of exactly the class U8 exists to catch.

Revisit only if U6 measurement shows thin extracts are common enough to hurt article quality.

**KTD6 — Skip the ticket's 15-run diff study.** *(session-settled: user-directed — chosen
over running it first.)* Its question — "is the divergence real and directional?" — is
already answered by ENG-135's 0/4 → 2/4 measurement. The measurement budget goes to U5's
repeated acceptance run, which is needed regardless. The one genuinely open cost (parse
quality) is folded into U5 rather than studied separately.

---

## High-Level Technical Design

```mermaid
flowchart TB
  subgraph TODAY["Today — two corpora"]
    T1[Tavily search] -->|raw_content| T2["candidate.summary"]
    T1 -->|search response| T3["candidate.key_facts"]
    T2 --> T4["synthesis block<br/>Summary: / Key facts:"]
    T3 --> T4
    T4 -->|"wrapUserContent(...4000)<br/>slices WHOLE block"| T5[Writer drafts body]
    U1F[safeFetch + cheerio] --> U2F["selectRelevantExcerpt<br/>scored vs TOPIC"]
    U2F --> U3F["sources[].excerpt"]
    U3F --> U4F[U8 judges body]
    T5 --> U4F
    U4F -->|"claim present in Tavily parse,<br/>absent from our excerpt"| BLOCK["BLOCKED<br/>0/4"]
  end

  subgraph AFTER["After — one corpus"]
    A1[safeFetch + cheerio] --> A2[selectRelevantExcerpt]
    A2 --> A3["sv.excerpt"]
    A3 --> A4["synthesis block<br/>Summary: sv.excerpt<br/>(key_facts dropped)"]
    A3 --> A5["sources[].excerpt<br/>(same string)"]
    A4 -->|"budgeted: EXCERPT_MAX + framing"| A6[Writer drafts body]
    A6 --> A7[U8 judges body]
    A5 --> A7
    A7 -->|"writer could only assert<br/>what the gate can see"| PASS["Residual = U8 calibration<br/>ENG-171"]
  end
```

The load-bearing property is the shared node: `sv.excerpt` feeds **both** the writer and the
persisted evidence. Today those are two different strings derived from two different fetches
of the same URL.

---

## Implementation Units

### U1. Corpus-parity measurement harness

**Goal:** A repeatable way to measure publish rate on a fixed evidence set, so U5 can prove
improvement rather than assert it.

**Requirements:** R5, R6.

**Dependencies:** none. Do this first — it is how every later unit is judged.

**Files:**
- `scripts/corpus-parity-harness.ts` (new — **deliberately outside any `__tests__` tree and not
  named `*.test.ts`**: this makes real `safeFetch` calls and real paid judge calls, so a file
  vitest collects would put live billed network traffic inside `npm run test:run`. Confirm the
  path is not matched by the vitest `include` globs before writing it.)
- `docs/solutions/` writeup on completion

**Approach:** Drive real `safeFetch` + real judges from a throwaway runner with `.env.local`
sourced, the way ENG-135's R-A regression run was done. Fix the evidence set (a stored set of
verified source rows) so the only variable is the writer's corpus. Judge the misattribution
control on **every** trial, not once per batch. Report per-condition pass rates with trial
counts, never a single verdict.

**Patterns to follow:** ENG-135's live-tail runner — the one that caught a U2 source-recall
regression 2,790 unit tests could not.

**Execution note:** Build the harness against the *current* code and reproduce the known
0/4 baseline before changing anything. A harness that cannot reproduce the documented
baseline is measuring something else, and every later number inherits that error.

**Test scenarios:**
- Reproduces the documented production baseline (0/4) on the fixed evidence set.
- The misattribution control blocks on every trial (expect 8/8-shaped behavior).
- Running the identical condition twice yields *different* per-trial verdicts at least
  sometimes — the harness must not hide judge non-determinism, since concealing it is what
  produced two public corrections during ENG-135.
- Reports trial count alongside every rate; a rate with n=1 is refused rather than printed.

**Verification:** The harness reproduces 0/4 for the production condition, with n ≥ 4.

---

### U2. Writer drafts from the verified excerpt

**Goal:** `Summary:` carries `sv.excerpt` instead of Tavily's `raw_content`.

**Requirements:** R1, R2, R4.

**Dependencies:** U1.

**Files:**
- `src/lib/ai/research-topic.ts` (the synthesis block, ~line 356–378)
- `src/lib/ai/__tests__/research-topic.test.ts`

**Approach:** The survivor object already carries both: `sv.candidate` (Tavily) and
`sv.excerpt` (ours). Swap the field. Leave the `wrapUserContent('web_source', …)` wrapper and
the `Title:`-as-data-field treatment exactly as they are — the text was untrusted page content
before and still is, so R4 holds without further work.

**Patterns to follow:** the existing block construction; do not restructure it.

**Test scenarios:**
- The synthesis input contains the verified excerpt for each survivor and does **not** contain
  that source's Tavily `raw_content` — assert both directions, since asserting only the
  presence of the excerpt would pass while `raw_content` was still included.
- A survivor whose `excerpt` and `candidate.summary` differ produces a block carrying the
  excerpt (guards against the swap being written but shadowed).
- Per-source text remains inside `<web_source>` delimiters.
- A page title containing `</web_source>` is still neutralized — R4 regression guard.
- The string placed in the block **before wrapping** is `===`-identical to the string persisted
  at `research-topic.ts:427`'s excerpt field. **This is R2's real assertion** — parity by
  construction, not by resemblance. Assert it pre-wrap: `sanitizeForPrompt` strips tags and
  collapses whitespace, so a post-wrap `===` comparison is the wrong test and would fail for
  reasons unrelated to R2.
- **Covers KTD5.** A survivor with a *thin* excerpt (~200 chars) still contributes that excerpt
  verbatim, and its `candidate.summary` is still absent from the block. This is what makes
  "no fallback, no threshold" an asserted property rather than a stated intention — the obvious
  future "helpful" edit is a `sv.excerpt.length < N ? s.summary : sv.excerpt` ternary, and this
  scenario is what turns that red. (Truly-empty needs no scenario here: `empty_body` rejects it
  at verify time, so it never reaches this code path.)

**Verification:** Writer and persisted evidence are the same string for every survivor, asserted
at the pre-wrap block. End-to-end parity (nothing lost to the block budget) is U5's verification,
not this one — see the sequencing note there.

---

### U3. Close the remaining writer-only channels

**Goal:** Remove `Key facts:` from the synthesis block and pin `Title:` as identification-only.

**Requirements:** R1, R4. **KTD2, KTD4.**

**Dependencies:** U2.

**Files:**
- `src/lib/ai/research-topic.ts`
- `src/lib/ai/__tests__/research-topic.test.ts`

**Approach:** Drop the `Key facts:` line. It is a search-provider summary with no verified
counterpart, so it cannot be re-derived without inventing evidence. Keep `Title:` and comment
it as identification metadata that must never be treated as a factual source, so the next
reader does not "helpfully" restore symmetry by feeding it back in.

**Test scenarios:**
- A survivor with a populated `key_facts` array produces a block containing none of those
  strings.
- Dropping `key_facts` does not change source ordering or count in the synthesis input.
- `Title:` is still present and still inside the wrapper.

**Verification:** No block field except `Title:`/`Source:`/`URL:` originates outside the
verified extract.

---

### U4. Structural guard against a fourth channel

**Goal:** Make it *fail a test* to add a writer-visible field sourced from anywhere but the
verified extract.

**Requirements:** R1.

**Dependencies:** U2, U3.

**Files:**
- `src/lib/ai/__tests__/research-topic.test.ts`

**Approach:** Build a survivor whose Tavily-side fields (`summary`, `key_facts`, and any other
`candidate` string field) are seeded with distinctive sentinel strings, and whose `excerpt` is
seeded with a different sentinel. Assert no Tavily sentinel appears anywhere in the synthesis
input. `Title:`/`Source:`/`URL:` are the named, explicit exceptions per KTD4.

**Execution note:** Seed the sentinels from the candidate object's own keys rather than a
hand-written list, so a *newly added* `candidate` field is covered the day it appears. A
hardcoded field list is exactly the vacuous-guard shape that has bitten this repo before.

**Test scenarios:**
- Sentinel-seeded Tavily fields do not appear in the synthesis input.
- The guard fails when U2's swap is reverted — assert this by construction, not by hope.
- Adding a new string field to the candidate fixture is covered without editing the test.

**Verification:** Reverting U2 or U3 turns this test red.

---

### U5. Budget the excerpt against framing overhead

**Goal:** Stop the per-source block silently clipping the excerpt's tail.

**Requirements:** R3. **KTD3.**

**Dependencies:** none — and **land this before or with U2.** The truncation exists *today*
against the Tavily body; it is not introduced by the swap. But U2's payoff depends on it: a
4,000-char excerpt fed into a 4,000-char whole-block budget loses its tail to the `Title:` /
`Source:` / `URL:` framing, so measuring U2 before this lands measures a silently-truncated
condition and understates the fix. Sequencing this after U2 is the one ordering that produces a
misleading number in U6.

**Files:**
- `src/lib/ai/research-topic.ts`
- `src/lib/ai/__tests__/research-topic.test.ts`

**Approach:** `sanitizeForPrompt` slices the whole block, so `Title:` + `Source:` + `URL:` +
labels come out of the excerpt's 4,000. Compute the framing length explicitly and pass
`EXCERPT_MAX_CHARS + framingChars` as the wrap cap, mirroring `buildVerifiedSet`'s
water-filled per-source budget. Do not raise the cap by a round guessed number — the point is
that the overhead is *computed*, so the next added field cannot re-open the gap silently.

**Test scenarios:**
- A 4,000-char excerpt survives into the block **uncut** — assert the tail specifically, since
  a head-only assertion passes while the tail is missing.
- A long page title cannot starve the excerpt (the `MAX_OUTLET_LABEL_CHARS` failure mode from
  ENG-135, in a new location).
- The wrapper tags are still present and still well-formed after the cap change.
- Sanitisation (tag stripping, whitespace collapse) still applies at the new cap.

**Verification:** No survivor's excerpt is truncated at the default `EXCERPT_MAX_CHARS`.

---

### U6. Acceptance measurement and parse-quality assessment

**Goal:** Establish, with repeated trials, what U2–U5 actually bought — and whether Option 1's
one real cost showed up.

**Requirements:** R5, R6. **KTD6.**

**Dependencies:** U1–U5.

**Files:**
- `docs/solutions/` writeup
- Linear ENG-170, ENG-171 (record the new baseline on both)

**Approach:** Run the U1 harness across ≥20 distinct correctly-sourced articles, ≥3 trials
each, control judged every trial. Separately, sample the sources where our cheerio extract is
materially shorter or thinner than Tavily's parse and judge whether article quality degraded
— that is Option 1's only genuine cost and the only reason KTD5 would be revisited.

**Execution note:** Report the *distribution*, not just the mean. A fix that takes most
articles from 0 to 1 while leaving a hard tail at 0 is a different situation from one that
lifts everything to ~0.5, and only the second is a calibration problem for ENG-171.

**Test scenarios:** *Test expectation: none — this unit produces a measurement and a writeup,
not behavior. Its rigor lives in U1's harness assertions.*

**Verification:** A recorded pass rate with n per condition, a control at 100%, and an
explicit statement of the residual handed to ENG-171.

---

## Scope Boundaries

### Deferred to Follow-Up Work

- **U8 calibration against a labeled corpus (ENG-171).** The residual after corpus alignment.
  ENG-135 measured U8 blocking ~50% of pieces written from its *own* evidence — zero corpus
  gap by construction — so that share is the judge's bar, not this plan's problem.
- **Aligning U2's judged text with the persisted excerpt (ENG-135 KTD3).** Would make
  "persisted == verified" literally true on the verifier side too. Deferred there because it
  changes source recall; unchanged by this plan.
- **Re-windowing persisted evidence at publish time against the body's claims.** Not needed if
  U2 holds — the writer can no longer assert outside the window. Revisit only if U6 shows
  out-of-window claims surviving.

### Out of scope (decided against)

- **A Tavily fallback for thin excerpts** — KTD5. Reintroduces divergence exactly where it
  is most likely.
- **Backfilling already-blocked rows.** Fix-forward, per ENG-90 and ENG-135.
- **Widening `CLAIM_CHECK_ENABLED`** as a per-piece override. It remains the outage-only
  escape hatch.
- **Changing U8's instruction or bar.** That is ENG-171; doing it here would confound the
  measurement this plan exists to produce.

---

## Verification Contract

- `npx tsc --noEmit` clean apart from `main`'s known pre-existing test-file errors.
- `npm run test:run` green.
- U4's guard proven non-vacuous by reverting U2 and observing red.
- U1's harness reproduces the 0/4 production baseline before any change lands.
- U6's measurement: ≥20 articles × ≥3 trials, control judged every trial.

## Definition of Done

1. The writer's per-source text is `===`-identical to the persisted excerpt for every survivor.
2. No synthesis-block field except `Title:`/`Source:`/`URL:` originates outside the verified
   extract, enforced by a guard that fails when the swap is reverted.
3. A full-length excerpt reaches the writer uncut.
4. A repeated measurement clears **≥50% publish rate over ≥20 correctly-sourced articles, ≥3
   trials each**, with misattribution controls at **100%**. The 50% figure is ENG-170's own
   bar, set at the measured 2/4 ceiling for this change — not the operator bar. Stating a
   number matters: "a real improvement" is unfalsifiable, and this plan's whole argument is
   that unfalsifiable claims about judge behavior are how the last two corrections happened.
5. The residual is quantified and recorded on ENG-171.

**On the acceptance bar.** The operator-facing target is **≥85% publish rate over ≥20
correctly-sourced articles, ≥3 trials each, controls at 100%** — but that is the bar for the
**pair** (ENG-170 + ENG-171), not for this plan alone. ENG-170 provably cannot carry it: its
own ceiling was measured at 2/4. The 100% control figure is the non-negotiable half; X is a
throughput comfort target, and a control regression means the fix bought throughput by
weakening the gate, which fails regardless of X.

---

## Risks

- **Our extract is worse than Tavily's on some pages.** Option 1's only real cost. Article
  quality could drop where cheerio loses structure Tavily preserved. Mitigated by U6's
  parse-quality sample; KTD5 is revisited only on evidence.
- **Judge non-determinism swamps the effect.** Verdicts flip run-to-run at temperature 0, and
  the noise floor during ENG-135 was the same magnitude as the effect. Mitigated by U1's
  refusal to report n=1 rates.
- **The improvement is real but small.** Expected — 2/4 was the measured ceiling. The failure
  mode to avoid is concluding the *approach* failed and reaching for Option 2, when the
  residual is ENG-171's.
- **A future field re-opens a channel.** U4's key-derived sentinel guard is the mitigation;
  a hardcoded field list would not be.

## Open Questions

- Does dropping `key_facts` measurably hurt article quality? U6 answers it; the alternative
  (re-deriving key facts from the verified excerpt) is a follow-up, not a fallback.
- Is the ~4,000-char window the right size once the writer is bounded by it? Raising it costs
  U8 prompt budget on the other side — settle with U6's data, not by argument.

## Sources / Research

- `src/lib/ai/research-topic.ts` — `:192` Tavily `raw_content` → `summary`; `:252` `key_facts`;
  `:328` `verifySources` runs **before** `:380` synthesis; `:356–378` the per-source block;
  `:427` the persisted `excerpt_v` marker.
- `src/lib/ai/verify-sources.ts` — `EXCERPT_MAX_CHARS = 4_000`, `EXCERPT_VERSION = 2`,
  `selectRelevantExcerpt`, `extractHtmlText`, the `VerifiedSource` shape carrying `excerpt`, and
  the `RejectionReasonCode` taxonomy — `empty_body` thrown at `:507` / `:525` on `!text` is what
  makes KTD5's "no threshold" position safe rather than a gap.
- `src/lib/ai/prompt-safety.ts` — `sanitizeForPrompt` `.slice(0, maxLength)` on the whole
  block; `wrapUserContent` and the strip-list.
- `src/lib/content/claim-check.ts` — `buildVerifiedSet`'s water-filled per-source budget, the
  pattern KTD3 mirrors.
- `docs/plans/2026-07-25-002-fix-u8-claim-check-evidence-plan.md` — origin; Scope Boundaries →
  Deferred to Follow-Up Work names this work.
- ENG-135 measurements: 0/4 production, 2/4 excerpt-fed writer, 3/8 with post-fix evidence,
  controls 8/8. Methodology rule — never conclude a judge-based result from one trial.
