---
title: "A verdict column can store the decision without the evidence behind it — read the write path, not the record's type, then census the live shapes"
date: "2026-08-21"
category: "conventions"
module: "src/lib/content/guideline-check-pass.ts, src/lib/content/guideline-verdict.ts, src/lib/automation/pipeline.ts, src/lib/agent/effects/handlers/content.ts, src/app/api/content-feed/[id]/detail/route.ts, src/components/workspace/ContentDetailPanel.tsx"
problem_type: "convention"
component: "service_object"
symptoms:
  - "a content_outputs row carries guideline_verdict = violated while guideline_check.final.violations is an empty array — the row names no reason for its own block"
  - "HISTORICAL (fixed by PR #645): verdictFrom resolved violated on an ENG-317 word-band breach alone, ranked above the judge, and the breach was never written to the row"
  - "HISTORICAL (fixed by PR #644): lengthViolations reached four files and no insert — the repair prompt, the pass, the pipeline local, and the chat notice — its terminus rendered prose in a conversation an unattended run does not have"
  - "the record's TypeScript type reads as though the word band lands on the row; only the write path shows that just the decision does"
  - "7 of 18 blocked rows name nothing — but 7 of 11 on the single day the band has been live, and 0 before it, so the blank shape is the current majority rather than an edge case"
root_cause: "logic_error"
resolution_type: "code_fix"
severity: "high"
applies_when:
  - "about to render a stored diagnostic record as the explanation for a stored decision, treating the record's type as the list of what is on the row"
  - "a verdict is computed from two or more inputs and only some of them are persisted beside it"
  - "a downstream consumer iterates an array to build its output, so an empty array renders nothing and raises nothing"
  - "a plan or doc asserts that a rule lives inside a stored record — confirm it at the write site, never at the type declaration"
  - "writing empty-state copy where inventing a plausible number is worse than stating that the number was never saved"
related_components:
  - "frontend_stimulus — src/components/workspace/ContentDetailPanel.tsx, the attention panel that would have rendered nothing on the majority blocked shape"
  - "database — content_outputs.guideline_verdict and content_outputs.guideline_check, where the decision lands and the measure does not"
  - "agent_tooling — src/lib/agent/effects/handlers/content.ts, postGuidelineNotice, the only surface the breach ever reaches"
tags:
  - "stored-verdict"
  - "write-path-vs-type"
  - "empty-violations"
  - "shape-census"
  - "content-outputs"
  - "guideline-check"
  - "honest-empty-state"
  - "eng-370"
---

# A verdict column can store the decision without the evidence behind it — read the write path, not the record's type, then census the live shapes

> **⚠ STATUS, 2026-08-22: the instance described below is CLOSED. The method still stands; the facts about this row do not.**
>
> This doc's method — walk the write path, census the live shapes, partition by ship date — is why the gap was found, and is unchanged. But four of its factual claims were falsified the next day, so read the specifics as history:
>
> 1. **"The measure is genuinely not on the row" is no longer true.** PR #644 persists it: `GuidelineCheckRecord.lengthViolations` is written on all three record literals in `runGuidelineCheckPass` (`src/lib/content/guideline-check-pass.ts:168`, `:219`, `:243`), and the detail route exposes it as its own field, rendered at `src/components/workspace/ContentDetailPanel.tsx:1179`.
> 2. **A word-band breach no longer resolves `violated` at all.** PR #645 (ENG-327) deleted that arm — `verdictFrom` now begins at the judge's outcome (`:106`) and the length parameter is the unused `_lengthViolations` at `:103`. A band miss warns; it does not refuse.
> 3. **§3's inference is now legacy-only, and §4's honest line is superseded.** "Blocked with nothing named" can only be produced by a row written before 2026-08-22; the panel labels that branch as such. Live rows show the real count and limit.
> 4. **`stale_after_violation` is now producible.** PR #646 (ENG-392) wired `guidelineVerdictAfterBodyChange` at `src/app/api/content-feed/[id]/edit-text/route.ts:165`, so §2's "nothing in the tree calls it" no longer holds.
>
> 5. **The record gained a second finding class, four minutes after this banner was written.** PR #648 (ENG-384) added `evidence` to each violation and `ungroundedViolations` to the record: a violation whose quoted passage is absent from the judged body is moved there, kept for forensics, and excluded from the outcome. **§3's derivation is NOT broken by this** — an all-ungrounded verdict resolves to `compliant`, never to `violated` with an empty list, so "blocked with nothing named" still has exactly one meaning. What *is* now uncounted is the mirror shape: `compliant` **with** findings. This doc's census SQL cannot see it, and a companion query over `guideline_check->'final'->'ungroundedViolations'` is what would — the judge's over-fire rate lives there and no surface reads it today.
>
> **The durable fix this doc declined was taken, in PR #644** — see the closing section. The read-side hazard that taking it created is documented in its mirror, [a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md](a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md): once the measure was stored, every surface still keyed on `verdict === 'violated'` was one policy change away from going silently quiet.
>
> One thing this doc says that remains true and is worth carrying forward: **the §15 verdict does not block publishing.** `isRefusingGuidelineVerdict` has zero callers outside its own definition and `publish-guideline-gate.ts` is not in the tree (PR #586 closed unmerged).

## Context

ENG-370 (PR #634, merged 2026-08-21) put a plain-English panel on the content detail view: a piece that
cannot publish explains itself, one line per stored finding, each line naming the rule, the measurement,
and the one thing a person can do about it. It reads only records the pipeline already writes — the
§15 standing-rules verdict, ENG-326's structure check, ENG-371's cap counter, the sources gate — and
`buildAttentionLines` is pure by construction so that "a check with no record contributes NO line"
(`src/components/workspace/ContentDetailPanel.tsx:1026-1035`).

The plan's own key technical decision described the three length systems it had to keep distinct,
and placed one of them like this:

> KTD6. **Guidance copy keeps the three length systems distinct.** `article_requirements_check`
> (structure: paragraphs/summary), the ENG-317 word-count band (**inside the §15 record**), and
> ENG-371's `writing_rule_check` (sentence/paragraph caps + source minimum) get separate guidance-map
> entries
> — `docs/plans/2026-08-21-1604-feat-eng370-blocked-piece-attention-panel-plan.md:135`

Reading the type appears to confirm it. `GuidelineCheckRecord` is unmistakably the home of the §15
decision, it is heavily documented, and every other §15 fact does live on it
(`src/lib/content/guideline-verdict.ts:135-153`). What the type cannot show is that one of the
decision's two inputs is never written down:

```ts
export interface GuidelineCheckRecord {
  final: RedLineCheckRecord            // the judge's verdict
  preRepair: RedLineCheckRecord | null // the judge's verdict before the repair (KTD10)
  repair: GuidelineRepairRecord | null
  unenforcedCountable: string[]
  judgedAt: string
}
```

There is no length field, and there never was — and the phrasing that hid it survived into the
shipped tree, where the panel's own guidance-map docstring still records that "the ENG-317 word band
lives inside the standing-rules record" (`src/components/workspace/ContentDetailPanel.tsx:991`). That
sentence is true of the *rule* and false of the *measurement*, which is exactly the ambiguity this doc
is about. Meanwhile `verdictFrom` — the single function that produces the persisted verdict — ranks
the word band **above** the judge, and reads it first:

```ts
// src/lib/content/guideline-check-pass.ts:89-100
function verdictFrom(judged, lengthViolations, mutedRules): GuidelineVerdict {
  if (lengthViolations.length > 0) return 'violated'      // :94  ← before the judge is consulted
  if (judged.outcome !== 'violated') return judged.outcome // :95
  const blocking = judged.violations.filter((v) => !mutedRules.has(v.redLine))
  return blocking.length > 0 ? 'violated' : 'compliant'
}
```

So an article whose LLM judge came back `compliant` is still blocked when it misses the ENG-317 word
band (PR #624, merged 2026-08-20) — and the breach that blocked it goes nowhere near the row.
`runGuidelineCheckPass` returns it as a **sibling** of the record rather than a field on it
(`guideline-check-pass.ts:39-50`, the `lengthViolations` key at `:49`); `pipeline.ts` carries it in a
local (`:853`, assigned at `:2045`) and hands it back on the in-memory result object (`:2632`); the
insert writes only the record (`insertPayload.guideline_check = guidelineCheckRecord ?? null`,
`pipeline.ts:2302`). Its terminus is a chat message:

```ts
// src/lib/agent/effects/handlers/content.ts:413-419
for (const v of guideline.lengthViolations) {
  quoted.push(v.code === 'article_words_over'
    ? `- article length: ${v.actual} words, over this publication’s ${v.max}-word maximum`
    : `- article length: ${v.actual} words, under this publication’s ${v.min}-word minimum`)
}
```

The count and the bound exist for exactly the length of one `agent_messages.insert`, and even that
row's structured `metadata.guideline_violation` keeps only `rules: violations.map(v => v.redLine)`
(`content.ts:442-446`) — the numbers survive nowhere but the rendered prose, in a conversation an
unattended automation run does not have. The whole population of `lengthViolations` outside tests is
five files (`rg -n lengthViolations src`), four of them code that acts on it: the repair prompt that
describes it to a model (`src/lib/content/guideline-repair.ts:72`, four references, none a write), the
pass that computes it, the pipeline that carries it, and the chat notice. The fifth is the comment
ENG-370 itself added at `src/components/workspace/ContentDetailPanel.tsx:1066`, explaining the absence.
There is no insert and no update anywhere on that list.

The panel builds its §15 lines by iterating `detail.guidelineViolations`, which the detail route maps
straight off `guideline_check.final.violations`
(`src/app/api/content-feed/[id]/detail/route.ts:257`, consumed at `ContentDetailPanel.tsx:1048`). On a
length-blocked row that array is empty, so the loop produced **zero lines** — and the panel's own
emptiness guard (`ContentDetailPanel.tsx:1229`, `if (lines.length === 0 && !notChecked) return null`)
would then have removed the panel entirely from a piece the product is actively refusing to publish.

### How it survived two reviews (session history)

The breach's persistence was built, and then parked. ENG-327 wrote it — `lengthViolations` on the
check record, plus four report fields — and ENG-317's plan lists it under Scope Boundaries as
deliberately deferred: "The parked ENG-327 report code (`lengthViolations` on the check record, the
four report fields; preserved at `refs/backup/eng-586-closed-for-replan`, commit `a01a465a` — reachable from that
backup ref only, never from `main`, which is the point) — pick
up after caps exist" (`docs/plans/2026-08-20-2129-feat-eng317-article-length-control-plan.md:111`).
The publish hold was decided in the same document, and just as deliberately: a confirmed band
"does more than 'record'", so the piece is "saved but held back from publishing" — a consequence
that "would be a choice, not a surprise".

So both halves were choices. What nobody paired was the two: the decision to block shipped, the
decision to record why it blocked was deferred to a later ticket, and **nothing beside the code that
discards the value says the deferral happened.** The note lives in a plan file's scope-boundary list,
which is not a document anyone reading `verdictFrom` or `GuidelineCheckRecord` has any reason to
open. A deferral recorded only in the plan that deferred it is invisible to the next reader of the
code — and this is the second-order form of the rule this doc is about: a decision stored away from
the thing it governs is a decision the next person cannot find.

Two verification passes then walked past the gap inside twenty-four hours, each asking half the
question. An ENG-371 researcher mapping the band as a template for a new counter examined the
**write** side and asked only *does it block?* — concluding correctly that the band's storage must
not be copied, because a sentence-cap breach that silently blocked publishing would break that
plan's flag-never-block rule. An ENG-370 plan-checker examined the **read** side and asked only *is
the data there?* — reporting that "rules, quotes, reasons" were all stored and the panel's data was
ready to display. Both answers were true of the rows each looked at. Neither crossed the two
questions, and the crossing is where the defect lives.

The read-side answer was drawn from one row. On 20 Aug a live blocked article was pulled by SQL,
found to name its rule and quote its offending sentence, and the conclusion was written down as the
premise of the whole feature: *we already store the reason in plain English; we just don't show
it.* That is true of the judge's arm and false of the band's. A sample drawn from the arm that
stores its evidence cannot show you the arm that discards it — which is why §2 below is a census
and not a spot check.


## Guidance

**A type tells you the shape of a record. It cannot tell you which of the decision's inputs were
persisted.** Before you render a stored record as an explanation of a stored decision, do two things:
walk the decision function to enumerate every input it acts on, then census the live table for the
shapes the render path will actually meet.

### 1. Walk the decision, not the record

Start from the function that produces the stored value and list its parameters, not its return type.
Here that is one grep:

```bash
rg -n "function verdictFrom" -A 12 src/lib/content/guideline-check-pass.ts
```

Two inputs decide `'violated'`: `lengthViolations` and `judged`. Then check each input against the
record's fields. `judged` is stored (as `final`). `lengthViolations` is not on
`GuidelineCheckRecord` at all, and one more grep proves it is stored nowhere else:

```bash
rg -n "lengthViolations" src | grep -v '__tests__' | grep -v '\.test\.'
```

Four files, no write site. An input that appears in a decision and in no insert is a **decision whose
evidence is discarded** — and every surface that reads the row will be missing it.

### 2. Census the shape, and partition by when it appeared

A shape you have not counted is a shape you are guessing about. The pattern is a `filter` count of
"the record names nothing" over "the rows the surface will render":

```sql
select count(*) filter (where jsonb_array_length(
         coalesce(guideline_check->'final'->'violations','[]'::jsonb)) = 0) as named_nothing,
       count(*) as total_blocked
from content_outputs
where guideline_verdict in ('violated','stale_after_violation');
-- 2026-08-21, production: named_nothing 7, total_blocked 18
```

Group by the verdict as well, because the two refusing values do not render alike: a
`stale_after_violation` row with an empty list still produces a line (the panel substitutes a
fallback rule at `ContentDetailPanel.tsx:1081`), so only `violated` can yield the empty panel.
Splitting the population settles it — all 18 are `violated`, and `stale_after_violation` has no
rows at all, because at the time nothing in the tree called `guidelineVerdictAfterBodyChange` — its
definition was its only occurrence. Had the split come back mixed, the headline number would have
been wrong without the query being wrong. (**Since 2026-08-22 that is no longer so:** PR #646 wired
the helper at `src/app/api/content-feed/[id]/edit-text/route.ts:165`, so `stale_after_violation` rows
are producible and this partition must be re-run rather than reused.)

Then partition it. An all-time ratio understates a shape that a feature shipped last week started
producing, which is the ENG-368 denominator trap one surface over:

```sql
select created_at::date, count(*) total,
       count(*) filter (where jsonb_array_length(
         coalesce(guideline_check->'final'->'violations','[]'::jsonb)) = 0) blank
from content_outputs
where guideline_verdict in ('violated','stale_after_violation')
group by 1 order by 1 desc;
-- 2026-08-20 | 11 | 7
-- 2026-08-18 |  2 | 0
-- 2026-08-17 |  5 | 0
```

39% all-time, **64% on the only day the word band was live**, and zero before it. When this was
written the shape was not an edge case being deferred; it was the majority and rising. **As of
2026-08-22 it is zero, and it cannot recur** — PR #644 stored the measure and PR #645 stopped a band
miss resolving `violated` at all, so the nine rows of this shape were retired to their own judge
outcome. The census below is preserved as the reading that justified the fix, not as a live count;
see the banner at the top of this doc. A third query confirms the mechanism
rather than assuming it — every blank row's own judge verdict says `compliant`, which is only
reachable through the length arm:

```sql
select guideline_check->'final'->>'outcome' as judge_outcome,
       guideline_check->'repair'->>'outcome' as repair_outcome, count(*)
from content_outputs
where guideline_verdict in ('violated','stale_after_violation')
  and jsonb_array_length(coalesce(guideline_check->'final'->'violations','[]'::jsonb)) = 0
group by 1,2;
-- compliant | accepted         | 4
-- compliant | fidelity_refused | 3
```

Four of the seven had a repair *accepted* and were still outside the band on the re-count
(`guideline-check-pass.ts:196-210`), so this is not a race or a mis-wiring — it is the ordinary
outcome of a writer that overshoots a band it was explicitly instructed on
(`pipeline.ts:1319-1332`).

### 3. Prove the blank shape has exactly one meaning before you name it

The panel's new line asserts a cause from an absence, which is only legitimate because `verdictFrom`
is the sole producer of `'violated'` and its judge arm cannot emit an empty list: a judge-`violated`
whose violations are all muted downgrades to `compliant` (`:98-99`), and a muted violation still
appears in `final.violations` (`:96-97`). Therefore `violated` + zero named violations ⟹ a word-band
breach, with no second reading. The shape also cannot be forged from outside: a trigger blocks any non-`service_role` write to either
column (`supabase/migrations/20260817_content_output_guideline_verdict.sql:141`), so every blank row was
produced by the pipeline. Write the derivation into the comment beside the line, because it is
a fact about today's `verdictFrom` and the line silently becomes a lie the moment anyone adds a third
`return 'violated'` to it.

### 4. The honest line: say what is known, say what is missing, give an action that survives the gap

When the evidence is genuinely absent, the choice is not between a number and silence. It is between
a number you would have to invent and a sentence that is true:

```ts
// src/components/workspace/ContentDetailPanel.tsx:1071-1076
lines.push({
  key: 'guideline-length',
  rule: 'This piece is outside the article length this publication set.',
  detail: 'It was measured and did not fit. The count and the limit were not saved alongside the '
        + 'result, so they are not shown here.',
  action: `Make it shorter or longer${orApprove}.`,
})
```

Three properties make it honest rather than merely vague:

- **The rule is stated in full**, because the rule *is* on the row by implication — it is the only
  rule that produces this shape.
- **The absence is named as an absence, with its cause.** "Not saved alongside the result" tells a
  reader that no amount of clicking will reveal a number, which is different information from a blank
  space.
- **The action does not depend on the missing number.** "Make it shorter or longer" is executable
  without knowing by how much; "trim it by 240 words" would not be.

**Do not recompute the measurement at render time to fill the gap.** It would be a different
measurement from the one that blocked the piece. The row stores `guideline_verdict_body_hash` for
precisely this reason: the judged body is not the shipping body, which gains the Sources footnote and
inlined images after the insert — measured at 510 characters of appended material, mismatching on
every article (`pipeline.ts:2297-2302`). A count taken in the browser would be a number the gate never
saw, presented where the reader will take it as the reason they were blocked.

### 5. Keep the vocabulary inside its own system

Three systems measure length on this row and each stores its own record: the ENG-317 word band (§15,
whole-article words, measure **not** stored), ENG-326's structure check (`article_requirements_check`,
words per paragraph and summary shape — a live row carries
`{"code":"paragraph_words","index":22,"actual":54,"max":48}`), and ENG-371's cap counter
(`writing_rule_check`, words per sentence and sentences per paragraph, PR #632). ENG-371 landed on the same day as this doc and **does** persist rule, measured value, limit and
offending text — but only for its own two cap rules; its KTD1 explicitly refuses to fold the ENG-317
band into `guideline_verdict`/`guideline_check`, precisely because that record's storage blocks
publishing. The band therefore remains the one length measure that is decided and discarded. The
guidance maps are
deliberately separate (`ContentDetailPanel.tsx:989-1024`) and the panel comment names the reason: "One
system's copy describing another's record would send an operator to edit the wrong thing." The
temptation is strongest exactly here — the two siblings *do* store their numbers, so borrowing their
phrasing is the fastest way to make the blank line look complete, and the fastest way to make it wrong.

## Why This Matters

The alternative was not a worse panel. It was **no panel**, on the majority of currently blocked
pieces, with nothing on screen to say so.

Rendering the type signature's promise — iterate `final.violations`, trust the record to be the
record — yields zero lines for this shape. If the piece has no other stored finding, the emptiness
guard at `ContentDetailPanel.tsx:1229` returns `null` and the component disappears. The card behind it
still says the piece needs attention, and the surface built to explain why now silently declines to.
If the piece *does* carry another finding, the failure inverts and gets worse: the panel appears,
lists the sources gate or a paragraph-length breach, and the operator fixes it — and the piece still
will not publish, because the thing actually blocking it was never on the list. A panel that names
some reasons reads as a panel that names *the* reasons.

The measured cost is not hypothetical. Seven of the eighteen blocked rows in the live table are this
shape; all seven arrived on the single day the word band has been live; on that day they were seven of
eleven. Every one of them belongs to a real client with a real piece that will not go out. And the
failure is invisible to the test suite by construction — the blank shape is a *valid* record, so
nothing throws, nothing 500s, no fixture is malformed, and a suite built from the record's type will
never generate the case at all. The only thing that surfaces it is asking the table what shapes it
actually holds.

There is a second cost, subtler and longer-lived: had the panel shipped with the blank line reading
"Paragraphs stay under 48 words" — the sibling system's wording, which was right there in the same
guidance map — an operator would have gone hunting for a paragraph that does not exist, in a piece
whose real problem was its total length. Wrong guidance is worse than absent guidance, because it
consumes the reader's trust before it consumes their time.

## When to Apply

Run the input-walk and the census whenever any of these is true:

- **You are about to render a stored diagnostic record as the explanation for a stored decision.** The
  record and the decision were written by the same commit, by the same author, in the same function —
  and that is precisely why nobody checked whether the record covers the decision.
- **A decision function takes more than one input.** Every input that is not a field on the persisted
  record is a reason that will be missing from every downstream surface, forever, silently.
- **A downstream consumer iterates an array to build its output.** An empty array is the shape that
  renders nothing and raises nothing, so it is the shape a display path is least likely to have been
  tested on. Enumerate the ways it can be empty *while the row is still in the blocking state*.
- **Something adjacent shipped in the last two weeks.** New shapes are a minority of all-time rows and
  a majority of new ones. Partition by date before you decide a shape is rare — an all-time ratio on a
  feature younger than the table is a statement about history, not about what your surface will meet
  tomorrow.
- **Two or more systems in the codebase measure the same quantity.** Confirm which of them stores its
  measure before you write copy that quotes one. The one that does not store it is the one whose UI
  line has to be written differently from all the others.
- **A plan document tells you where a value lives.** Plans are written from the type. Treat "lives
  inside X" as a hypothesis with a one-command check (`rg` the field name, exclude tests, look for an
  insert) rather than as a finding.

The narrow inference in §3 above carries a maintenance obligation, not just a check: it holds only
while `verdictFrom` has exactly one non-judge path to `'violated'`. Anyone adding a second one owes
the panel either a new stored field or a new line, and the comment at
`ContentDetailPanel.tsx:1058-1070` is where they will be told so.

## Examples

**The naive display, which is what the plan's wording licenses.** Iterate the record, trust the type:

```ts
const violations = detail.guidelineViolations ?? []          // ContentDetailPanel.tsx:1048
if (detail.guidelineVerdict === 'violated') {
  for (const [index, violation] of violations.entries()) {
    lines.push({ rule: violation.redLine, detail: violation.reason, action: 'Edit that sentence.' })
  }
}
```

On the row shape below this produces nothing at all, and `lines.length === 0` at `:1229` then removes
the panel:

```json
{
  "guideline_verdict": "violated",
  "guideline_check": {
    "final": { "outcome": "compliant", "violations": [] },
    "preRepair": { "outcome": "compliant", "violations": [] },
    "repair": { "attempted": true, "accepted": true, "outcome": "accepted", "mismatches": [] },
    "unenforcedCountable": [],
    "judgedAt": "2026-08-20T…"
  }
}
```

Read it in isolation and it looks like a data bug — a `violated` verdict beside a `compliant` judge
with an empty violation list. It is not. It is the system working exactly as `verdictFrom:94` says it
does, on 7 of the 18 blocked rows in production.

**What shipped** (`ContentDetailPanel.tsx:1058-1077`), with the derivation written into the comment so
the next reader does not have to re-derive it:

```ts
if (violations.length === 0) {
  // ─── The ENG-317 word band, which is the ONLY way this state arises ───
  //
  // `verdictFrom` (`src/lib/content/guideline-check-pass.ts`) resolves `violated` on a length
  // breach ALONE, even when the judge came back clean — and the length breach is not written
  // into `final.violations`. So "blocked, with nothing named" means exactly one thing: the
  // article is outside the word band its publication set.
  //
  // ⚠ The MEASURE is genuinely not on the row. `lengthViolations` travels to the chat notice
  // and is never persisted, so the count and the limit cannot be shown, and this line says so
  // rather than inventing a number. Its own wording, never the structure checker's or the cap
  // counter's — three systems measure length here and one's copy must never describe another's
  // record (KTD6).
  lines.push({
    key: 'guideline-length',
    rule: 'This piece is outside the article length this publication set.',
    detail: 'It was measured and did not fit. The count and the limit were not saved alongside the result, so they are not shown here.',
    action: `Make it shorter or longer${orApprove}.`,
  })
}
```

**The test that pins all three properties at once** — the line renders, the absence is stated, and no
sibling system's wording leaks in (`src/components/workspace/ContentDetailPanel.test.tsx:603-615`):

```ts
it('KTD6: a piece blocked with nothing named is the word band, and says so in its own words', async () => {
  mockAttentionFetch({ guidelineVerdict: 'violated', guidelineViolations: [] })
  render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)
  expect(await screen.findByText(/outside the article length/i)).toBeTruthy()
  expect(screen.getByText(/were not saved alongside the result/i)).toBeTruthy()
  expect(screen.queryByText(/stay under/i)).toBeNull()   // ← the two siblings' phrasing
})
```

That last assertion is the one worth copying — with its limit understood. `stay under` is the shared
phrasing of three sibling entries: ENG-371's two cap rules and ENG-326's paragraph-words rule
(`ContentDetailPanel.tsx:1009`, `:1017`, `:1021`). Those are the three most likely to be borrowed,
so one negative match covers the realistic case. It does **not** cover the two opening-summary
entries, which are worded differently — and `stays under` at `:1005` does not even match the regex.
A negative assertion is only as wide as the string it names; write down which siblings it misses,
or the next reader will trust it to catch all of them.

**The contrast that makes the omission legible.** ENG-326's record for the same article carries its
measure, and a live row proves it:

```json
"remainingViolations": [{ "code": "paragraph_words", "index": 22, "actual": 54, "max": 48 }]
```

Two length checks, written weeks apart, on the same table, on the same piece. One stores `actual` and
`max`; the other stores neither. Nothing in either type signature says which is which — only the write
path does.

**The durable fix — proposed here, TAKEN the next day in PR #644.** Adding the breach to
`GuidelineCheckRecord` makes the line concrete and removes the inference entirely. It was held back
here because it is a schema-and-backfill change on a gate-read record while the panel was a
read-only surface, and because the honest line is correct with or without it. PR #644 (ENG-385) did
it — the measure is written on every branch of the check record, the nine already-written rows were
backfilled, and the panel now shows the real count and limit.

The instruction this section left behind — *"whoever adds the field should delete the inference
comment in the same commit, or the next reader will not know which one the panel is showing"* — was
discharged: the inference branch survives only as an explicitly-labelled legacy path for rows written
before 2026-08-22. The successor hazard, which this section did not anticipate, is that a stored
measure rendered inside a check on the *verdict* disappears the moment the verdict's rules change:
[a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md](a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md).

## Related

- [A coverage metric whose window straddles the measured feature's own ship date reports the denominator, not a defect](a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md) — the census in §2 is that doc's partition rule applied to a row *shape* instead of a coverage rate. Same table, same trap: the all-time ratio and the post-ship ratio disagree by a factor that changes the decision.
- [A fixture that constructs a state never names the path that produces it](a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md) — the write-site walk, one question over. There the question was "which path produces this state"; here it is "which of this decision's inputs survives to the row". Both are answered by grepping writers and excluding tests, and neither is answerable from the type.
- [A correct skip that writes nothing is indistinguishable from a broken call site](a-correct-skip-must-record-that-it-skipped.md) — the record-the-decline family. That doc governs a decision made outside the routine that writes the record; this one governs an *input* consumed outside it. Both end with the same rule: whatever the decision reads, the record must carry.
- [An instruction must state the same number its check counts against](an-instruction-must-state-the-same-number-its-check-counts-against.md) — the ENG-317 band's other hazard, and the reason `pipeline.ts:1319-1332` passes the confirmed band to the writer. It is why the seven blank rows are genuine overshoots rather than manufactured violations.
- [A safety gate must be cleared by evidence about the exact thing being gated](gate-evidence-must-be-about-the-exact-thing-being-gated.md) — family root, and the reason §4 forbids a render-time recount: a word count taken over the shipping body is evidence about a different string than the one the verdict was made about.
- [A measurement and the actor it triggers must not share the primitive that can be wrong](an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md) — compounded from ENG-371/ENG-377 the same day, on the third of the three length systems. Read together they describe the two ways a length check misleads: sharing a bad primitive, and discarding a good measurement.
