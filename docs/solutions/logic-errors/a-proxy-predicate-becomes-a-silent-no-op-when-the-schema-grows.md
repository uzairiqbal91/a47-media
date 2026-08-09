---
title: "A predicate that proxies for staleness only while the schema is frozen becomes a silent no-op when the schema grows — compare against a fresh derivation, don't test for absence"
date: 2026-08-10
module: editorial-guideline
problem_type: logic_error
category: logic-errors
component: service_object
severity: high
symptoms:
  - "Staff press Approve on a live client, the request succeeds and the UI reports success, but the writer agent keeps reading the previous document — indefinitely, with no error anywhere"
  - "A shipped deploy note instructs an operator to run a remediation (\"re-approve each client once\") that the code path cannot perform"
  - "A brand-research run reports `completed` and the guideline shows \"Edited since approval — re-approve to update the agent\" over a payload that did not change by a single byte"
  - "A human is asked to review and re-approve a zero-byte diff, so the approval carries no information"
  - "The unit test covering the affected branch is green throughout, on both instances — one of them because its fixture asserts a row state the system cannot produce"
root_cause: logic_error
resolution_type: code_fix
related_components:
  - "src/lib/clients/editorial-guideline-approve.ts"
  - "src/lib/clients/editorial-guideline-generation-view.ts"
  - "src/lib/clients/guideline-research.ts"
  - "src/app/api/clients/[workspaceId]/brand-research/route.ts"
  - "src/lib/brand/brand-identity.ts"
tags:
  - proxy-predicate-drift
  - absence-vs-staleness
  - derived-column
  - success-implies-change
  - silently-does-nothing
  - self-inconsistent-fixture
  - editorial-guideline
  - eng-241
---

# A predicate that proxies for staleness only while the schema is frozen becomes a silent no-op when the schema grows

## Problem

A condition can be a perfectly correct proxy for the thing you care about — right up until a schema
change breaks the equivalence. Nothing fails when it does. The proxy keeps returning an answer; it
is just no longer an answer about the same question. Both halves of this pattern shipped in one
ticket (ENG-241), were caught by the code review of PR #562, and were fixed inside it. The related
product narrowing landed in PR #563.

### Instance 1 — a repair path gated on ABSENCE never fires on STALENESS

`approveCurrentVersion` writes two derived snapshots in one CAS UPDATE
(`src/lib/clients/editorial-guideline-approve.ts:207`): `rendered_markdown`, the full human-facing
document, and `rendered_generation_markdown` (line 217), the subset the writer agent actually reads.
The subset is rendered from `GENERATION_VIEW_FIELD_KEYS`
(`src/lib/clients/editorial-guideline-generation-view.ts:54`) via
`renderGuidelineGenerationMarkdown` (same file, line 96). The agent-side loader prefers that
snapshot over the full render — `src/lib/brand/brand-identity.ts:314-320` prefers the snapshot
whenever the column is non-null, and falls back to `rendered_markdown` only when it is null. (A
non-null but *blank* snapshot serves nothing rather than falling back — a deliberate carve-out, see
below.) So the snapshot, not the payload, is what the writer sees.

An approved-and-unedited row short-circuits with `already_approved`
(`src/lib/clients/editorial-guideline-approve.ts:143`). Inside that branch sits a repair arm, added
earlier so that re-approving a pre-existing approval would materialize the then-new column. Its
trigger was an ABSENCE test. At the parent of PR #562
(`git show 25cbfb90^:src/lib/clients/editorial-guideline-approve.ts`, line 156):

```ts
if (generationView == null || generationView.trim().length === 0) {
```

That predicate was exactly right for the problem it was written for: pre-U16 approvals had no
snapshot at all, so "missing" and "stale" were the same set.

ENG-241 then added three §15 keys to `GENERATION_VIEW_FIELD_KEYS` —
`section_15.things_we_always_do`, `things_we_never_do`, `recurring_operational_rules`
(`src/lib/clients/editorial-guideline-generation-view.ts:65-67`; the parent revision of that file
carried only `section_15.red_lines`). Any workspace approved since the column shipped that asserted
at least one rule already had a NON-EMPTY snapshot — rendered from the OLD, shorter key list. The
absence test skipped every one of them. (A post-U16 approval asserting *no* rules renders a blank
snapshot, which the old test did still catch — `__tests__/lib/clients/editorial-guideline-approve.test.ts:747`
pins that case. The shipped code comment at `src/lib/clients/editorial-guideline-approve.ts:154-155`
states the broader "every workspace" form and is imprecise in the same way this paragraph originally
was.) "Missing" and "stale" had stopped being the same set, and the predicate had no way to say so.

The blast radius was the remediation itself. PR #562's own deploy note read, verbatim:
"**⚠️ §15 reaches the writer on RE-APPROVAL, not on merge.** The agent reads the approval-time
snapshot, so each live client's guideline needs approving once (6 clients)." That remediation was a
silent no-op on exactly the clients it was written for. Staff would press Approve, the request would
succeed, the UI would report success, and the agent would keep reading the old document forever.

### Instance 2 — deleting an unconditional write broke a "success implies change" invariant

`mergeDeepResearchIntoGuideline` (`src/lib/clients/guideline-research.ts:179`) merges brand-research
findings into a live guideline. It used to carry an UNCONDITIONAL §19 provenance write that fired on
every run that had sources — which is every successful run. So "the merge returned" and "the payload
changed" were the same statement.

Its caller relied on that equivalence: `mergeResearchIntoCurrentGuideline`
(`src/app/api/clients/[workspaceId]/brand-research/route.ts:74`) bumped `version` (line 104), and
the enclosing `POST` reported the run `completed` (line 244) — both on the strength of a successful
CAS alone.

ENG-241 deleted §19. The one remaining write is `section_17.competitors`
(`src/lib/clients/guideline-research.ts:203-204`), and it sits behind two guards that BOTH decline
in ordinary operation: `findings.competitors.length` is 0 on a sweep that found none, and
`isConfirmed()` (line 189) is true for any workspace whose operator has already reviewed §17 once —
the normal steady state, because `setField` returns early on a confirmed marker (line 195).

Result: the merge returned a byte-identical payload, the CAS succeeded, `version` incremented past
`version_at_approval`, and the guideline lit "Edited since approval — re-approve to update the
agent" over a zero-byte diff. A human would then re-approve nothing. The route's own comment
(`src/app/api/clients/[workspaceId]/brand-research/route.ts:120-123`) says the `.select()` on the
CAS exists specifically to stop a run reporting `completed` over findings that were never written —
the same class of false success, now arriving through a door that comment did not cover.

PR #563 narrowed the engine to match, so it no longer produces the other four findings at all —
`BrandResearchFindings` is now `{ competitors: string[] }` alone
(`src/lib/clients/brand-research-engine.ts:45-52`; described from the merge side at
`src/lib/clients/guideline-research.ts:145-149`). That makes the declining path more common, not
less.

### Second-order finding — the test passed because its fixture was impossible

The test asserting the plain no-op branch used a HAND-WRITTEN fixture. At the parent of PR #562
(`git show 25cbfb90^:__tests__/lib/clients/editorial-guideline-approve.test.ts`, lines 283-284):

```ts
rendered_generation_markdown: '## §15 Operational rules & red lines\n',
json_payload: { schema_version: 1, sections: {}, question_set: null, transcript_draft: null, last_extraction_at: null },
```

The real renderer cannot produce that string from that payload — an empty `sections` map renders no
§15 heading. The fixture was self-inconsistent, so it could only ever exercise the ABSENCE branch;
it could never have caught the staleness gap. Under the corrected content-comparison logic it
failed, correctly.

## Symptoms

- Staff press Approve on a live client, the request succeeds and the UI reports success, but the
  writer agent keeps reading the previous document — indefinitely, with no error anywhere.
- A shipped deploy note instructs an operator to run a remediation ("re-approve each client once")
  that the code path cannot perform.
- A brand-research run reports `completed` and the guideline shows "Edited since approval —
  re-approve to update the agent" over a payload that did not change by a single byte.
- A human is asked to review and re-approve a zero-byte diff, so the approval carries no information.
- The unit test covering the affected branch is green throughout, on both instances.

## What Didn't Work

**Testing for absence when you mean staleness.** `generationView == null ||
generationView.trim().length === 0` is a correct test for "this row predates the column". It is not
a test for "this row's snapshot disagrees with today's renderer", and the moment the key list grew
those two questions diverged. Nothing in the type system, the tests, or the runtime noticed —
the predicate still evaluated, still returned a boolean, still took a defensible branch.

**Reasoning about degrees of emptiness instead of about correctness.** (session history) The origin
session for this column — PR #535, unit U16, Linear ENG-258 — explicitly considered *three* states
of `rendered_generation_markdown` and picked deliberately between them: NULL falls back to the full
render, non-null-but-blank returns nothing rather than falling back (recorded rationale: "falling
back would fail open into the full 117-field render on exactly the workspaces that asserted no
rules"), and populated is served. That is careful work along the wrong axis. A fourth state —
populated, but produced by an older `GENERATION_VIEW_FIELD_KEYS` — was never named, and no path
could distinguish it. The debate was about *how empty is empty*, when the question that mattered was
*empty versus wrong*.

**Letting a migration affordance become the only refresh trigger.** (session history) The NULL gate
was introduced for one narrow reason: rows approved before the column existed. It was never intended
as a freshness mechanism, and nothing marked it as unfit for that job once every row became non-NULL
and the fallback arm went dead.

**Accepting "the reduction only bites on the next re-approval" as a property rather than a hazard.**
(session history) A pre-work audit stated the mechanism verbatim before any of this code was
written: the writer reads an approval-time snapshot, so a schema change is inert until re-approval.
It was carried into the verdict as evidence the reduction was *non-breaking*. Nobody asked what
happens the second time the field set changes — which is exactly the ENG-241 situation.

**Documenting the remediation instead of proving it.** The PR body correctly identified that §15
reaches the writer on re-approval rather than on merge, and told operators to re-approve six
clients. A human procedure layered on an unreachable code path fails exactly as silently as the code
path does — and looks more convincing, because someone wrote it down. (auto memory [claude]:
`pr515-u9a-unlock-gate-merged` — "the auto-promote gate was UNSATISFIABLE, so every re-generate
re-promoted live clients".)

**A staleness *banner* in place of a staleness *check*.** (session history) #535's own review round
did brush against this gap — its fix list included an `already_approved` backfill arm, "banner
staleness", and a one-time twin-write backfill script. But the machinery built was a NULL-filling
backfill plus an operator-facing banner. A banner tells a human the view might be old; it does not
make the system behave differently, so the failure stayed silent to every automated caller.

**Verifying the migration against the one population where the bug is unobservable.** (session
history) The column's migration was probe-verified on prod as "all 14 existing guideline versions
NULL as designed". That confirms the state the fallback was built for and cannot detect the stale
case, because at that moment no populated row existed.

**Inferring "something changed" from "the call returned".** The route's `version` bump and
`completed` status were correct for as long as the merge had an unconditional write. Deleting that
write was a local, well-reasoned change in one module; the invariant it silently maintained lived in
a different file. (auto memory [claude]: `eng179-measure-the-right-clock` — "a new status broke 3
guards, all measuring a proxy that stopped tracking its referent".)

**A hand-written fixture for a derived column.** Writing the expected snapshot by hand asserted a
row state the system cannot produce, which quietly converted a staleness test into an absence test.

**Mocks declaring shapes production no longer had.** Two mocks in this area returned obsolete
contracts and did not fail until the production signature moved: `vi.mock('@/lib/clients/guideline-research')`
returned a bare payload rather than `{ payload, wroteFields }`, and the engine stub returned
`findings: {}` (both visible at `git show 25cbfb90^:__tests__/api/clients/editorial-guideline/brand-research-merge-outcome.test.ts`,
lines 42-53). A mock that lies about a contract is invisible until the contract moves.

## Solution

**Instance 1 — make the trigger a content comparison.** Render the generation view fresh from the
current spec, compare it to the stored snapshot, and write when they differ
(`src/lib/clients/editorial-guideline-approve.ts:167-169`):

```ts
const generationView = current.rendered_generation_markdown
const backfillRender = renderGuidelineGenerationMarkdown(current.json_payload, sections)
if (generationView !== backfillRender) {
```

The write is scoped to the one derived column and CAS-pinned on `version`
(`src/lib/clients/editorial-guideline-approve.ts:170-175`) — no version bump, no approval-state
change, no `rendered_markdown` touch, no audit row. A racing edit makes it a 0-row no-op and the
helper falls back to the honest idempotent answer (line 188). The status enum already carried
`generation_view_backfilled` (line 71) from #535 — this fix widens the set of rows that reach it,
leaving the outcome distinguishable from a plain `already_approved`.

**Instance 2 — return the write set instead of inferring it.**
`mergeDeepResearchIntoGuideline` now returns `DeepResearchMergeResult`
(`src/lib/clients/guideline-research.ts:173-177`):

```ts
export interface DeepResearchMergeResult {
  payload: EditorialGuidelinePayload
  /** Field keys this merge actually wrote. Empty = the payload is unchanged; do not persist it. */
  wroteFields: string[]
}
```

`setField` pushes the key only on a write it actually performs
(`src/lib/clients/guideline-research.ts:194-200`). The route branches on it and leaves the row
completely untouched when it is empty
(`src/app/api/clients/[workspaceId]/brand-research/route.ts:94-100`), returning a distinct
`no_changes` outcome from the `MergeOutcome` union (line 47). `no_changes` completes the run rather
than failing it (line 244: `outcome === 'merged' || outcome === 'no_changes' ? 'completed' :
'failed'`) — a retry would find the same thing, so failing it would send staff round a loop that
cannot converge.

**The fixture — derive it in the test.** The no-op fixture now renders the snapshot with the same
function production uses (`__tests__/lib/clients/editorial-guideline-approve.test.ts:301`):

```ts
rendered_generation_markdown: renderGuidelineGenerationMarkdown(payload, TINY_SECTIONS),
```

**The mocks — restore the real shapes.** The research mock returns `{ payload, wroteFields }`
(`__tests__/api/clients/editorial-guideline/brand-research-merge-outcome.test.ts:45-50`) and the
engine stub returns real findings (lines 51-59).

## Why This Works

**A content comparison cannot go stale, because it re-derives its own reference on every call.** The
absence test encoded a fact about the world at the moment it was written ("a non-empty snapshot is
current"). The comparison encodes the actual question ("does the stored snapshot equal what today's
spec produces?"). It subsumes the null and blank cases — `null !== <rendered string>` is true — and
self-heals for every future edit to `GENERATION_VIEW_FIELD_KEYS`, including edits nobody remembers
to pair with a backfill.

**The re-render is safe precisely because this branch means unedited.** The `already_approved`
branch's precondition is `is_approved && !editedSinceApproval`
(`src/lib/clients/editorial-guideline-approve.ts:141-143`), so `json_payload` is byte-identical to
what the original approval rendered. The view rendered from it now is the view that approval WOULD
have written under today's spec — it materializes a derived column of an approval that already
happened, rather than creating a new approval.

**`wroteFields` turns an invariant that was true by coincidence into a value the caller can read.**
"Success implies change" was never enforced; it was a side effect of §19 always writing. Returning
the write set makes the fact first-class, so deleting the last conditional write in that function
would now break a caller loudly at the type level instead of silently at the semantic one — and
`no_changes` gives the operator-facing status an honest third answer between "merged" and "failed".

**A derived fixture cannot assert an unreachable state.** Rendering the expected snapshot with the
production renderer means the test's precondition is one the system can actually produce, so the
branch it exercises is the branch it names.

**The store already held the correct principle; this was the one place it was not applied.**
(session history) The same wave's U12 review moved the guideline routes off a drifting pointer onto
the shared master-lens lookup, under the stated rule *"one resolution rule everywhere"*, refusing to
special-case the bridge "because special-casing would re-open exactly the divergence R26 exists to
prevent." The generation-view snapshot kept a private, frozen copy of a spec-derived value instead
of resolving from the live spec — the same divergence, one artifact over.

## Prevention

1. **Derived or cached columns: refresh on CONTENT MISMATCH, not on absence.** Any column written by
   a producer whose shape can change (a key list, a spec, a template, a prompt version) must have its
   repair path triggered by comparing the stored value against a fresh derivation. `IS NULL` /
   `=== ''` / `length === 0` answers "was this ever written", never "is this still right". If a
   fresh render is too expensive to compute on every call, store the producer's version or a hash of
   it alongside the value and compare that — but compare something that moves when the producer moves.

2. **Enumerate the states of a nullable derived column as {absent, empty, present-and-current,
   present-and-stale} — four, not three.** The origin design here reasoned carefully about the first
   three and shipped a deliberate rule for each. The fourth is the one that only appears after the
   producer changes, which is why it is missing from the design discussion that felt complete at the
   time. If a column can be produced by two different versions of its producer, it has a stale state.

3. **A migration affordance is not a freshness mechanism — mark it, and give it an expiry.** A gate
   written to handle "rows that predate this column" becomes dead code the moment every row is
   populated, and dead code in a repair path reads exactly like working code. Say in a comment which
   population the gate exists for, and what should replace it once that population is empty.

4. **When you delete an unconditional write, go find who was reading its shadow.** Before removing
   the last always-fires write from a function, grep every caller for logic that infers "something
   changed" from "the call returned" — version bumps, `updated_at` stamps, cache invalidation,
   "completed" statuses, change banners. Make the write set (or a boolean) an explicit part of the
   return so the compiler carries the invariant instead of a coincidence.

5. **A fixture for a derived column must be DERIVED in the test, not hand-written.** Call the same
   renderer/serializer production calls and feed it the same input the fixture row claims to hold. A
   hand-written string can encode a row state the system cannot reach, which silently redirects the
   test to a different branch than the one in its name. Review rule: any test fixture holding a
   string that some function in `src/` is responsible for producing is a defect unless that function
   produced it.

6. **The concrete test shape that would have caught instance 1** — a "stale, not missing" case
   alongside the existing "missing" case
   (`__tests__/lib/clients/editorial-guideline-approve.test.ts:330-371`):

   ```ts
   // ABRIDGED — the fixture row is built inside buildClient({ readRow: { … } }); the comment and
   // both expectations below are verbatim.
   it('re-renders an approved, UNEDITED row whose stored view is STALE (not just missing)', async () => {
     const fresh = renderGuidelineGenerationMarkdown(payload, TINY_SECTIONS)
     const { client, spies } = buildClient({
       readRow: {
         version: 5,
         version_at_approval: 5, // unedited — the byte-identity precondition
         // Non-empty — a real post-U16 approval — but rendered from a narrower key list.
         rendered_generation_markdown: '## §17 Competitors\n\nBernama\n',
         /* … */
       },
       casReturnRows: [{ id: VERSION_ID }],
     })
     const result = await approveCurrentVersion(client, { /* … */ sections: TINY_SECTIONS })
     expect(result).toEqual({ status: 'generation_view_backfilled' })
     expect(spies.update).toHaveBeenCalledWith({ rendered_generation_markdown: fresh })
   })
   ```

   Two properties make it load-bearing: the stored value is NON-EMPTY (so an absence test cannot
   pass it) and the expected value is the RENDERED one (so it pins the exact bytes, not just "some
   write happened"). Keep the null and whitespace-only cases too (same file, lines 716 and 754) —
   the comparison must still cover them. Verify non-vacuity by mutation: revert the trigger to
   `generationView == null || generationView.trim().length === 0` and this test must go red.

   Mutation is necessary and **not sufficient**, and this doc is its own counterexample: the OLD
   test also went red under the always-run mutant, and was still blind to the bug, because its
   fixture was a row production cannot occupy. Pair the mutant with the reachability question — *can
   production ever produce this fixture row?* — and see
   [`a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md`](../conventions/a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md),
   which is the store's standing account of the technique's limits.

7. **Do not verify a migration against the population where the bug is unobservable.** "All existing
   rows NULL as designed" confirms the branch you wrote and says nothing about the branch you did
   not. When a probe can only observe one state of a column, say so in the verification note rather
   than reporting it as coverage.

8. **Mocks are contracts — pin them to the real shape.** A `vi.mock` factory returning a shape
   production no longer has is invisible until the production signature moves, and then it fails for
   the wrong reason. When a function's return type changes, grep for every mock of that module in
   the same commit; when a mock is deliberately simplified, say in a comment which field it drops
   and why the test does not need it. The mock that returned a bare payload here removed the very
   field the route branches on.

9. **Assert on the SIDE EFFECT, not the status.** The matching test for instance 2 —
   `writes NOTHING and still completes when the merge wrote no fields`
   (`__tests__/api/clients/editorial-guideline/brand-research-merge-outcome.test.ts:252-267`) —
   checks `captured.guidelineUpdate` is `undefined` as well as `status === 'completed'`. A
   status-only assertion would have passed both before and after the fix.

## Related Issues

- [`gate-evidence-must-be-about-the-exact-thing-being-gated.md`](../conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md)
  — the family root. It covers evidence about a merely-similar SUBJECT. This doc is the case where
  the subject is right and the PREDICATE's equivalence expired.
- [`a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md`](../conventions/a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md)
  — closest sibling. Its "make freshness the test rather than presence" is a near-miss rather than
  coverage: freshness there means the *age* of a timestamp receipt, chosen while designing the
  field, not "is the stored value still what today's producer emits". Its Related section contrasts
  two axes, wrong-subject and wrong-lifetime; this doc is a further one — right subject, right
  lifetime, nothing erased, a predicate that was only equivalent under a frozen schema.
- [`guard-predicate-queries-state-its-own-preceding-write-already-changed.md`](guard-predicate-queries-state-its-own-preceding-write-already-changed.md)
  — same module family and the same observable signature ("deleting the guard changed nothing").
  Its detection rule is a ONE-WAY test ("no test goes red → you found it") scoped to unsatisfiable
  predicates, so this case is not strictly a counterexample to it — the predicate here was
  satisfiable, firing on every null row. What the second-order finding adds is the converse limit:
  a test can exist, be sensitive to the guard, and still catch nothing when its fixture is
  unreachable from production.
- [`a-correct-skip-must-record-that-it-skipped.md`](../conventions/a-correct-skip-must-record-that-it-skipped.md)
  — instance 1 is an unrecorded skip in a data-repair path, where "correctly up to date", "skipped
  wrongly" and "never ran" all read identically to the operator running the remediation.
- [`a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md`](../conventions/a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md)
  — the prior art on mutation testing's limits, and where this doc's second-order finding is
  recorded as a further mechanism. Its existing four are all about whether a check can discriminate
  correct from broken *given* its fixture; the self-inconsistent fixture is the other question —
  whether the fixture describes a row the system can occupy at all.
- [`fallback-reroute-born-stale-created-at-premature-recovery.md`](fallback-reroute-born-stale-created-at-premature-recovery.md)
  — the "pick the right clock" member of the same proxy family.
- [`a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md`](../conventions/a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md)
  and [`test-needles-must-derive-from-the-production-string-except-one-wording-pin.md`](../conventions/test-needles-must-derive-from-the-production-string-except-one-wording-pin.md)
  — the two nearest statements of the fixture lesson; this adds the self-inconsistent-fixture axis.
- [`manifest-prebuild-generator-schema-drift-strips-fields.md`](../integration-issues/manifest-prebuild-generator-schema-drift-strips-fields.md)
  — the same "a field list grew and a second consumer silently did not" hazard, outside this module.
- GitHub #359 — "Live clients: validate + approve their editorial guidelines — the agent reads none
  today". Upstream of instance 1: the source of the "re-approve each client once" remediation that
  the absence-gated repair path turned into a no-op.
- PRs #562 (fixes both instances) and #563 (narrows the research engine, making instance 2's
  declining path the common case). Origin of the derived column: PR #535 (unit U16, ENG-258).
