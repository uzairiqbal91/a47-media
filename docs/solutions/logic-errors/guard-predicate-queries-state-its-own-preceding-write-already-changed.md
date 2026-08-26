---
title: "A guard that queries state its own request already wrote is unsatisfiable, not conditional — pin the input before the mutating call, don't substitute a different query"
date: 2026-08-06
module: master-lens
problem_type: logic_error
category: logic-errors
component: service_object
severity: high
symptoms:
  - "Every Master Lens re-generate silently promoted the new version to Definitive, including for clients already live, with no operator decision and no confirm dialog"
  - "`workspaceHasCurrentDefinitiveMasterVersion` always returned `present=false` — it asked for a row that is both `is_definitive` and `is_current`, but generation had already cleared `is_current` on every prior version and inserted the new row un-promoted"
  - "Deleting the guard changed nothing observable — the guarded branch already ran on every call"
  - "No 4xx, no 5xx, no ops alert, no log line. The route returned its normal 201 either way"
  - "Unit tests, `tsc`, and a manual production smoke test all passed — none exercised the re-generate-after-promotion sequence"
root_cause: logic_error
resolution_type: code_fix
related_components:
  - "src/app/api/clients/[workspaceId]/master-lens/generate/route.ts"
  - "src/lib/clients/lens-persistence.ts"
  - "src/lib/clients/definitive-master-lens.ts"
  - "src/lib/workspace/staff-workspace-client.ts"
  - "src/lib/workspace/workspace-types.ts"
tags:
  - unsatisfiable-guard
  - post-mutation-read
  - master-lens
  - definitive-promotion
  - onboarding-gate
  - request-ordering
  - eng-238
  - code-review-catch
---

# A guard that queries state its own request already wrote

## Problem

`POST /api/clients/[workspaceId]/master-lens/generate` guarded its auto-promotion step with a
predicate that could not be true at the moment it ran.

```ts
// src/app/api/clients/[workspaceId]/master-lens/generate/route.ts — BEFORE
const promotable = await workspaceHasCurrentDefinitiveMasterVersion(session.client, workspaceId)
if (promotable.ok && !promotable.present) {
  /* auto-promote the new Master Lens to Definitive */
}
```

`workspaceHasCurrentDefinitiveMasterVersion` asked `lens_versions` for a row with
`is_definitive = true` **and** `is_current = true`, joined to a `master` lens row scoped to the
workspace. A sound question — but it was asked *after* `generateMasterLensForClient(...)` in the same
handler, and generation destroys both of its preconditions:

```ts
// src/lib/clients/lens-persistence.ts:134-138 — every prior version stops being current
.update({ is_current: false }).eq('lens_id', lensId).eq('is_current', true)

// src/lib/clients/lens-persistence.ts:170-171 — and the new row lands un-promoted
is_current: true,
is_definitive: false,
```

A workspace has exactly one master lens row, and that is a **database guarantee**, not an app
convention: `idx_lenses_workspace_type_unique` is a partial unique index on
`(client_workspace_id, lens_type)` (`supabase/baseline/0001_public_schema.sql:5168`), with no
`archived_at` exception — so there is at most one such row, archived or not. `upsertLensForType`
reads it with `.maybeSingle()` and inserts only if absent
(`src/lib/clients/lens-persistence.ts:49-58`). That single `UPDATE` therefore clears `is_current`
across the *whole* candidate set, and the one row left current is the one just inserted with
`is_definitive: false`. By the time the gate ran, no row could satisfy the conjunction, for any
workspace. `promotable.present` was always `false`, the branch always ran, and the guard was dead
code that read like a guard.

That distinction matters for the diagnosis. A guard that is *usually* false is a tuning problem; a
guard the schema makes *always* false is a structural one. Here the index is what turns "this rarely
fires" into "this cannot fire".

**Consequence.** Every re-generate auto-promoted the new lens to Definitive — including for clients
already live. Definitive is the writer agent's autonomous-publishing anchor, and under U9a promotion
also flips `client_workspaces.onboarding_status` to `onboarded` via a CAS
(`src/lib/clients/master-lens-definitive.ts:170-179`) — the authorization state
`resolveWorkspaceActor`'s `requireOnboarded` fold gates on
(`src/lib/workspace/resolve-workspace-actor.ts:154`, documented at `:168` as "roughly twenty call
sites"). A routine "Re-generate Master Lens" click silently moved a live client's publishing anchor,
with no operator decision and no error anywhere.

Caught in code review before merge. There was no customer impact; the severity reflects blast radius
had it shipped.

## Symptoms

- Re-generating on an already-live client re-promoted the lens without the confirm dialog the
  explicit path (`DefinitiveConfirmDialog` -> `/master-lens/[lensId]/definitive`) requires.

  > **2026-08-26 (ENG-421):** both are gone. Generation no longer promotes at all (KTD3), and the
  > standalone promote endpoint was deleted with its dialog — it had become a reachable way around
  > the receipt, which is now the single act that takes a workspace live. The LESSON is untouched
  > and, if anything, sharper: the lens-saved workflow carries the workspace's liveness in its
  > enqueue payload precisely so it never re-reads a column its own first step writes.
- Deleting the guard changed nothing observable — the truest signature of the class.
- No 4xx, no 5xx, no ops alert, no log line. The route returned its normal 201 either way.
- Invisible when reviewing the route alone: the branch reads as conditional, and the predicate it
  calls is a correct, well-documented query. The defect exists only in the *ordering* between the
  route and `lens-persistence.ts`.

## What Didn't Work

**The unsatisfiable predicate was not an oversight — it replaced a working condition, deliberately.**
The prior gate was `session.workspace.onboarding_status === 'onboarding'`, and the swap was defended
in a 12-line comment under the rule:

> an auto-promotion trigger must never read a column that promotion writes

The reasoning: once promotion writes `onboarding_status`, gating on it makes the trigger its own
output. The first promotion flips the workspace, every later re-generate then skips promotion, and
because the save path clears `is_current` the client is left holding a version that is Definitive but
not current — a state the editorial-guideline generate route refused *at the time* (it then required
`is_current AND is_definitive`). Under KD13 the guideline is optional, so — the argument went —
nothing would ever unstick it. **R38/ENG-256 has since removed even that**: the route resolves through
`resolveApprovedLensVersion`, deliberately independent of currency
(`src/app/api/clients/[workspaceId]/editorial-guideline/generate/route.ts:106-113`, docblock `:28-29`),
so the wedge claim is now false twice over.

The instinct is reasonable. The specific wedge claim was **false**. `MasterLensStep` renders the
"Mark this Master Lens as Definitive" checkbox and Submit button for any displayed version that is
not Definitive (`src/components/clients/MasterLensStep.tsx:568-587`). Recovery is one explicit
operator click — precisely the review step a live client's voice anchor should require anyway. The
"wedge" was a normal state with a visible exit.

So the replacement traded a **recoverable, visible** state for an **invisible, unconditional** one.

**The process that was supposed to catch this did catch the original problem — and then never
re-examined the fix.** (session history) Before any U9a code was written, an 11-agent, three-
adversarial-lens review ran against the drafted plan and produced
`docs/plans/2026-08-05-002-u9-unlock-gate-reviewed-plan.md`, surfacing 10 defects, "all accepted,
none rejected". Its headline finding — the one flagged as "the one that would have hurt" — was
exactly the dependent-column problem above, verified firsthand by reading the line. The fix written
for that finding is the defect documented here. No alternative gate design appears to have been
proposed and rejected; the review converged directly on "check whether a current+Definitive version
already exists", and that answer was never subjected to the same adversarial pass that produced it.

**Every automated gate passed.** (session history) The implementing session recorded 15/15 and
114/114 test runs green, `tsc` clean at the 8 pre-existing baseline errors, and an operator smoke
test on a Vercel preview against production data reported as passing. None of them exercised the
re-generate-after-promotion sequence, so none could have failed. The gap is not noted anywhere in
that session — the fix shipped as believed-correct, not as a known limitation.

**Detection required cross-file reading.** Three independent reviewers plus an independently-routed
cross-model adversarial pass each found it — none from the route in isolation. You had to hold the
route and the persistence layer in view at once to see that the query's own preconditions had been
destroyed earlier in the same request.

## Solution

Fixed in PR 515 (merge commit `06a52a5a`, reachable from `origin/main`). Two changes:

**1. Ask the question at a point where the answer still means something.** Capture the workspace's
live-ness at the top of the handler, before anything in the request mutates it:

```ts
// src/app/api/clients/[workspaceId]/master-lens/generate/route.ts:66-76
const workspace = session.workspace as {
  // …
  // Read here, at the top of the handler, so the auto-promotion gate below sees the workspace's
  // live-ness as it was BEFORE this request generated or promoted anything.
  onboarding_status: string | null
}

// …generateMasterLensForClient(...) runs here…

// route.ts:191-192
const notLiveYet = !isWorkspaceUnlocked(workspace.onboarding_status)
if (notLiveYet) { /* auto-promote */ }
```

**2. Delete the now-dead predicate.** `workspaceHasCurrentDefinitiveMasterVersion` is gone from
`src/lib/clients/definitive-master-lens.ts`; only the currency-free `workspaceHasDefinitiveMasterLens`
remains (`:69`), and the module header records why the sibling was removed rather than leaving a
plausible-looking helper for the next caller to reach for (`:13-17`).

`isWorkspaceUnlocked` is `status === 'onboarded'` and nothing else
(`src/lib/workspace/workspace-types.ts:59-61`), so an unrecognised lifecycle value fails closed
toward "still onboarding" — which for *this* gate is the safe direction: it promotes rather than
stranding a client locked forever.

## Why This Works

The old gate and the new gate ask the same business question — *is this client already live?* — but
only one asks it of state the request has not already overwritten.

`onboarding_status` on `session.workspace` is a **snapshot**, taken by `createStaffWorkspaceSession`
before the handler body runs. Nothing later in the request rebinds it. Promotion writes the column in
the database, but it cannot mutate the local copy the gate reads, so the trigger is not its own
output in any way that matters — the author's rule was about a *fresh read*, and this is not one. The
rule survives; the implementation that honoured it does not.

That is the general shape: when a guard's input is at risk of being written by the thing it guards,
the fix is usually to **pin the input earlier**, not to substitute a different query. Substituting a
query changes the question. Pinning the read keeps the question and fixes the timing.

## Prevention

**The transferable rule.** A guard is only meaningful if the state it queries still means what the
guard assumes *at the moment the guard runs*. Before trusting any conditional, trace what the same
request has already written between the state being established and the guard reading it. Ordering
**within one request** is a first-class review question — this was not a concurrency edge case, not a
race, not a rare interleaving. It was 100% reproducible, single-threaded, and every time.

**How to detect the class.** An unsatisfiable predicate has a signature: *the guarded branch behaves
identically with the guard deleted.* Two questions catch it:

1. "Construct an input that makes this condition false. Does that input exist at this point in the
   request?" If you cannot name one, the guard is decoration.
2. "If I delete this `if` and always run the body, what test goes red?" If the answer is "none", you
   have found it — write that test before you write anything else.

   The converse does not hold, and this is the standing limit on the technique. A mutant that turns a
   test red proves the guard is load-bearing *on that fixture* — not that the guard is right, and not
   that the fixture is a row production can reach. ENG-241 is the worked case: a repair arm's absence
   test killed the always-run mutant and was still wrong, because its fixture hand-wrote a value for a
   DERIVED column that the real renderer could not produce from the accompanying payload, so the
   branch the test exercised was not the branch it named. Pair this question with a second one — "can
   production ever produce this fixture row?" — and derive any fixture value some function in `src/`
   owns by calling that function.

**Re-review the fix, not just the finding.** The defect here was born inside the remedy for a
correctly-identified problem. A review that surfaces a defect has done half the job; the patch
written in response is the newest and least-examined code in the change, and it deserves the same
adversarial pass that produced it.

**Review this class cross-file.** The route was correct-looking on its own; so was the predicate. The
defect lived in neither file, only in their composition. When a handler calls a mutating helper and
then queries the tables that helper touches, read them together or you will not see it.

**The second-order trap: a cast cannot check what a select fetched.** The fix reads
`onboarding_status` through `session.workspace as { … onboarding_status: string | null }`
(`route.ts:66-76`), and the column arrives from a hand-written select string in a different file
(`src/lib/workspace/staff-workspace-client.ts:114-116`). Trim `onboarding_status` out of that string
and the field becomes `undefined`; `isWorkspaceUnlocked(undefined)` is `false`; `notLiveYet` is
permanently `true`; and the original defect returns — with **no type error anywhere**, because a cast
asserts rather than checks. A source-scanning test now pins the select
(`__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts:239-254`): it reads the file, extracts the
select string, and asserts `onboarding_status` is among its columns. Any guard whose input crosses a
cast boundary needs this kind of pin, because the compiler has been told not to look.

**Test at the boundary where the safety property lives.** Before the fix, that line had **no
executable test** — which is exactly why an unsatisfiable condition reached review.
`__tests__/api/clients/master-lens/generate.test.ts:128-188` now covers five route-boundary cases
(promotes while onboarding; does **not** promote when already live; unrecognised status promotes; a
throwing promotion reports `unlock: 'failed'`; a non-promoting status raises an ops alert).
Mutation-verified by running them:

| gate expression | result |
|---|---|
| `!isWorkspaceUnlocked(workspace.onboarding_status)` (shipped) | 5 passed |
| `true` — i.e. the original always-promote defect | 1 failed |
| `isWorkspaceUnlocked(...)` — inverted | 5 failed |

The always-true mutant failing exactly one test is the point: that one test *is* the guard's proof of
existence. Without it, the defect is untestable and therefore invisible.

## Related

- [A liveness guard must read evidence that survives the transitions it detects](../conventions/a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md)
  — the same shape across invocations rather than within one: a probe wired to a field that the
  normal-path write erases. That doc fixes it by making the evidence durable; this one fixes it by
  pinning the read before the mutation. Different remedies, same diagnostic question.
- [A safety gate must be cleared by evidence about the exact thing being gated](../conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md)
  — its three-line test exposes this bug on line 3: the predicate queries the right resource, but a
  fact the request itself had already falsified.
- [A gate proven non-vacuous by mutation testing can still be vacuous](../conventions/a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md)
  — the source of the mutation-testing discipline used above, and the standing caveat on it. Its
  mechanisms sit in the test harness rather than in a production conditional, which is exactly why it
  is easy to file as someone else's problem: read it as the limit on the detection rule above, not as
  a different subject.
- [A proxy predicate becomes a silent no-op when the schema grows](a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md)
  — same module family and the same observable signature, and a further fixture mechanism: a fixture
  that is self-inconsistent (a hand-written value for a derived column its own payload cannot produce)
  is unreachable from production, so a mutation-proven test can still be testing nothing.
- [Master Lens Definitive badge read a JSONB payload copy the promotion never writes](../ui-bugs/master-lens-definitive-flag-reads-stale-json-payload-not-column.md)
  — the canonical incident on this flag, and the origin of the rule that `lens_versions.is_definitive`
  is the column-only source of truth. This predicate queried it correctly; the bug was *when*.
- [Mission Control and Clients sidebar disagree: a silent PostgREST 400 emptied the Definitive-lens gate](../integration-issues/mission-control-clients-definitive-lens-visibility.md)
  — the same `is_definitive AND is_current` query shape failing empty for a different reason.
