---
title: "A fixture that constructs a state never names the path that produces it — trace to the writers before telling anyone how to reproduce it"
date: "2026-08-18"
category: "conventions"
module: "src/lib/brand/brand-identity.ts, src/lib/brand/__tests__/guideline-approval-state.test.ts, src/lib/clients/editorial-guideline-saver.ts, src/lib/clients/editorial-guideline-persistence.ts, src/lib/clients/editorial-guideline-rollback.ts, src/app/api/clients/[workspaceId]/editorial-guideline/generate/route.ts"
problem_type: "convention"
component: "testing_framework"
severity: "high"
applies_when:
  - "about to tell anyone how to reproduce, demo, or smoke-test a state a detector alerts on"
  - "the only evidence the state exists is a hand-built test fixture that sets the columns directly"
  - "estimating how often a state occurs, or which clients are in it, from tests rather than from write sites and production rows"
  - "a test case is named after a user action (re-drafted after approval) but only asserts a row shape"
  - "an in-place edit and a new-version insert both touch the same table, and only one of them produces the state"
symptoms:
  - "the reproduction steps are read off the test case NAME rather than off any code path that writes the columns"
  - "following the instructions produces no banner, so a non-technical tester concludes the shipped feature is broken"
  - "green unit tests prove the detector READS the state correctly and say nothing about what WRITES it"
  - "the wrong steps ship inside a merged PR body and a persistent memory file before anyone runs them"
root_cause: "missing_workflow_step"
resolution_type: "documentation_update"
tags:
  - "test-fixture"
  - "reproduction-steps"
  - "detector-vs-writer"
  - "trace-to-the-writer"
  - "editorial-guideline"
  - "smoke-test"
  - "evidence-gap"
  - "eng-316"
related_components:
  - "service_object — src/lib/clients/editorial-guideline-saver.ts:516 deliberately keeps is_approved true on an in-place edit (a 1Hz autosave must never republish half-typed text), so editing an approved draft is NOT the reproduction path; it lights an Edited since approval indicator instead"
  - "service_object — src/lib/clients/editorial-guideline-persistence.ts:122 passes p_is_approved false inside insertGuidelineVersion; its one production caller is the re-generate route, making it one of only two real producers"
  - "service_object — src/lib/clients/editorial-guideline-rollback.ts:93 is the other producer of the alertable state"
  - "documentation — the unverified steps reached a merged PR body and a persistent memory file addressed to a non-technical user"
---

# A fixture that constructs a state never names the path that produces it

## Context

ENG-316 (PR #599, merged 2026-08-18) split a silent `none` into named states. The editorial-guideline loader requires a version row that is both current and approved — `.eq('is_current', true)` / `.eq('is_approved', true)` at `src/lib/brand/brand-identity.ts:463-464` — and until #599 it answered the same silent `none` whether the client had never been seeded, had a fully written draft nobody clicked Approve on, or had an approved version whose generation view rendered blank. A live client, `south asian desk`, ran eight days in the middle case with 21,053 characters of its own policy never reaching its writer, found only by reading the table (`src/lib/ops/report-guideline-never-approved.ts:13-16`).

The fix classifies the `none` into `never_seeded` / `never_approved` / `approved_empty_view` / `unknown` (`src/lib/brand/brand-identity.ts:92-97`), raises a deduplicated `ops_alerts` row of kind `guideline_never_approved` on the one alertable state (`:492-501`), and banners it for staff on two operator surfaces. 28 tests across five files, mutation-probed, full suite green.

Then the user asked the only question the whole build had never required an answer to: **how do I put a QA workspace into that state so I can see the banner?**

The author answered from the state's *name* — "edit a guideline draft after approval" — and was wrong. This doc is about why that gap existed and how to close it in ten seconds.

## Guidance

**Before you assert how a state arises, grep for the WRITE sites of the columns the detector READS.** Detection tests answer "does the reader classify this state correctly." They cannot answer "which production path produces it." Only the writers can, and finding them is one command.

### Step 1 — name the columns the detector reads

```bash
rg -n "eq\('is_(current|approved)'" src/lib/brand/brand-identity.ts
# 463:    .eq('is_current', true)
# 464:    .eq('is_approved', true)
```

The alertable state is therefore "a current row with `is_approved = false`". Two columns, one table.

### Step 2 — find every writer of those columns, excluding tests

The exclusion is the whole point: a fixture that spells `is_approved: false` is not a writer, and leaving tests in the results is what lets a hand-built row masquerade as a production path.

```bash
rg -n "is_approved\s*:" src --glob '!**/__tests__/**' --glob '!**/*.test.*'
```

On this tree that returns exactly three writes, and they are the complete answer:

- `src/lib/clients/editorial-guideline-persistence.ts:122` — `p_is_approved: false` inside `insertGuidelineVersion`
- `src/lib/clients/editorial-guideline-rollback.ts:93` — `p_is_approved: false` on the copy-forward row
- `src/lib/clients/editorial-guideline-approve.ts:208` — `is_approved: true`, the only writer that ever sets it true

Everything else the grep returns is a type declaration or a field read.

### Step 3 — trace each writer to a user-reachable entry point

```bash
rg -n "insertGuidelineVersion|replace_current_editorial_guideline_version" src
```

- `insertGuidelineVersion` has exactly one production caller: `src/app/api/clients/[workspaceId]/editorial-guideline/generate/route.ts:245` — **re-generate the guideline**.
- The rollback helper's RPC call at `src/lib/clients/editorial-guideline-rollback.ts:88-95` — **roll back to an earlier version**.

Both go through the same Postgres function, which inserts the new row `is_current = true` and demotes the prior one inside one transaction (`supabase/baseline/0001_public_schema.sql:971`). That is the shape that produces the state: **a NEW row inserted unapproved while the previously approved row loses `is_current`.**

### Step 4 — confirm the path you *assumed* does not write it

Negative evidence is as cheap as positive evidence, and it is what would have stopped the wrong answer:

```bash
rg -n "const updateFields" src/lib/clients/editorial-guideline-saver.ts
# 516:  const updateFields: Record<string, unknown> = { json_payload: nextPayload, version: nextVersion }
```

The saver's CAS UPDATE payload carries `json_payload` and `version`. Not `is_approved`. That omission is deliberate and documented at `src/lib/clients/editorial-guideline-saver.ts:484-515`: writing the approval snapshot from the saver would mean "a 1Hz autosave silently republishes half-typed text to a live client's agent while `is_approved` still reads true — approval would stop being the gate on what the agent reads." The sibling brand-research merge follows the same rule for the same reason (`src/app/api/clients/[workspaceId]/brand-research/route.ts:54-60`, which records that flipping `is_approved = false` on merge was tried and reverted because it recreated this exact bug on a live client).

So an in-place edit bumps `version` past `version_at_approval`, which lights an edits-since-approval indicator on both guideline surfaces — the predicate at `src/components/clients/EditorialGuidelineStep.tsx:195-198` and `src/components/workspace/WorkspaceBrandGuideline.tsx:116-119`, rendered at `:231-236` and `:134-139` respectively. Only the workspace surface carries the full "Edited since approval — re-approve to update the agent" wording (`WorkspaceBrandGuideline.tsx:137`); the onboarding step's badge reads "Edits since approval" (`EditorialGuidelineStep.tsx:234`). `is_approved` stays `true`, the agent keeps serving the older approved snapshot, and the workspace is **not** alertable.

### Step 5 — the writers give you the mechanism; only the rows give you the population

Steps 1-4 answer "which paths *can* produce this state." They do **not** answer "has it ever happened, and which arm is populating my alert today." That is a third question with a third kind of evidence, and skipping it is how a corrected claim stays subtly wrong.

Ask the database:

```sql
-- Has the insert-a-new-unapproved-version mechanism ever fired?
-- More than one version row per guideline is only reachable through
-- replace_current_editorial_guideline_version.
select count(*) filter (where nv > 1) as guidelines_re_versioned, count(*) as guidelines_total
from (select eg.id,
             (select count(*) from editorial_guideline_versions v
               where v.editorial_guideline_id = eg.id) nv
      from editorial_guidelines eg) t;
```

On production, 2026-08-18: **4 of 15** guidelines carry more than one version, so the mechanism is real rather than theoretical. Three of those four have *both* versions approved — the signature of a workspace that passed through the alertable state and was approved out of it again.

But the two workspaces sitting in the alertable state right now (`New York Times`, `ZZ U9b Test`) each have **one version and zero approvals ever**. They are there because nobody ever approved them at all — not because anything was re-drafted. So the corrected mechanism claim is true and still describes none of the current population. Three separate questions, three separate answers:

| Question | Evidence that answers it | Evidence that does not |
|---|---|---|
| Does the reader classify this state correctly? | The unit tests | — |
| Which paths can produce it? | Write-site grep, traced to an entry point | The tests; the state's name |
| Has it happened, and to whom? | A query against production rows | The write sites |

### The rule, in one line

Detection tests prove classification. Reproduction requires tracing writers. Population requires querying rows. Never let one stand in for another.

## Why This Matters

A fixture-built state is **invisible by construction** to the question "how does this happen." The test asserts the row into existence:

```ts
// src/lib/brand/__tests__/guideline-approval-state.test.ts:113
const draftVersion = (over: Row = {}): Row => ({ id: 'v-draft', is_current: true, is_approved: false, … })
```

Nothing in writing, running, reviewing, or mutation-probing that test ever requires knowing which code path sets those two fields that way. The suite can be green, thorough, and genuinely non-vacuous while carrying **zero bits** about causation. A green suite provides no protection here at all — not partial protection, none, because the question is outside its subject matter.

This is a distinct failure from the store's vacuous-guard family ([structural guards that match the import](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md), [a gate proven non-vacuous by mutation testing can still be vacuous](a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md)). Every doc in that family describes a check that discriminates nothing. Here the check discriminates perfectly and would go red if the detector broke; the defect is in an inference drawn *alongside* it, which no test was ever going to catch.

The gap is silent right up until it is expensive, and it surfaces at the three worst moments:

1. **Demoing to a non-technical stakeholder.** They follow your reproduction steps, the state never appears, and the reasonable conclusion is that the just-merged feature is broken.
2. **Estimating alert frequency.** "How noisy will this be?" is a question about writers and rows, not about the reader's classification logic. Answering it from the tests produces a confident number about the wrong population — here, "every edit after approval" versus "every un-approved re-generate or rollback", which are wildly different rates, and both differ again from what the live table actually holds.
3. **Writing the runbook.** The operator's first question after an alert fires is "what did someone just do?" A runbook derived from the state name sends them looking at the edit history instead of the generate/rollback audit rows.

There is a second, sharper cost in this case: the true trigger has a worse product consequence than the assumed one. An edit-after-approval leaves the agent reading the last approved text — degraded, but never blind. A re-generate leaves it reading **nothing at all**, instantly, on a live client. Getting the trigger wrong also got the severity wrong, in the safe-sounding direction.

Prior sessions had already circled this without closing it (session history). A 2026-08-16 investigation walked the approval lifecycle against production data, drove three approvals by hand, and confirmed from a live canary that approval is the seam that publishes guideline content to the writer — but every observation it made was of the `is_approved = true` direction. The one production case of post-approval editing it found (`xyz-2`, edited five times since approval) showed drift as `version` advancing past `version_at_approval` **on a still-approved row**, never as a new unapproved row. A 2026-08-16/17 session repaired a live guideline by direct SQL UPDATE and explicitly noted the row was afterwards "still `is_current`, still `is_approved`". Both sessions had the evidence that would have refuted the later claim; neither had been asked the question, so it was never stated as a rule.

Neither had the project's own glossary, which already said it — and now says it outright under **Edited since approval**. Even before that entry existed, `CONCEPTS.md` under **Generation view** stated "the agent reads what approval froze, so editing a guideline … reaches no model until that guideline is approved again." That sentence entails the correction. It was consulted by nobody, because the author did not know there was anything to check.

## When to Apply

Run the write-site grep whenever any of these is true:

- **You are about to tell someone how to reproduce or demo a state.** Reproduction instructions are a claim about causation. They need writer evidence, not reader evidence.
- **You are estimating how often an alert will fire, or who will trip it.** Frequency is a property of the writers, and the current population is a property of the rows — go to both.
- **You are writing a runbook, PR body, or memory entry that says "this happens when…".** These outlive the session and get read as fact by people who cannot check them.
- **The state has a NAME that describes an event.** `re-drafted-after-approval`, `stale-after-refresh`, `orphaned-on-delete` — a name shaped like an event invites you to assume the obvious event of that name produces it. Treat event-shaped names as hypotheses to verify, never as documentation.
- **The state was only ever constructed by fixtures.** If no test drove the production writer end to end, nobody on the team has evidence for the causal claim yet, however many tests are green.

The write-site list is a fact about today's tree, not a permanent one. Closed issue #362 ("Client-reviewer tier: let a client review + approve their own editorial guideline") would add a third approval writer if ever built — re-run the grep rather than trusting this doc's enumeration.

## Examples

**The wrong claim (shipped as prose, addressed to a non-technical user):**

> "the safe way to make one is to edit a guideline draft on a QA workspace after approval, which puts it in the re-drafted-after-approval state this handles"

**The evidence that refutes it:**

`src/lib/clients/editorial-guideline-saver.ts:516` — the in-place edit's CAS UPDATE payload is `{ json_payload, version }`. `is_approved` is not in it, and the comment block above it at lines 484-515 says the omission is load-bearing. An edit leaves `is_approved = true`, so `src/lib/brand/brand-identity.ts:463-464` still matches a row, the loader returns `outcome: 'approved'`, and `classifyUnapprovedGuideline` (`src/lib/brand/brand-identity.ts:370`) is never even reached. No alert, no banner.

**Where the wrong claim came from:**

The test at `src/lib/brand/__tests__/guideline-approval-state.test.ts:185` is named "re-drafted after approval: an OLD approved version does not make the live state approved". It builds the state by hand — a `draftVersion()` plus an `approvedVersion({ id: 'v-old-approved', is_current: false })`. It is a correct test of the reader. "Re-drafted after approval" then got read as "edited after approval", which is a different event in this system, and one that does not produce the state. The name is not the test's invention — it came from the ENG-316 plan, which has since been amended to drop it (its R2 and U1 test-scenario list now name the state by its row shape, with a correction note explaining why). What survives in the tree is the committed test name at `guideline-approval-state.test.ts:185`.

**The right claim:**

> To reproduce: on a QA workspace with an approved guideline, either **re-generate** the guideline (`POST /api/clients/[workspaceId]/editorial-guideline/generate`) or **roll back** to an earlier version — and do not approve the result. Both insert a new `is_current`, `is_approved = false` row through `replace_current_editorial_guideline_version` and demote the approved one. Editing the draft in place does **not** work: approval survives an edit by design, so the agent keeps serving the last approved snapshot and the workspace stays non-alertable.
>
> Product consequence, sharper than "the client's edits are not live": at the instant of an un-approved re-generate, a live client's agent loses its guideline **entirely** — which is precisely the silent failure ENG-316 exists to surface.

**And the claim the corrected version still did not make:** neither workspace alertable on 2026-08-18 got there by re-drafting. Both have a single version and no approval in their history. The mechanism claim was right; the population claim needed the table.

**How it was caught:** not by a test — no test was about this. It shipped into a merged PR body and a persistent memory file, and was caught only because the author re-read the saver while preparing the smoke-test guide. The grep in Step 2 would have caught it in one command, before the sentence was written.

## Related

- [A verdict column can store the decision without the evidence behind it](a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md) — the same
  write-site walk, one question over: there the question is "which path produces this state", here
  it is "which of this decision's inputs survives to the row". Its shape census is Step 5's
  `count(*) filter` applied to a row *shape* rather than a population, guarding a display surface
  rather than a set of reproduction steps.

- [A read site is not a live caller](a-read-site-is-not-a-live-caller.md) — the reader-side half of the same axis. It walks readers → callers to prove a path is live; this doc walks a state → its writers to prove how it arises. Its evidence ladder has no rung for the write-site walk.
- [A proxy predicate becomes a silent no-op when the schema grows](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md) — nearest prior art, same module and columns. Its rules govern fixture *validity* ("can production produce this row at all?"); this one governs fixture *provenance* ("which writer does, and has it?"). Its reachability check stops one question short.
- [A gate proven non-vacuous by mutation testing can still be vacuous](a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md) — the store's register of what a mutation-clean test still fails to prove. Producer identity is another axis: there the check fails to discriminate, here it discriminates and the inference beside it is wrong.
- [A non-vacuity gate cannot find a blind spot it was drawn from](a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md) — the same provenance question one layer over. There the plant list was sampled from the instrument's own visible set; here the causal claim was sampled from the test's own fixture. Both are answered by deriving a second list from outside the thing being validated.
- [A pre-fill can arm a code path that has never run in production](a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md) — the same "which writer produces the arming state" question from the risk side; count the armed rows, not the deployed code.
- [A guard that queries state its own request already wrote is unsatisfiable](../logic-errors/guard-predicate-queries-state-its-own-preceding-write-already-changed.md) — same columns, same reader-and-writer-in-view-together detection move, scoped to ordering within one request.
- [Gate evidence must be about the exact thing being gated](gate-evidence-must-be-about-the-exact-thing-being-gated.md) — family root. Here the question was "how is this state produced?" and the evidence used was the state's name plus a green detection test.
- Issue #359 (live clients: validate + approve their editorial guidelines) — upstream of this problem area, and the same genre: an operator instruction written from an assumption about a code path.
