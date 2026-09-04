---
title: "A finding that stops blocking stops being rendered — severity is a property of the decision, presence is a property of the record"
date: 2026-08-22
category: conventions
module: "src/lib/content/guideline-verdict.ts, src/lib/content/guideline-check-pass.ts, src/lib/content/guideline-compliance-report.ts, src/components/workspace/ContentDetailPanel.tsx, src/app/api/content-feed/[id]/detail/route.ts, src/app/api/content-feed/[id]/edit-text/route.ts"
problem_type: convention
component: service_object
root_cause: logic_error
resolution_type: code_fix
severity: high
applies_when:
  - "a policy change downgrades one input of a multi-input verdict from refusing to advisory, and some surface still renders that input inside a branch keyed on the refusing value"
  - "a stored decision column and the stored record that produced it have different lifecycles — the record deliberately survives an event (a body edit, a re-run, a clearance) that voids or rewrites the decision"
  - "writing the display condition for a diagnostic: the honest question is 'does this record still describe the thing on screen', never 'is this thing blocked'"
  - "a counting or reporting surface tallies a finding inside a switch on the verdict, so its denominator silently follows whatever the current blocking rules happen to be"
  - "the same session ships two changes to the same verdict — one that changes what the verdict means and one that changes when it is voided; the second can re-hide what the first just unhid"
symptoms:
  - "PR #645 made a word-band miss WARN instead of refuse, and ContentDetailPanel rendered the length lines inside `if (detail.guidelineVerdict === 'violated')` — every length warning would have vanished from the panel at merge while still being computed, stored in `guideline_check.lengthViolations`, and counted"
  - "the disappearance has no error, no empty state, and no failing test: the finding is still on the row, so nothing on disk says the operator stopped being told about it"
  - "it RECURRED in the same session — PR #646 (ENG-392) voided the verdict on a body edit (`violated` becomes `stale_after_violation`, the other live verdicts become `null`), which would have hidden the same warning again through a different mechanism, because `guideline_check` deliberately survives an edit"
  - "guideline-compliance-report.ts counted length inside `case 'violated'` of the verdict switch, so after the warn change it would have counted almost no length findings at all — a metric that reads as 'the problem went away'"
  - "the tempting inline predicate and the correct one look identical at the call site: `verdict === 'violated'` versus 'does this record describe the current body' agree on every row until the day the blocking rules change"
tags: [stored-verdict, guideline-check, advisory-flag, content-outputs, silently-does-nothing, publish-gate, eng-327, eng-392]
related_components:
  - "frontend_stimulus — src/components/workspace/ContentDetailPanel.tsx:1841, where the length lines now live in their own advisory section keyed on the finding's presence; the in-code comment at :1848-1850 names `guidelineVerdict === 'violated'` as the wrong condition so nobody re-derives it"
  - "src/lib/content/guideline-verdict.ts:112 — `guidelineRecordDescribesCurrentBody()`, the NAMED predicate; its docblock cites #645 as the bug this codebase already shipped once. Answers FALSE for null, `stale_after_violation`, and any unrecognised value"
  - "src/lib/content/guideline-check-pass.ts:101 — `verdictFrom`, the seam PR #645 changed: a length breach no longer returns `violated`"
  - "src/lib/content/guideline-compliance-report.ts:330 — the length tally moved OUTSIDE the verdict switch, which begins at :344"
  - "src/app/api/content-feed/[id]/detail/route.ts:316 — the read seam that gates `guidelineLengthViolations` on the named predicate rather than on the verdict value"
  - "src/app/api/content-feed/[id]/edit-text/route.ts:165 — the write that voids the verdict on a body edit while leaving `guideline_check` intact; this asymmetry is what makes the record-vs-decision distinction load-bearing"
  - "docs/solutions/conventions/a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md — the direct predecessor; this doc is its mirror case, and ships the durable fix it declined"
  - "docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md — the same distinction reached from the schema side"
  - "PR #644, PR #645 (ENG-327), PR #646 (ENG-392) — all merged to main 2026-08-21 UTC"
---

# A finding that stops blocking stops being rendered — severity is a property of the decision, presence is a property of the record

**Severity is a property of the DECISION. Presence is a property of the RECORD.** A surface that reads the decision in order to decide whether to display the record goes silently quiet the moment the decision's rules change — while the finding is still computed, still stored, and still true.

## Context

This codebase runs a "§15" check over every generated article: an LLM judge reads the article against the publication's own standing rules, and a deterministic counter measures the article against the word band the client confirmed. The outcome lands in three columns on `content_outputs`, and the split between them is the thing this whole document turns on (`src/lib/content/guideline-verdict.ts:1-14`):

- `guideline_verdict` — **the decision.** One of five values, and the column a publish gate is *designed* to read. That gate is not shipped; see the standing correction at the end of this doc.
- `guideline_check` — **the record.** The diagnostic JSON behind the decision: the judge's outcome, the pre-repair outcome, the repair attempt, and (since PR #644) the word-band measure the decision was made with.
- `guideline_verdict_body_hash` — the body the pair was made about.

For most of §15's life those two moved together: a word-band miss produced `guideline_verdict = 'violated'`, exactly as a prose red-line breach did. So every surface that wanted to show "this piece is 749 words against a 400-word cap" could get away with rendering it inside `if (verdict === 'violated')`, and did.

**That coupling was deliberate, which is why it was load-bearing rather than lazy (session history).** The word band was routed into `guideline_verdict` *because* that column was understood as the blocking channel and the client had confirmed the band — an ENG-371 researcher warned the team off copying the pattern in as many words: *"yesterday's word-count band actually holds a breaching piece from publishing (a gate the client consented to), so our counter can't just copy its storage or sentence-cap breaches would silently block publishing, breaking the 'flag, never block' rule you set."* The standing decision was that `guideline_verdict` is a **reserved blocking channel** and advisory findings get their own column — which is exactly why ENG-326's requirements flag and ENG-371's writing-rule counter each got separate server-managed columns. The word band was the one advisory-shaped finding living in the blocking column, and PR #645 changed its severity without moving it out.

Then the policy changed. PR #645 (`fix: a word-band miss warns, it does not block (ENG-327)`, merged) deleted one line from `verdictFrom()` — the arm that returned `'violated'` on a length breach alone. The function is now the judge's outcome and nothing else (`src/lib/content/guideline-check-pass.ts:101-111`, with the reasoning in the docblock at `:81-100`: a prose red line is a line the publication will not cross, a word band is a target, and refusing on it had made one client read 75% blocked on three pieces the judge passed `compliant`).

Nothing about the finding changed. `validateArticleLength` still runs on every pass (`src/lib/content/guideline-check-pass.ts:151`), the repair still tries to hit the band, and the measure is still written into the record on every branch (`:168`, `:219`, `:243`). What changed was one enum value on a different column — and had the surfaces been left alone, every length warning in the product would have vanished on deploy, with no error, no failing test, and nothing in the logs. The only observable would have been absence.

**The trap then repeated within the same session, through a completely different mechanism.** PR #646 (`fix: void the §15 verdict when the body it judged is replaced (ENG-392)`, merged) made a body edit void the verdict: `violated` becomes `stale_after_violation`, and the other live verdicts become `NULL` (`src/lib/content/guideline-verdict.ts:305-314`; a never-judged or already-stale row short-circuits and is left alone at `:308-309`). `guideline_check` deliberately survives that edit as forensics — so the stored length measure now routinely outlives the body it counted. The correct gate for the warning is real, but it is not the obvious one, and the obvious one is the bug from #645 wearing a different hat.

**Void-on-edit was never designed for a finding that survives the edit (session history).** Its ancestor was approved on 2026-08-17 as a queue-drain fix, from an adversarial review of the ENG-326 plan that raised two forks: a stamp must never describe prose that no longer ships, and *"the flag has no exit — once a piece is flagged, no edit or human look can ever clear the badge, so the queue only grows."* Both motivations assume **the edit is what fixes the piece**. Neither contemplated a finding that is still true afterwards — which is precisely the case a stored length measure presents.

Twice in one session. Once by severity change, once by verdict voiding. Both would have silently hidden a live, stored, still-true finding. That recurrence is the reason this is a rule and not an anecdote.

**And it was not the first time — it is the third (session history).** During the ENG-370 attention-panel build on 2026-08-21, the implementer caught the same hazard mid-flight: *"a word-band breach stores `violated` with zero violation entries, so it currently renders no line."* The panel would have opened blank on the *majority* of live blocked pieces. That instance was keyed on the record's **type shape** rather than the verdict's value, but the failure is identical — a surface deciding whether to speak by consulting something other than whether the finding exists.

## Guidance

### 1. Render a finding off the finding's own record, never off the verdict it once produced

The panel's length section iterates the stored measure directly and consults no verdict at all (`src/components/workspace/ContentDetailPanel.tsx:1179-1186`):

```tsx
for (const [index, line] of (detail.guidelineLengthViolations ?? []).entries()) {
  lines.push({
    key: `guideline-length-${index}`,
    rule: line.redLine,
    detail: line.reason,
    action: `Trim or extend it to fit${orApprove}.`,
  })
}
```

The comment above it names the failure explicitly (`:1176-1178`): *"Reading `guidelineVerdict === 'violated'` here would have made every one of these lines vanish the moment length stopped blocking, silently un-warning the operator."*

#### Corollary: presence of the record does not imply presence of its fields

Section 1 says render off the record's presence. That is necessary and not sufficient — it answers "may I speak", never "do I have the words". A record can be present and truncated, and a surface that reads its non-null-ness as licence to dereference crashes instead of going quiet.

ENG-526 (PR #791) produced exactly that, in this same panel. A QA reader was widened with a fallback parse into a base schema; zod's default `z.object()` strips undeclared keys, so the reader returned a present, non-null object physically missing `slides`, `paletteStatus` and `version`. `CarouselQaDetails` branched on presence — correct by section 1 — and threw `Cannot read properties of undefined (reading 'replace')` on 254 of 277 gated production carousels. The fix narrows a second time, on a field the shape must carry (`'slides' in qa`), before dereferencing anything beneath it.

So the presence test has two halves: **is a record here**, and **is it the shape I am about to read**. The second is invisible across a serialization boundary — `tsc` verifies a declaration, never a payload. See [`../ui-bugs/a-fallback-parse-into-the-base-schema-strips-what-the-consumer-dereferences.md`](../ui-bugs/a-fallback-parse-into-the-base-schema-strips-what-the-consumer-dereferences.md).

### 2. Give the finding its own transport field — do not merge it into the blocking list

PR #644 first stored the measure and, correctly for the policy of the hour, merged it into `guidelineViolations` alongside the judge's prose violations. PR #645 split it back out into `guidelineLengthViolations` as its own response field (`src/app/api/content-feed/[id]/detail/route.ts:282-284`, shipped at `:341`). The reason is in the comment at `:267-273`: an advisory finding inside the list the panel renders under "this stops it publishing" tells an operator to fix something that is not holding anything up.

Sharing a channel is how severity coupling gets reintroduced by accident. A finding with a different severity needs a different field.

### 3. When a render genuinely must consult the verdict, do it through a NAMED predicate

Section 1 does not mean "never read the verdict". It means the verdict is only ever the answer to a *different* question, and that question must be spelled out in a function name. PR #646 added exactly that (`src/lib/content/guideline-verdict.ts:112-115`):

```ts
export function guidelineRecordDescribesCurrentBody(verdict: string | null | undefined): boolean {
  if (verdict == null || verdict === 'stale_after_violation') return false
  return (GUIDELINE_VERDICT_VALUES as readonly string[]).includes(verdict)
}
```

Its docblock (`:102-110`) is the durable half of the guidance: *"the obvious-looking inline condition for that (`verdict === 'violated'`) is a bug this codebase already shipped once… The honest question is not 'is this piece blocked' but 'does the measurement still describe this text', and those two come apart precisely because a band miss no longer blocks."*

The call site reads as the question, not the value (`src/app/api/content-feed/[id]/detail/route.ts:282`), and the note above it says so in as many words: *"`guidelineRecordDescribesCurrentBody` is the question — NOT 'is it blocked', which is the coupling #645 removed"* (`:280-281`).

A named predicate also fails safely under future change. When a sixth verdict value arrives, there is one function to reason about instead of N inline comparisons that each silently pick a side.

### 4. Count findings outside the severity switch

Aggregation has the same defect in a cheaper-to-miss form. The compliance report increments its length counters on **every judged row**, before the verdict switch it does not participate in (`src/lib/content/guideline-compliance-report.ts:284-293`; the switch begins at `:298`). The comment at `:273-283` states the load-bearing reason: counting under `case 'violated'` would count almost none of them, and a piece can equally be over the cap with a clean judge verdict or inside the band and blocked on prose — independent facts the report must keep independent.

The counters also stay out of the headline rate: `blockRate` is `violated / measured` (`:340`), and `lengthFlagged` / `lengthOver` / `lengthUnder` / `worstOverBy` / `worstUnderBy` ship as their own measures (`:348-354`).

**This one has a documented cost, not just a theoretical one (session history).** During the ENG-313 block-decision planning on 2026-08-21, the same conflation forced a plan change: *"The block-rate number mixes two different blockers. A 'violated' verdict can come from the word-count length check alone, not the AI judge — and those rows show an empty violation list (39% of all blocked rows look like this). The memo must split the block rate into 'judge said so' vs 'length rule said so', or we'd be judging the AI on blocks it never made."* A counter keyed on the verdict cannot answer which check fired, because the verdict is where the two checks were flattened together.

## Why This Matters

This class of bug has three properties that make it worse than an ordinary regression:

**It is silent by construction.** No exception, no log line, no red test. The computation still runs, the record still persists, and every unit test of the *computation* still passes. Only the rendering is gone, and absence has no stack trace.

**It survives review.** The diff that causes it usually does not touch the surface at all. PR #645's one-line deletion in `verdictFrom` is, read alone, obviously correct. The damage lives in three surfaces the deletion itself says nothing about — the panel, the detail route and the compliance report — plus two analysis scripts, and a reviewer reading the deletion has no prompt to go find them.

**It inverts the product's promise.** The stated intent of #645 was to *stop over-blocking while keeping the report*. The docblock is explicit that the refusal was all that was dropped, and warns that *"a band that is silently unenforced AND silently unreported would be the R2 failure one seam over"* (`src/lib/content/guideline-check-pass.ts:96-99`). The severity-coupled surface would have delivered precisely that: a rule quietly dropped in both directions at once, while the ticket read "shipped".

**Two independent verification passes can each walk past it (session history).** In the 2026-08-21 work on the predecessor problem, a review found that *"the ENG-371 researcher examined the write side and asked only 'does it block?' The ENG-370 plan-checker examined the read side and asked only 'is the data there?' — and for the rows it sampled, it was. Neither crossed the two questions."* The same run recorded the more uncomfortable finding: *"Nobody ever decided not to store the measurement. The question was never asked. It's a gap, not a considered tradeoff."* Decision-versus-record coupling lives exactly in the seam between two reviewers who each own one side.

The recurrence is the strongest argument. Two different mechanisms, hours apart, in one subsystem — and a third instance a day earlier. Anything that can be reached by three independent routes will be reached again by a fourth, and the only prevention that survives the fourth route is the one that does not depend on remembering the first three — a named predicate whose name asks the right question is that; a correctly-written inline condition is not.

## When to Apply

Apply this wherever a system computes a finding and separately derives a severity, status, or decision from it. The concrete shape to look for is a display or count guarded by a comparison against the decision:

```
if (status === 'error') { render(result.details) }
if (level >= BLOCKING) { showFindings() }
switch (verdict) { case 'failed': countFindings() }
```

Specific triggers:

- **Any change to a severity mapping, threshold, or enum** — a rule downgraded from error to warning, a lint rule moved to advisory, a check made non-gating, a flag put behind detect-only. Before merging, enumerate every read of the severity value and ask of each: *would this still be right if the finding stopped producing this severity tomorrow?*
- **Any change that voids, expires, or invalidates a decision** while leaving its record in place — cache invalidation, stale-marking on edit, TTL expiry. The record now outlives its subject, and each consumer needs a deliberate answer to "does this record still describe the thing on screen?", which is a *different* question from "did it pass".
- **Adding a new value to a decision enum.** Every inline `=== 'x'` has silently picked a side for the new value. A named predicate has one place to update.
- **Building any counting or reporting surface over gated findings.** Ask whether the counter sits inside the severity branch. If it does, it is measuring the gate, not the finding — the same class as the ENG-368 denominator trap this repo already documented.
- **Reviewing a small, obviously-correct diff to a decision function.** That is the shape this bug ships in. The correct review action is to grep every reader of the column the function writes, not to re-read the function.
- **Moving a finding across the advisory/blocking boundary without moving its storage.** If the column it lives in is reserved as the blocking channel, changing the severity alone leaves the coupling in place for the next reader to trip on.

It does **not** apply to publish/deny gates themselves. The publish gate *should* read the verdict — `isRefusingGuidelineVerdict` (`src/lib/content/guideline-verdict.ts:124-126`) is a severity read and is correct, because refusing is genuinely a question about the decision. The rule is about surfaces that *report*, *display*, or *count*, which are questions about the record.

## Examples

### Rendering — before and after (PR #645, `ContentDetailPanel.tsx`)

Before, the only length copy on the panel lived inside the blocking branch:

```tsx
if (detail.guidelineVerdict === 'violated') {
  for (const violation of violations.entries()) { /* prose red lines */ }
  if (violations.length === 0) {
    lines.push({ key: 'guideline-length', rule: 'This piece is outside the article length…' })
  }
}
```

After, that branch survives only as an explicitly-labelled legacy path for rows written before 2026-08-22, whose measure was never stored (`:1063-1080`) — and the live warning is its own presence-keyed section 5 (`:1169-1186`), reproduced under Guidance §1.

### Transport — before and after (PRs #644 → #645, `src/app/api/content-feed/[id]/detail/route.ts`)

PR #644 shipped the measure merged into the blocking list, correct for a policy where a band miss blocked:

```ts
const guidelineViolations = [
  ...(row.guideline_check?.final?.violations ?? []).map(/* … */),
  ...(row.guideline_check?.lengthViolations ?? []).map(describeArticleLengthViolation),
]
```

PR #645 split it out; PR #646 then gated the split field on the named predicate (`:282-284`):

```ts
const guidelineLengthViolations = guidelineRecordDescribesCurrentBody(row.guideline_verdict)
  ? (row.guideline_check?.lengthViolations ?? []).map(describeArticleLengthViolation)
  : []
```

Note what the gate is *not*: not `=== 'violated'`, not `!== 'stale_after_violation'` written inline, not `!isRefusingGuidelineVerdict(...)`. It is a function whose name is the question.

### Counting — the shape to avoid, and the shape shipped

Avoid:

```ts
switch (row.guideline_verdict) {
  case 'violated':
    for (const lv of row.guideline_check?.lengthViolations ?? []) lengthFlagged += 1
    break
}
```

Shipped (`src/lib/content/guideline-compliance-report.ts:284-293`), above and outside the switch:

```ts
for (const lv of row.guideline_check?.lengthViolations ?? []) {
  lengthFlagged += 1
  if (lv.code === 'article_words_over') {
    lengthOver += 1
    worstOverBy = Math.max(worstOverBy, lv.actual - lv.max)
  } else {
    lengthUnder += 1
    worstUnderBy = Math.max(worstUnderBy, lv.min - lv.actual)
  }
}
```

The only verdict read that remains before it is the `null` skip at `:267-270`, which counts un-judged rows as their own share rather than dropping them — itself an instance of the same principle: absence gets a name instead of silently deflating a denominator.

### Pinning it — a test whose name states the regression, mutation-proven

`src/components/workspace/ContentDetailPanel.test.tsx:618` — *"a word-band miss WARNS on a piece the verdict passed — the regression that would un-warn everyone"*. It feeds `guidelineVerdict: 'compliant'` with `guidelineViolations: []` and a populated `guidelineLengthViolations`, then asserts the warning renders with a trim action and no blocking copy (`:622-637`). A mutation was run to prove the test bites: re-adding the verdict check kills exactly that test.

The #646 half is pinned at `src/app/api/content-feed/[id]/detail/route.test.ts:194-222` — *"WITHHOLDS the length warning once the verdict is voided (%s) — the count is about text that is gone"*, run over both `'stale_after_violation'` and `null`, with the sibling test at `:161-192` asserting the warning DOES travel on a `compliant` row. The pair is what makes the predicate non-vacuous: one test proves it does not over-hide, the other proves it does not over-show.

### The rule, in one line

> Render and count off the record. Decide off the verdict. When a render must consult the verdict, put the question in a function name — because the inline condition someone writes instead is always the severity check, and the severity is the thing that changes.

## Related

- [`a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md`](./a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md) — **the direct predecessor, and this doc is its mirror.** That doc documents the write-path omission (the decision is stored, its evidence is not, so an evidence-iterating display renders nothing) and explicitly declined the durable fix of adding the breach to `GuidelineCheckRecord`. PR #644 took it, and that doc has since been rewritten to record the resolution (*"`GuidelineCheckRecord` makes the line concrete and removes the inference entirely. It was held back…"*), along with the delete-the-inference-comment obligation this work discharged. **Several of its factual claims are now stale; see the refresh note below.**
- [`an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md`](./an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md) — the same advisory-versus-blocking distinction reached from the schema side. Its "Approaches rejected" block names the length arm as the exception that did not honour its persistence rule; #644 and #645 closed that exception.
- [`a-repair-layer-is-a-liability-on-a-judge.md`](./a-repair-layer-is-a-liability-on-a-judge.md) — the counter-surface precedent: *"an outcome enum is only as honest as the last function that can overwrite it."* Its `verdictFrom` history is the same #645 change, and that doc already carries the correction.
- [`a-correct-skip-must-record-that-it-skipped.md`](./a-correct-skip-must-record-that-it-skipped.md) — the family root. That rule says whatever a decision reads, the record must carry. This doc adds the read-side corollary: a present record still reads as absent when the surface gates on the decision.
- [`a-hash-that-binds-two-seams-must-be-tested-across-both.md`](./a-hash-that-binds-two-seams-must-be-tested-across-both.md) — `guideline_verdict_body_hash` is the other mechanism answering "does this verdict still describe this body". Its body carries the same PR #586 standing note this doc's correction states.
- [`../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md`](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md) — same class, different subsystem: a predicate that proxies for the real question and silently stops answering it.
- [`../security-issues/approval-void-wrong-column-legacy-review-status.md`](../security-issues/approval-void-wrong-column-legacy-review-status.md) — structural analogue of failure mode (b): two columns describing one currency question, drifting apart on a body edit.

**⚠ One standing correction for every doc in this family.** The §15 verdict does **not** block publishing today. `isRefusingGuidelineVerdict` has zero callers outside its own definition (`src/lib/content/guideline-verdict.ts:124`), `publish-guideline-gate.ts` is not in the tree (PR #586 closed unmerged), and all six publish surfaces gate on `blockedByApprovalGate` — workspace plus `review_status` — without reading the column. A `violated` verdict drives a card badge, a feed filter and this panel. Docs in this directory that say the column refuses at publish are describing a gate that was never merged.
