---
title: "An advisory flag must be structurally prevented from becoming a gate — it looks exactly like the columns whose rule is the opposite"
date: "2026-08-17"
category: "conventions"
module: "src/lib/automation/pipeline.ts, src/lib/content/article-requirements-flag.ts, src/lib/content/article-requirements.ts, supabase/migrations/20260818_content_output_article_requirements_flag.sql, src/app/api/content-feed/route.ts, src/app/api/content-feed/[id]/edit-text/route.ts"
problem_type: "convention"
component: "service_object"
severity: "high"
applies_when:
  - "adding a column, status, or per-piece record that describes an artifact's quality but must never refuse it, to a table whose sibling columns ARE read by publish gates"
  - "writing a per-piece stamp in a pipeline where a LATER stage can still rewrite the artifact the stamp describes"
  - "shipping a migration a human applies by hand, so both apply-then-merge (intended) and merge-then-apply (accidental) have to work"
  - "a review round adds a new write seam after the missing-column tolerance list was fixed — re-derive the seam list from the column name, never from the plan's file list"
  - "converting a checker that throws on repair failure into one that saves the artifact and flags it"
symptoms:
  - "A consistency sweep that adds the new column to verify-ownership.ts and the publish route's select converts 'a human should look at this' into a publish block with no clearance path — nothing can ever set the status back to passed"
  - "A status stamped before the §15 guideline repair silently describes prose that never shipped; without a describesBody discriminator, nothing on disk says which body the verdict is about"
  - "Storing only the violation list leaves 'the comparator over-fires' and 'the writer genuinely violates the rule' equally consistent with everything on disk — the refused candidate text has to be persisted or the next argument about the arm is unwinnable"
  - "The plan's tolerance list named two seams (the pipeline insert and the feed select); a later review round added a third write — edit-text clearing the flag — which would have thrown 42703 for the whole merge-before-apply window"
  - "A CHECK constraint on the status column turns an unknown future value into a 500 on the generation insert — an outage on the exact path the change exists to keep alive"
tags: [advisory-flag, publish-gate, server-managed-column, hand-applied-migration, missing-column-tolerance, stamp-ordering, content-outputs, eng-326]
related_components:
  - "src/lib/content/article-requirements-flag.ts — ARTICLE_REQUIREMENTS_FLAG_COLUMNS and isMissingArticleRequirementsColumn, the one place the column names and the 42703/PGRST204 predicate live"
  - "supabase/migrations/20260818_content_output_article_requirements_flag.sql — extends the EXISTING content_outputs_block_sources_writes trigger rather than adding a second, and carries the explicit do-not-add-to-gate-reads list"
  - "src/lib/automation/__tests__/pipeline-content-class.test.ts — the gateReadFiles list this flag must stay OUT of, while content_class and guideline_verdict must stay IN"
  - "docs/solutions/conventions/a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md — the incident's cause, already documented; this doc is its build-side sequel"
  - "docs/solutions/security-issues/server-managed-column-guard-must-cover-every-write-verb.md — the INSERT-vs-UPDATE verb-coverage rule the new trigger arms follow"
  - "docs/solutions/conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md — why a hand-applied migration needs code that tolerates the column's absence"
---

# An advisory flag must be structurally prevented from becoming a gate

## Context

> **Reading note:** the short hex strings in this document — `218aab5f`, `f17cd33c`, `80d8cd52`,
> `67cd33a0-…`, `567dfa3e-…` — are **database ids** (`runs` and `content_outputs` rows), not commit
> SHAs. A claims validator will flag them as unresolvable commits; that flag is expected. The same
> note sits on [a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md](a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md),
> which shares three of these ids.

The content pipeline generates an article, then runs a series of checkers over the body before saving it. One of those checkers — the **article-requirements arm** — validates the client's confirmed structure rules (maximum words per paragraph, opening-summary shape). When it found a violation it asked a model for one repair, and if that repair was refused it **threw**. A throw at that point ends the run, and the run is what saves the article. No row is written. The generated piece is gone.

On 2026-08-17 that fired for the first time on real traffic. Confirming a client's writing constraints armed the checker for a workspace it had never run for. Their house style routinely exceeds the paragraph cap they had just confirmed, so every generation entered the repair loop; the repair reworded prose; the acceptance gate `readerFacingProseIsPreserved` demands the same reader-facing words come back (`src/lib/content/article-requirements.ts:235`); the mismatch threw. Three runs created between 07:20:58 and 07:28:56 UTC all ended `failed` with **zero** `content_outputs` rows between them (verified against production: runs `218aab5f`, `f17cd33c`, `80d8cd52`).

The cause of the arming is written up separately in [a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md](a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md). **This document is about the fix**, which merged as PR #596.

### The hazard was written down three times before it destroyed anything (session history)

This is the part worth reading twice. The discard was not undiscovered. In the six weeks before the incident it was diagnosed in writing three separate times, and each time the response was to route the new code **around** it rather than disarm it:

1. **A plan's technical decision.** While planning the §15 compliance work: *"the repair guard I planned to reuse would refuse 100% of §15 repairs… A §15 repair has to change words — that's the entire job. Not a bug we'd find in testing; a design that cannot work."* Cited precedent: across 30 real articles, 23 of 26 rejections were the guard refusing the loop's own repair. Response: build a **new** comparator for the new arm.
2. **A code comment at the point of use.** `src/lib/content/article-requirements.ts:247-261` states that a length repair could not satisfy the comparator and that the piece would therefore be **discarded** — written in the same session as the build, while routing the new length check around the trap and leaving paragraph-word violations sitting inside it.
3. **An adversarial plan review.** *"U9 would throw the piece away… Worse: KTD3 makes exactly this argument about exactly this comparator — I wrote the reasoning down and then didn't apply it two units later."* Response: fix that one unit; the trap stayed armed for paragraph, bullet and summary rules.

Three accurate written diagnoses, three local fixes, zero disarmament. Each individual decision was defensible and minimal. Meanwhile the same programme shipped a pre-fill card that walked an operator into the armed path.

**A hazard you route around is a hazard you have documented, not one you have removed — and the documentation makes the next reader believe it is handled.** That is why the prohibitions in this doc are enforced by a test and by warnings at the point of edit, rather than by prose alone. Prose had already been tried, three times.

### Why the fix was not trivial

Stop throwing, save the article, write a flag asking a human to look. Three constraints turned that into real work: the row it writes to already carries columns that publish gates are *required* to read; a later checker can replace the very prose the flag describes; and the migration that adds the columns is applied by hand.

The shape of the fix, in `src/lib/automation/pipeline.ts`, headed by the comment at line 1751:

```
// CONFIRMED ARTICLE REQUIREMENTS — one repair attempt, then SAVE AND FLAG (ENG-326 · R1–R5).
...
// ⚠ NOTHING IN THIS BLOCK MAY END THE RUN (R1). It used to end the run four ways ...
// A refused repair is now a saved piece with a flag on it; the ORIGINAL
// body ships, violations and all, and an operator is asked to look (KD3: it blocks nothing).
```

Every former throw site is now a status assignment. The vocabulary is four values (`src/lib/content/article-requirements-flag.ts:34`):

```ts
export type ArticleRequirementsStatus = 'passed' | 'repaired' | 'repair_failed' | 'unchecked'
```

`NULL` on the row means the arm never ran — an unarmed or legacy client, deliberately not a sentinel. The refusal path keeps the original body explicitly (`pipeline.ts:1875`):

```ts
if (refusedBy.length > 0) {
  // KEEP THE ORIGINAL BODY. `parsed` is deliberately not touched here — the
  // assignment below is the only place a repaired body ever ships ...
```

And the try/catch around the whole block **records** rather than swallows (`pipeline.ts:1903-1924`). It distinguishes "the repair call died after we found violations" from "we never got that far", using state held outside the try:

```ts
const failedAfterFindingViolations = initialViolations.length > 0
articleRequirementsStatus = failedAfterFindingViolations ? 'repair_failed' : 'unchecked'
```

The disposition itself was not invented here. It was chosen for the §15 arm the day *before* the incident — *"tonight's outage happened because a gate deleted work; this design never deletes anything"* — and simply never applied backwards to the older checker (session history). Copying the working twin in the same file was the whole design.

## Guidance

### 1. Non-gating by construction — the flag must be structurally prevented from becoming a gate

The two new columns, `article_requirements_status` and `article_requirements_check`, live on `content_outputs`. So do `content_class`, `guideline_verdict` and `guideline_verdict_body_hash`. All five are server-managed, written by the same pipeline insert, and guarded by the same trigger (`supabase/migrations/20260818_content_output_article_requirements_flag.sql:120-165`).

The three older columns carry a documented rule that is the **exact opposite** of what the new ones need. From `src/types/content-output.ts:60-70`:

```
 * `violated` and `stale_after_violation` REFUSE at every publish surface. A missing field on a
 * gate-read select arrives as `undefined`, reads as NULL, and PUBLISHES — behind the double cast
 * in `verify-ownership.ts` that makes the omission invisible to `tsc` and to every test. Every
 * gate-read select MUST name `guideline_verdict`, `guideline_verdict_body_hash` and `created_at`.
 * […]
```

The new field, ten lines below at `src/types/content-output.ts:79-90`:

```
 * ⚠ THE OPPOSITE INSTRUCTION TO ITS NEIGHBOURS ABOVE. `content_class` and `guideline_verdict` must
 * be on EVERY gate-read select, because a missing field reads as NULL and fails open at a publish
 * gate. This field must be on NONE of them: `repair_failed` says a piece shipped with a known
 * structure violation and asks a human to look (R8, KD3). No publish surface may read it — there
 * is no clearance path, so a refusal here could never be cleared.
```

That asymmetry is invisible from the schema. A future engineer doing a sweep — "add the new columns to the gate selects like the others" — would convert "please have a human read this" into a publish refusal with **no clearance path that returns a passing verdict**. Unlike `guideline_verdict`, nothing in the system can turn `repair_failed` into `passed`; the flag's only exit is a body edit, which nulls it back to "never checked" (constraint 3 below). So the only way to publish a swept-in refusal would be to alter the article — which is not a clearance, it is a hostage situation. The defence is two-part.

**(a) An allowlist test that greps the tree.** `__tests__/api/content-feed/requirements-flag.test.ts:504-536`:

```ts
it('nothing outside this declared set names the columns at all', () => {
  // An ALLOWLIST rather than a denylist, because the failure mode is a file nobody thought to
  // check. A new reader has to be added here on purpose, which is the moment to ask whether it
  // gates a publish.
  const allowed = new Set([
    'src/lib/content/article-requirements.ts', // the record shape
    'src/lib/content/article-requirements-flag.ts', // the vocabulary
    'src/lib/automation/pipeline.ts', // the only writer
    'src/app/api/content-feed/route.ts', // the badge + filter read
    'src/app/api/content-feed/[id]/edit-text/route.ts', // the clear-on-edit
    'src/types/content-output.ts', // the row type
    'src/components/workspace/ContentFeedFilters.tsx', // names the column in a COMMENT only
  ])
  const found = execFileSync('git', ['grep', '-l', 'article_requirements', '--', 'src'], { ... })
```

**The mechanism has since been exercised twice, which is the whole point of it.** Both PRs that
landed on 2026-08-21 had to add themselves to that list on purpose — ENG-370's detail route (#634)
and ENG-371's vocabulary module (#632), taking it from seven entries to nine. Each carries an in-file
note recording that the question the allowlist exists to force was asked and answered "it gates
nothing". That note, not the entry, is the artefact the guard is for.

A denylist ("the four gate files must not name it") would miss a fifth gate file added next quarter. The allowlist inverts the burden: any new reader fails the suite until someone adds it deliberately, and that moment is the review. The same file asserts the inverse immediately after — that the three surfaces which *do* read it still do (the detail route joined them with ENG-370) — because an allowlist proves nothing if the real readers silently dropped the column.

**(b) A warning at each place a sweeper actually looks.** The sweeper does not read the test suite first. So the warning sits where they will be standing:

- In the migration, `COMMENT ON COLUMN` (lines 107-112) — visible from `\d+ content_outputs` and from any schema dump: *"ADVISORY ONLY — read by the content feed badge and filter, and by NOTHING that gates publishing. Never add it to a gate-read select: repair_failed asks a human to look at a piece that shipped, and there is no clearance path that could unblock it."*
- In the row type, `src/types/content-output.ts:79-90` (quoted above).
- Beside the array a sweeper would edit, `src/lib/automation/__tests__/pipeline-content-class.test.ts:215-232`:

```ts
/**
 * ⚠ DO NOT ADD `article_requirements_status` / `article_requirements_check` TO THIS LIST'S RULE.
 *
 * ENG-326's two columns look like these (server-managed, written by the same pipeline insert,
 * guarded by the same trigger) and carry the OPPOSITE instruction ...
 */
const gateReadFiles = [
  'src/lib/social/verify-ownership.ts', // social/post + x + all three linkedin routes
  'src/lib/agent/agent-tools.ts', // executePublishContent gate select
  'src/app/api/content-feed/[id]/publish/route.ts',
  'src/app/api/social/wordpress/publish/route.ts', // selects '*'
]
```

- And a fourth time at the pipeline's insert payload (`src/lib/automation/pipeline.ts:2195-2210`), immediately above the two lines that add the columns.

Four warnings and one test is not belt-and-braces for its own sake. It is the response to the Context section above: on this exact hazard, three written warnings in three separate places did not prevent three destroyed articles.

### 2. A stamp outlives the prose it describes

The requirements arm is not the last body mutator. A second checker — the §15 compliance arm — runs immediately after it and can accept a repair that **replaces the body** (`src/lib/automation/pipeline.ts:1993-1999`):

```ts
if (pass.bodyChanged && resolvedForJudge) {
  parsed = replaceArticleBody(parsed, resolvedForJudge, pass.body) as typeof parsed
  // ENG-326 KTD8 — this arm's accepted repair REPLACES the body the requirements arm
  // already stamped, so that stamp is now about prose that is not shipping. Re-counted
  // below, outside this try, so a lexer error there cannot be mistaken for a judge failure.
  guidelineRepairReplacedBody = true
}
```

Two silent lies follow if you stop there: a `passed` stamp describing prose that no longer ships, and a §15 rewrite that newly breaks the paragraph cap with **no flag anywhere**.

The fix re-runs the deterministic validator on the shipping body and downgrades only (`pipeline.ts:2047-2095`):

```
// ─── ENG-326 KTD8 — THE STAMP FOLLOWS THE SHIPPING BODY ───
...
// Only a DOWNGRADE. A §15 repair that happens to fix a violation does not earn a `repaired`
// stamp: nothing was repaired for the requirements' sake, and the flag exists to ask for a look,
// never to hand out a clean bill.
```

Three properties are worth copying:

- **No model call.** The re-count is `validateArticleRequirements`, deterministic, and no second repair is attempted.
- **Outside the §15 `try`.** A lexer failure in the re-count must not be misread as a judge failure; it gets its own catch that costs the re-count, never the piece (`pipeline.ts:2089-2094`).
- **The record says which body it describes.** Even when the status stands, the record is rewritten (`pipeline.ts:2084-2088`):

```ts
} else if (baseRecord) {
  // Status stands, but the record must say WHICH body it describes — otherwise the next
  // reader compares a stamp against prose it was never made about.
  articleRequirementsCheck = { ...baseRecord, describesBody: 'guideline_repaired' }
}
```

`describesBody` is one of `original | repaired | guideline_repaired | unresolved` (`src/lib/content/article-requirements.ts:392-397`).

**This is not a theoretical case.** The very first production run after the fix stored `describesBody: "guideline_repaired"` with `refusedBy` containing `guideline_repair_broke_rule` — output `67cd33a0-3bb5-4a47-805b-038f183842f3`. The neighbouring checker replaced the body on the first real article the fix ever saw.

Both this constraint and the flag's exit (a body edit clears it, so the queue drains) came out of **adversarial plan review, not the original design** (session history). Two reviewers independently found that the flag had no exit; a third found the stamp-ordering hole. Neither is the kind of defect a test suite written from the design would have caught, because both are consequences of what runs *next to* the change.

### 3. A hand-applied migration means every seam must survive the column's absence — including seams nobody listed

The migration is applied by a human, so both orders happen: apply-then-merge (intended) and merge-then-apply (an accident the code must survive). PostgREST does not degrade partially — naming a column that does not exist fails the **whole** query or write, with `42703` (Postgres `undefined_column`) on a read or `PGRST204` (schema-cache miss) on a write.

One shared predicate keeps the three retries from drifting (`src/lib/content/article-requirements-flag.ts:83-92`):

```ts
export function isMissingArticleRequirementsColumn(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false
  const code = error.code ?? ''
  if (code !== '42703' && code !== 'PGRST204') return false
  const message = error.message ?? ''
  if (message === '') return true
  return ARTICLE_REQUIREMENTS_FLAG_COLUMNS.some((column) => message.includes(column))
}
```

It is narrow on purpose: a `42703` naming a *different* column is a different bug, and retrying without our keys would hide it behind a second identical failure.

**The plan named two seams. There were three.** The plan listed the pipeline insert (`src/lib/automation/pipeline.ts:2212-2246`) and the feed select (`src/app/api/content-feed/route.ts:252-267`). The third is the **edit route**, which also *writes* those columns — it clears the flag when the body changes, because the write guard forbids every non-service clear, making it the flag's only exit (`src/app/api/content-feed/[id]/edit-text/route.ts:114-130`). Without tolerance there, every article edit would have 500'd in the pre-migration window (same file, lines 139-151):

```ts
let { data: updatedRows, error: updateError } = await saveEdit()
if (updateError && isMissingArticleRequirementsColumn(updateError)) {
  // R14 — the deploy landed before the hand-applied migration. Editing an article must not 500
  // because a column that would have been set to NULL anyway does not exist yet.
```

That third seam only exists because a later review round added the clear-on-edit behaviour — *after* the tolerance list had been written. The lesson is procedural: **enumerate the seams by "what touches this column", not by the plan's list.** A `git grep` for the column name is the enumeration; the plan is a snapshot that stops being true the moment review adds a write.

Two sub-points from the feed route are worth copying.

**Drop the filter, do not translate it into an empty predicate.** `src/app/api/content-feed/route.ts:208-217`:

```ts
} else if (status === REQUIREMENTS_FLAGGED_FILTER) {
  // […]
  // In the pre-migration window the filter is DROPPED ENTIRELY rather than translated into a
  // predicate that matches nothing: an empty result reads as "no piece needs a look", which is
  // the one wrong answer. The full feed with no badges is visibly unfiltered.
  if (options.requirementsFilterAvailable) {
    query = query.in('article_requirements_status', [...ARTICLE_REQUIREMENTS_FLAGGED_STATUSES])
  }
}
```

An empty list looks like a clean queue. A full unfiltered feed looks obviously wrong, which is the degraded state you want.

**The fallback query must come from the same builder as the primary.** This route runs on a service-role client with RLS bypassed, so the `client_workspace_id` predicate is the only tenant boundary on the query (`src/app/api/content-feed/route.ts:179-192`):

```
 * ⚠ WHY IT IS A BUILDER AND NOT TWO QUERIES. This route runs on the ACTOR's service-role client
 * with RLS BYPASSED ... That makes the `client_workspace_id` predicate below the ONLY tenant
 * boundary on this query. A hand-written fallback select would be one omission away from serving
 * another workspace's content, so the fallback cannot be written by hand: it differs from the
 * primary in the SELECT LIST alone.
```

The select list itself is the only variable, built by a function of one boolean (`route.ts:137-146`):

```ts
const feedSelect = (withRequirementsFlag: boolean) => `
    ...
    guideline_verdict,${withRequirementsFlag ? '\n      article_requirements_status,' : ''}
```

Every degraded path also logs loudly and names the migration file to apply — the pre-migration state is invisible from the UI otherwise (`src/lib/automation/pipeline.ts:2232-2236`, `src/app/api/content-feed/route.ts:260-263`, `src/app/api/content-feed/[id]/edit-text/route.ts:143-146`).

## Why This Matters

**Constraint 1 missed** — the flag becomes a publish gate. `repair_failed` means "a piece shipped with a known structure violation, please read it". As a gate it means "this piece cannot be published until someone rewrites it", because nothing can turn `repair_failed` into `passed` — the only exit is editing the body, which erases the finding rather than answering it. The blast radius is every article of every armed client, and the failure would look like correct fail-closed behaviour to whoever added it. This is the same column shape as `guideline_verdict`, which *is* required on every gate select — so the wrong action is the one that pattern-matches.

**Constraint 2 missed** — the flag lies in both directions. A `passed` badge on prose a later arm rewrote tells an operator the piece was checked when it was not. Worse, the reverse: a §15 repair that newly breaks the paragraph cap ships with no badge at all, which is the exact defect the flag exists to surface, reintroduced by the arm running next to it. Neither is detectable after the fact, because nothing records which body the stamp was made about. Production hit this on run one.

**Constraint 3 missed** — the pre-migration window becomes an outage. Not a degraded feed: a 500 on every article edit and every generation insert, for however long the window lasts. And the failure mode is one nobody rehearses, because in the intended order it never happens. The narrower danger is the filter: an empty flagged queue in the degraded window reads as good news, so the outage is silent and the operator concludes there is nothing to review.

The common thread is that all three failures are **silent and look correct**. An unclearable gate looks like safety. A stale stamp looks like a check. An empty queue looks like a clean shop.

## When to Apply

Read this before you add an **advisory** signal to a pipeline that already has **blocking** ones, and specifically when any of these hold:

- The new column lands on a table where other server-managed columns are load-bearing for a gate. The similarity is the hazard — assume a future sweep will treat them alike, and write the counter-instruction where the sweeper stands, not only in the test.
- Your signal has **no clearance path**. That is what makes "it accidentally became a gate" unrecoverable rather than merely annoying. If a signal can never be cleared, it can never be allowed to refuse.
- More than one checker mutates the same artifact. Ask which body each stamp describes, and store the answer on the record.
- The migration is applied by hand, or the deploy and the migration are not atomic. Enumerate every seam by grepping the column name; the plan's list will be short by at least one. Then decide, per seam, what the degraded answer is — and prefer the one that looks visibly wrong over the one that looks like good news.
- You are about to route new code *around* a documented hazard rather than disarm it. That is a decision, not a detail; write down that you made it, and what would make disarming affordable.

## Examples

### Before / after at the refusal site

Before, a refused repair ended the run and no row was written. After (`src/lib/automation/pipeline.ts:1875-1889`), the piece is saved and the refusal is recorded arm by arm:

```ts
articleRequirementsStatus = 'repair_failed'
articleRequirementsCheck = buildArticleRequirementsCheck({
  status: 'repair_failed',
  describesBody: 'original',
  initialViolations,
  remainingViolations,
  refusedBy,
  repairFinishReason: repair.finishReason ?? null,
  refusedCandidate: repairedBody,
})
```

`refusedBy` is a list, not one code — five acceptance arms can refuse a repair (`remaining_violations`, `fidelity`, `sources_marker`, `generic_regressions`, `residual_regressions`), and collapsing them into one reason makes the next diagnosis impossible. Three further codes record outcomes that are not an acceptance refusal at all — `truncated_repair`, `arm_failed`, and `guideline_repair_broke_rule` (the post-§15 re-count) — so the stored vocabulary is eight, of which five are the gate itself.

### The measured production outcome

Same client, same day, ten hours after the three destroyed articles. PR #596 merged at 2026-08-17 17:39 UTC; run `567dfa3e-7689-4d07-b870-34ae1aa838d2` started at 17:48:53 UTC.

| | 07:20–07:29 UTC (before) | 17:48 UTC (after) |
|---|---|---|
| Runs | 3 | 1 |
| Run status | `failed` ×3 | `completed` |
| Articles saved | **0** | **1** |
| Diagnosis on disk | none | `repair_failed`, `paragraph_words` 54 words against a 48-word cap |

The stored record on output `67cd33a0-3bb5-4a47-805b-038f183842f3`:

```json
{ "status": "repair_failed",
  "describesBody": "guideline_repaired",
  "initialViolations":   [{"code":"paragraph_words","index":22,"actual":54,"max":48}],
  "remainingViolations": [{"code":"paragraph_words","index":22,"actual":54,"max":48}],
  "refusedBy": ["remaining_violations","guideline_repair_broke_rule"],
  "repairFinishReason": "stop" }
```

The initial and remaining violations are identical — same paragraph index, same 54 words — with a clean `stop` finish. The `refusedCandidate` text (5,738 chars) is stored precisely so this is answerable: the probe was `position(<the paragraph> in refusedCandidate) > 0`, which returned true, proving the model returned the offending paragraph byte-identical rather than the comparator over-firing. Filed as ENG-337. Without the stored candidate, "the comparator over-fires" and "the writer genuinely violates" are indistinguishable on disk — which is why the migration's column comment calls it out explicitly.

### Approaches rejected

- **Make the checker advisory, or delete it.** The other confirmed rules go through the same arm, and the repair loop does succeed for them. Removing it removes the working part too.
- **Fix only the paragraph rule.** Every rule reaches the same throwing arm. Narrowing the rule leaves the destructive disposition in place for the next rule that misfires — which is precisely the "route around it" move the Context section indicts.
- **Carry the flag in the existing §15 verdict field.** Considered seriously, because that field already drives a feed badge and a filter, so reusing it might have meant no migration at all. Rejected — and the *stated reason was corrected mid-review*, which is the load-bearing part: the §15 publish gate is not built yet, so today that field blocks nothing. The honest reason to stay out of it is that once the held block lands, any unfamiliar value in that field refuses at publish. Constraint 1, arriving by a different door.
- **Route article length through this arm.** A long-standing rejection whose *reason changed*.

  **⚠ Where it went instead, and the exception that has since CLOSED.** Article length landed in
  the §15 arm (ENG-317, PR #624), which writes the *same* `content_outputs` row — and for four
  days stored neither a refused candidate nor the measure, while `verdictFrom` resolved
  `violated` on a word-band breach alone and the breach itself reached only a chat notice
  (`src/lib/agent/effects/handlers/content.ts:413`) and no insert. On 2026-08-21, 7 of 18 blocked
  rows carried a refusal that named nothing.

  **Both halves were fixed on 2026-08-22.** PR #644 persists the measure on every branch of the
  check record, and PR #645 (ENG-327) made a band miss *warn* rather than refuse — so this
  document's persistence rule now holds on both arms, and the length-shaped neighbour is no
  longer an exception to it. The read-side hazard the move created — surfaces that rendered the
  measure inside `if (verdict === 'violated')` and would have gone silently quiet — is
  documented in
  [a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md](a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md);
  the write-side history is in
  [a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md](a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md). `src/lib/content/article-requirements.ts:247-261`:

```
 * When this was written that meant the piece was DISCARDED. ENG-326 ended the discarding, so the
 * cost has changed rather than disappeared: every over-length article would now be saved carrying a
 * permanent `repair_failed` flag that no repair could ever clear ...
```

Worth generalising: fixing the disposition of a checker changes the cost of every decision that was made *because* of the old disposition. Re-read them; some now have different reasons for the same answer, and some may have flipped.

### State honestly: the repair prompt change is unproven

The same commit added an instruction telling the model to split the paragraph rather than reword it (`src/lib/automation/pipeline.ts:225-231`):

```
## HOW TO FIX AN OVERLONG PARAGRAPH
- SPLIT IT. Insert a paragraph break at a sentence boundary and change NOT ONE WORD. Keep every
  sentence exactly as written, in the same order; add only the break.
```

The reasoning is sound and was independently derived once before this fix was planned (session history): the comparator joins reader-facing blocks before comparing, so a pure split passes the fidelity gate *and* clears the word cap — a legal repair existed for all three destroyed articles and nothing ever asked for it.

**It has not been shown to work.** As of 2026-08-18 exactly one production row carries a non-null `article_requirements_status`, and it is `repair_failed` — the model returned the offending paragraph unchanged. The production repair success rate is 0 of 1. The prompt change is a hypothesis with an argument behind it, not a measured improvement.

## Related

- [a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md](a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md) — the incident this work closes: the five-field group whose *presence*, not value, arms the checker. Its "Open fix" section is this doc's direct predecessor.
- [../logic-errors/a-gate-that-refuses-the-repair-it-licenses.md](../logic-errors/a-gate-that-refuses-the-repair-it-licenses.md) — the two-condition rule this change satisfies: a gate's fail-safe argument holds only when false alarms are uncorrelated with the repair *and* the caller keeps the original. Verify the second by reading the else branch, not the gate.
- [a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md](a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md) — constraint 3 from the read side: a missing named column fails the whole request, and an `information_schema` probe cannot prove the REST schema cache has it.
- [a-hash-that-binds-two-seams-must-be-tested-across-both.md](a-hash-that-binds-two-seams-must-be-tested-across-both.md) — constraint 2's general form on the same row: when a value is derived at seam A and checked at seam B, correctness is a property of everything the system does in between.
- [a-correct-skip-must-record-that-it-skipped.md](a-correct-skip-must-record-that-it-skipped.md) — why `unchecked` is written rather than left absent: an absent record cannot be told from an undeployed path or a broken call site.
- [publish-surfaces-must-all-enforce-the-approval-gate.md](publish-surfaces-must-all-enforce-the-approval-gate.md) — the enumerate-every-surface convention constraint 1 deliberately opts *out* of. Worth reading as the contrast case, because it is the habit that would sweep this flag into a gate.
- [../logic-errors/narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md](../logic-errors/narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md) — the tempting alternative fix. Loosening the comparator so repairs pass is the move that deleted detection once already; saving-and-flagging buys repair survival without paying in lost detection.
- Linear ENG-326 (this work), ENG-337 (the repair cannot locate the paragraph it is told to fix).
