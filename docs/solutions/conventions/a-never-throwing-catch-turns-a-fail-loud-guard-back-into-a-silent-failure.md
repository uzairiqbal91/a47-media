---
title: "A never-throwing catch turns a fail-loud guard back into a silent failure — one layer up from the fix that added it"
date: "2026-08-05"
category: "conventions"
module: "src/lib/lens/lens-assembly.ts, src/lib/brand/brand-identity.ts, src/lib/lens/approved-lens.ts, src/lib/automation/orchestrator.ts, src/lib/ops/report-brand-voice-failure.ts"
problem_type: "convention"
component: "service_object"
severity: "high"
applies_when:
  - "adding a fail-loud guard (a thrown error, a strict validation) to a lower-layer module without tracing every caller up to the point where the exception is actually caught"
  - "the caller of that module has a pre-existing never-throwing contract — a catch-all returning an empty or fallback value because the call sits on a hot, paid, or best-effort path (image generation, agent prompt assembly, a durable effect that must not strand a paid run)"
  - "a catch-all currently only console.errors instead of raising a visible, staff-facing signal — the failure has no surface anyone watches"
  - "folding a genuine transient or read error into the same fallback outcome as an intentionally absent value (e.g. `none`), so a downstream caller can no longer distinguish 'retry' from 'this legitimately does not exist'"
  - "reviewing a fix's own follow-up pass for the identical blind spot it was just fixing one layer down"
tags:
  - "fail-loud"
  - "never-throw-contract"
  - "ops-alert"
  - "brand-voice"
  - "house-lens"
  - "silent-failure"
  - "error-vs-absence"
  - "eng-234-236"
symptoms:
  - "a generation succeeds and reads plausibly, but approved brand voice never reached the model — no error, no marker anywhere a human would see"
  - "an operator sees a generic message ('House Lens not found or archived') for a lens that exists and is approved, because a transient read error and a genuinely absent lens render as the identical outcome"
  - "the only trace of a failure that should have alerted staff is a console.error line, because the catch immediately downstream is contractually never-throwing"
root_cause: "logic_error"
resolution_type: "code_fix"
related_components:
  - "src/lib/agent/workspace-context.ts — gates the entire House Lens block on `if (brand.lensMarkdown)`, which is why an emptied identity vanishes with zero trace"
  - "src/lib/ops/report-ops-alert.ts — the shared best-effort, never-throwing ops_alerts sink that report-brand-voice-failure.ts wraps"
  - "testing_framework"
---

# A never-throwing catch turns a fail-loud guard back into a silent failure

## Context

U2 of the client voice chain (PR #511, ENG-234/235/236) introduced `src/lib/lens/lens-assembly.ts`
after an instrumented trace measured the writer model reading 59% of the approved Master Lens:
every generation path rebuilt markdown from six structured fields while the approved full document
sat unread in the same row under `json_payload.<lens_type>_lens_md`.

The new module's defining design choice was to **fail loud**. It throws in two places rather than
degrading:

- over the derived character budget it raises `LensBudgetExceededError`
  (`src/lib/lens/lens-assembly.ts:190-191`, class at `:143-156`) instead of truncating;
- given a row whose `lens_type` key is absent it throws (`:177-183`) instead of falling back to the
  six-field reconstruction.

The module header states the rationale in one line: a lens that outgrows its budget "is a thing to
fix, not a thing to trim the end off in silence" (`:44-45`).

The change was reviewed by eleven local reviewers plus an independent cross-model adversarial pass
(`ba65f9da`'s commit message records the roster and that eight findings survived validation). Three
of those reviewers and the cross-model peer independently raised the same objection — a subset the
commit message does not itemise, so take the "three" as this review's own record rather than
something the repository evidences. Both throws sit under callers that are **contractually
never-throwing**, and both of those callers caught everything and returned a fallback:

1. `loadBrandIdentity` (`src/lib/brand/brand-identity.ts:255-376`) catches at `:344` and returns
   `emptyIdentity(workspaceId)`. Its contract is real: "image generation and the agent prompt must
   never be blocked on branding" (`:18-19`). Before the fix that catch only `console.error`'d.
   Downstream, `src/lib/agent/workspace-context.ts:218` gates the entire House Lens block on
   `if (brand.lensMarkdown)`, and `emptyIdentity` sets `lensMarkdown: null` (`:87`) — so an empty
   identity makes the brand-voice section vanish from the agent prompt with no marker at all.
2. `loadRunLensText` (`src/lib/lens/approved-lens.ts:156-193`) catches and returns `''`. Its
   contract is also real: angle selection is a durable effect, and failing it would strand a paid
   run over branding.

The same throw was not silenced everywhere. `assembleLensText` has **six production callers**, and
the other four let the throw through: `prepareRun` (`src/lib/automation/orchestrator.ts:405`) and
the three `pipeline.ts` stages (`:125` angles, `:246` storyboard, `:516` content), none of which has
an enclosing `try`. **One throw, six callers, two of them mute.** That asymmetry is the whole point:
identical calls to the same function, and whether the guard is loud or silent depends entirely on
which caller you land in. It is why the audit has to be per-caller and cannot be reasoned about at
the throw site.

The net effect on the two muted paths was the original defect, reintroduced through its own fix:
the generation succeeds, the piece reads plausibly, and nothing records that the client's voice
never reached the model.

**This gap was never discussed while the code was being built** (session history). The build
sessions researched an existing character-budget convention before choosing the cap, and when the
new `lens_type` guard broke unrelated test fixtures the response was to fix the fixtures rather
than relax the guard — the throw was treated as correct and the work moved on. No transcript
excerpt shows the throw/catch interaction at the callers being considered at all.

## Guidance

**When you make something throw, audit every catch above it.** A `throw` added for safety is only
as loud as the quietest handler on its path. Before merging a new throw, enumerate its callers out
to the nearest boundary that is allowed to fail, and classify each: does it propagate, or does it
have a never-throw contract? A `grep` for the function name plus a read of each caller's error
handling is the whole audit; skipping it is how a loudness change becomes a no-op.

**The never-throw contract is usually not the bug.** The two contracts here were correct and were
kept. What was wrong is that the catches were *undifferentiated* (every failure produced the same
fallback) and *unobservable* (`console.error` is not a surface anyone watches). Fix those two
properties and keep the contract:

```ts
// src/lib/brand/brand-identity.ts:344-375 (after)
} catch (err) {
  const overBudget = err instanceof LensBudgetExceededError
  console.error('[brand-identity] falling back to an EMPTY identity', { workspaceId, overBudget, err })
  await reportBrandVoiceFailure(serviceClient, {
    dedupeKey: workspaceId,
    message: overBudget
      ? 'Lens document is over budget; the agent and image generation ran with NO brand identity'
      : 'Brand identity load failed; the agent and image generation ran with NO brand identity',
    context: { workspaceId, surface: 'loadBrandIdentity', overBudget, error: /* … */ },
  }).catch(() => {})
  return emptyIdentity(workspaceId)   // contract preserved
}
```

**Differentiate error classes whose operator response differs.** The over-budget case is named
separately (`brand-identity.ts:356`) because a transient failure means "retry" while an over-budget
document means "shorten it or raise the cap" — and it will fail identically on every subsequent
generation for that workspace until someone does one of those. One message for both sends the
operator down the wrong path half the time.

**The alerting façade must itself be best-effort.** `reportBrandVoiceFailure`
(`src/lib/ops/report-brand-voice-failure.ts:39-49`) wraps `reportOpsAlert`
(`src/lib/ops/report-ops-alert.ts:33-130`), whose documented contract is "BEST-EFFORT, ALWAYS.
Never throws, never changes the caller's behavior" (`:7-9`), with an absolute backstop catch at
`:126-129`. Both call sites additionally append `.catch(() => {})`. Alerting that can throw would
break the very contract you are trying to preserve.

**A never-throwing resolver that returns a sentinel must let the sentinel distinguish "absent" from
"failed".** Otherwise the caller reports the wrong cause with full confidence.
`resolveApprovedLensVersion` originally folded a read error into `{ outcome: 'none' }`, and
`prepareRun` rendered `none` as `'House Lens not found or archived'` — true of neither fact — which
sent an operator hunting for a deleted lens that was sitting right there, and hid that retrying was
the correct response to exactly one of the two. The union now carries a dedicated arm
(`src/lib/lens/approved-lens.ts:66-72`), both read-error paths return it, and `prepareRun` maps
three distinct facts to three distinct messages (`src/lib/automation/orchestrator.ts:387-400`):

```ts
if (resolved.outcome === 'error') {
  throw new Error('House Lens could not be read — the lens version lookup failed; retry')
}
throw new Error(
  resolved.outcome === 'awaiting_promotion'
    ? 'House Lens has no Definitive version yet — promote the Master Lens before generating'
    : 'House Lens not found or archived',
)
```

The same shape has bitten this repo before in a different module:
[`mission-control-clients-definitive-lens-visibility.md`](../integration-issues/mission-control-clients-definitive-lens-visibility.md)
records a swallowed error leaving the Definitive-lens set empty, so a visibility gate filtered out
everyone — "genuinely none" and "failed to determine" collapsed into one falsy state.

**Expect the fix to have the same blind spot, and re-run the audit on the fix itself.** The first
draft of this fix instrumented `loadBrandIdentity`'s catch and stopped there. But
`resolveApprovedLensVersion` is *also* never-throwing, so its read error never reaches that catch —
the freshly-observable handler could not see it. A separate alert was needed one layer down, at
`src/lib/brand/brand-identity.ts:214-220`, gated on `outcome === 'error'` only, with
`awaiting_promotion` and `none` deliberately not alerted because those are ordinary states rather
than failures. Adding observability to one never-throwing layer does nothing for the never-throwing
layers beneath it.

### Distinguish this from a catch that never fires

A different silent-catch trap is recorded in
[`pr216-credit-billing-anti-pattern-rejected.md`](../code-review/pr216-credit-billing-anti-pattern-rejected.md):
there the `try`/`catch` never engages at all, because supabase-js `.rpc()` resolves
`{ data, error }` rather than throwing on `RAISE EXCEPTION`. That is a miswired handler. The shape
in this document is the opposite — the catch fires exactly as designed, at a legitimate
architectural boundary. The bug is the absent side-channel, not the wiring. The fixes differ
accordingly: one rewires, the other instruments.

## Why This Matters

This failure mode is invisible by construction. Nothing 500s, no run fails, no credit is stranded.
The generated piece is fluent and plausible; it just is not in the client's voice. The only
evidence is a `console.error` in a log nobody reads, and the only way to detect it after the fact
is to measure what the model actually read — which is exactly the 73-call instrumented trace that
started ENG-234 and found 33.7%–43.0% of approved voice guidance reaching no model at all.

This repository has already paid for the "logged and swallowed" version of the same lesson. Every
AI-video refund silently failed for months because an FK-violating `p_related_id` made
`refund_credits` error on every call, and the error was logged and swallowed: **616 unrefunded
generations before anyone noticed** (`src/lib/ops/report-refund-failure.ts:4-6`). That incident is
why `ops_alerts` and the dedupe-upsert exist at all, and it is cited directly in the brand-voice
reporter's header.

It also matters because the shape is self-concealing in review, and this instance proves it
empirically. A reviewer reading `lens-assembly.ts` sees a well-argued decision to fail loud and
approves it. A reviewer reading `brand-identity.ts` sees a documented never-throw contract and
approves that too. The defect exists only in the composition, which no single-file review looks at.

The evidence is unusually direct here: **the same team, in the same plan, was actively hunting this
exact bug class and still missed this instance** (session history). Doc review of the plan flagged
`master-lens-saver.ts`'s sibling Definitive demote as "best-effort and swallows its error
(`console.error`, 'Don't fail the save')" — a correct catch of the same shape, and that swallowed
`console.error` is real: it entered in `2a8ea680` and was changed in `814f7f53`. Seven reviewer
personas ran against the plan document and produced three P0s (`e520629e`); per the build-session
transcripts none of them named the lens-assembly → `loadBrandIdentity` / `loadRunLensText` swallow,
though no review artifact survives in the repo to confirm that independently. Reviewing a *plan*
cannot surface it anyway, because the composition only exists once both files are written.

This is a runtime-scoped sibling of
[`loud-fallback-ci-build-time-external-fetches.md`](../best-practices/loud-fallback-ci-build-time-external-fetches.md),
whose own root cause was a JSDoc claiming "build fails fast on shape violations" while the throw
was caught by the same handler. That doc's Scope section explicitly declines to prescribe a runtime
answer, noting `process.exit(1)` "would take down a production server". This is that answer: keep
the contract, add a deduplicated side-channel.

It is also a variant of a shape this repo keeps recording — a gate cleared by evidence about a
*different* thing (ENG-176), a guard reading evidence the system itself erases (ENG-184), code that
looks correct and silently does nothing (PR #479) (auto memory [claude]).

## When to Apply

Run this audit when any of the following is true:

- **You are adding or tightening a `throw`** — a new validation, a budget check, a fail-closed
  guard, a converted `return null`. Enumerate callers to the nearest failing boundary and classify
  each.
- **You are writing or reviewing a function documented as "never throws"** — the contract is fine,
  but check that its catch is differentiated by failure class and raises something a human sees.
- **You are designing a sentinel return** (`''`, `null`, an empty object, an `outcome` union). Ask
  whether "absent" and "failed" collapse into the same value, and whether any caller renders that
  value as a specific cause to a human. If it does, the union needs another arm.
- **A caller of a never-throwing function is itself never-throwing.** Instrumenting the outer one is
  not enough; the inner one's failures never arrive there.
- **You are reviewing a change that only edits the deep layer.** Ask for the caller list.

Note the contract itself is longstanding here, not new: the retired Brand RAG's `fetchBrandContext()`
was documented as "never throws. Returns empty string on failure so content generation continues
without brand knowledge" (see
[`rag-vector-db-disconnected-from-content-generation.md`](../integration-issues/rag-vector-db-disconnected-from-content-generation.md)).
Never-throw-for-brand-continuity is a deliberate pattern. The rule is to instrument it, not remove it.

### Then verify the guard is non-vacuous, by mutation

**A guard test that asserts *registration* rather than *behavior* stays green when the guard is
weakened.** The same PR shipped an INSERT-arm trigger blocking a cross-tenant workspace-slot squat.
The integration suite asserted only `pg_trigger` tgtype bits — that the trigger is *attached* to
INSERT (`__tests__/integration/lens-definitive-guard.test.ts`, `(tgtype & 4) <> 0 AS ins`) — which
proves attachment, never refusal. A silently weakened INSERT branch would have kept the file green.
This is the same defect class as
[`structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md).

The way to know is to break the guard and watch the test fail. Three behavioral tests were added,
then mutation-tested: the guard predicate was replaced with `IF false THEN`, the suite re-run, and
exactly the two refusal tests went red while the service-role reachability test stayed green. Then
restored. Anything less measures that the test runs, not that it can fail. Same discipline as
[`a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md`](./a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md)
and
[`server-managed-column-guard-must-cover-every-write-verb.md`](../security-issues/server-managed-column-guard-must-cover-every-write-verb.md).

Pair every forged write with a reachability probe. The file's existing `forge()` helper already
does this: `reachable` is the count of rows an *unguarded* write by the same actor on the same row
touched, asserted `toBe(1)` alongside every refusal. Without it, an RLS policy that silently ate
the write — or a guard that refused *every* INSERT — reads identically to a correctly targeted
guard. The `Attempt` interface names the hazard in its own doc comment: "0 with no error means RLS
ate it".

One more verification note, since it affects how you read a red CI: compare failing test **names**,
never counts. The unit job on this branch has two attempts on record — attempt 1 shows
`infographic-encode-budget.test.ts (10 tests | 2 failed)`, attempt 2 shows the same file fully
green with no code change between them. The same behavior reproduced locally on the *unmodified*
head (fails in a full run, passes in isolation), though only the CI half is recoverable from the
repository. A load-dependent flake, not a regression — but note that the re-run is what proved it;
the first read of that CI was indistinguishable from a real break.

## Examples

**The throw (loud), `src/lib/lens/lens-assembly.ts:188-194`:**

```ts
const doc = readLensDocument(version)
if (doc !== null) {
  if (doc.length > LENS_DOCUMENT_MAX_CHARS) {
    throw new LensBudgetExceededError(doc.length, LENS_DOCUMENT_MAX_CHARS)
  }
  return { text: doc, source: 'document' }
}
```

`LENS_DOCUMENT_MAX_CHARS` is derived, not literal (`:89-91`), from a measured longest live document
times a headroom factor — so the throw tracks reality instead of a number that was right the day it
was typed.

**The catch that muted it, before (`src/lib/brand/brand-identity.ts`, pre-`ba65f9da`):** a `catch`
that only `console.error`'d and returned `emptyIdentity(workspaceId)`. Downstream,
`src/lib/agent/workspace-context.ts:218` renders the House Lens section only
`if (brand.lensMarkdown)` — so the section is simply absent from the prompt, indistinguishable from
a workspace that has no lens. There is no sentinel, no placeholder, and nothing for a later reader
of the prompt to notice.

**The second-order case, `loadRunLensText` (`src/lib/lens/approved-lens.ts:154-191`).** The
non-error absences are handled *above* the catch and deliberately do not alert — `if (error ||
!data) return ''` and `if (!version) return ''`. A run with no lens is an ordinary state. Only the
catch arm alerts:

```ts
} catch (err) {
  // ERROR PATH ONLY. […] Returning '' here is still right […] but returning it SILENTLY
  // would turn the loud check back into a quiet one, one layer up.
  console.error('[approved-lens] loadRunLensText failed; angle selection runs unbranded', { runId, err })
  await reportBrandVoiceFailure(client, {
    dedupeKey: runId,
    message: 'Lens read/assembly failed; angle selection ran with no brand voice',
    context: { runId, surface: 'loadRunLensText', error: /* … */ },
  }).catch(() => {})
  return ''
}
```

Getting that split wrong in either direction is a failure: alerting on ordinary absence floods
staff with false alarms that the dedupe keeps looking "fresh", and not alerting on the error path is
the original defect.

**The never-throwing-resolver instance, `src/lib/brand/brand-identity.ts:214-220`:**

```ts
// A read FAILURE does not throw — the resolver is never-throwing by contract — so it would not
// reach `loadBrandIdentity`'s catch […]. Alert here instead. `awaiting_promotion` and `none` are
// deliberately NOT alerted: those are ordinary states, not failures.
if (resolved.outcome === 'error') {
  await reportBrandVoiceFailure(client, {
    dedupeKey: lensId,
    message: 'Lens version lookup failed; the agent brand document has NO voice',
    context: { lensId, surface: 'loadCurrentLensVersion' },
  }).catch(() => {})
}
```

**The doc-level version of the same failure.** After the fix merged,
`resolveApprovedLensVersion`'s JSDoc still read "a read error resolves to `none`" — the pre-fix
behavior — while the code returned `{ outcome: 'error' }`. A reader trusting the function comment
would conclude the two facts were still collapsed and might re-fold them. A signal that says the
opposite of what the code does is the same defect in prose; it was corrected in a follow-up.

Merge state: PR #511, fix commit `ba65f9da` ("make the lens failure paths loud, and test the
INSERT-arm guard"), merged as `ffdcf815`. Both are reachable from `main`.

**Line numbers in this document are pinned to `ffdcf815`.** They were verified against that commit
and will drift as these files change — `src/lib/lens/lens-assembly.ts` in particular was already
being edited by follow-up work (U6a, the Voice Fidelity Sample) while this was being written. Read
them with `git show ffdcf815:<path>` if they no longer line up. The claims themselves are about
behavior and survive the drift; only the coordinates go stale.
