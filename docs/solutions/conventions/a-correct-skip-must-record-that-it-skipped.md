---
title: "A correct skip that writes nothing is indistinguishable from a broken call site"
date: "2026-08-08"
last_updated: "2026-08-08"
category: "conventions"
module: "src/lib/content/slop/enforce-constraints.ts, src/lib/automation/pipeline.ts"
problem_type: "convention"
component: "enforcement"
severity: "medium"
applies_when:
  - "a caller decides whether an instrumented routine runs, and the routine is what writes the record"
  - "adding a new early-return to a function whose other declines each name a reason"
  - "verifying that a config widening (an env flag, an allowlist) actually took effect in production"
  - "a telemetry record exists for some no-op paths but not for others"
  - "a backfill or repair path whose skip condition decides whether any row is touched"
  - "shipping a documented remediation ('re-approve/re-run X once per client') that a code path has to actually perform"
symptoms:
  - "runs.metadata.constraint_enforcement is simply absent, and nothing says whether that is correct"
  - "confirming a rollout took effect required reading three source files and one run's format_intent"
  - "the same absent record means 'correct stand-down', 'not deployed', and 'call site broken'"
tags:
  - "observability"
  - "record-the-decline"
  - "one-owner-for-a-decision"
  - "rollout-verification"
---

# A correct skip that writes nothing is indistinguishable from a broken call site

## What happened

`enforceConstraints` writes a `constraint_enforcement` record for every way it declines to edit: the
kill switch (`disabled`), the allowlist (`not-allowlisted`), the workspace's own opt-out
(`workspace-disabled`), the seam licence (`seam-not-enforceable`). Each names its reason.

But the **call site** also had a gate:

```ts
if (isArticleTextFormat && sharedDeclaration !== undefined) {
  const enforcement = await enforceConstraints({ … })
  metadataForSeam = withConstraintEnforcementRecord(…)   // ← the record is written HERE
}
```

When that condition was false the function never ran, so **nothing was written at all**. And an
absent record is ambiguous between at least three unrelated states:

1. a correct stand-down — the piece is a tweet thread, a script, a caption, not prose;
2. the code is not deployed;
3. the call site is broken.

While verifying that enforcement had gone live fleet-wide, the first real run came back with no
record — which is exactly what "the widening did not take" looks like. Separating the two took
reading `pipeline.ts`, then `article-text-format.ts`, then the run's `format_intent.description`,
where the answer turned out to be the words *tweet* and *thread*.

The skip was right. Only the silence was wrong.

## The convention

**Whoever owns the decision to decline must own the record of it.** If a routine is the thing that
writes the record, the routine must also be the thing that decides — otherwise every decision made
outside it is invisible by construction.

The fix is to make the call unconditional and pass the conditions in as inputs:

```ts
if (isTextFormat) {
  const enforcement = await enforceConstraints({
    …,
    articleText: isArticleTextFormat,
    declarationLoadFailed: Boolean(run.client_workspace_id) && sharedDeclaration === undefined,
  })
}
```

**Scope the resulting invariant precisely.** It is tempting to write "an absent record now means
the code is not deployed", and that sentence is false the moment any caller-side condition survives
— here, non-text modalities and text payloads with no resolvable body still write nothing. An
over-stated invariant is worse than none: it will be trusted exactly where it does not hold. State
the population it covers.

Three details make this safe rather than merely tidier:

- **The new inputs are checked before any scan or model call.** Moving a decision inside a routine
  must not turn a skip into an edit; the refusal happens at the same point in the flow it used to.
- **`articleText` is REQUIRED, not optional-with-a-default.** There is no safe default: a caller
  who forgets it would resume prose-editing a video script *and* the record would call it an
  article. (The type change immediately caught a second caller — a measurement harness — which is
  the point.)
- **A distinct state gets a distinct label.** `declaration-load-failed` is not folded into
  `workspace-disabled`: "the client asked to be left alone" and "we could not find out" are
  different facts, and only one of them is the client's decision. A label that covers both inherits
  the ambiguity the labels were added to remove.

## The same rule in a repair path, where it costs more

Telemetry is the cheap case: an unrecorded skip costs debugging time. In a **backfill or repair
path** the skip decides whether any row is touched at all, so the same silence buys a false
remediation. ENG-241's guideline approve path carried a repair arm gated on a condition that had
quietly stopped matching the rows it was written for; the deploy note told staff to "re-approve each
live client once", staff did, every request succeeded, and nothing changed
([a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md)).
"Already up to date", "skipped wrongly" and "never ran" all reported the same success.

So a repair path owes its operator one thing more than a success: **say what it did to the rows.**
Per row that is a distinct outcome label — the fix there widened the set of rows reaching
`generation_view_backfilled`, so a real repair stays distinguishable from a plain `already_approved`.
Over a batch it is a skipped-count printed beside the succeeded-count: a run reporting "6 succeeded,
6 skipped" is a run whose remediation did not happen, and only the second number says so.

## Ordering the early returns

Once several declines exist, their order is itself a decision. Config-level facts first (may the
loop run at all), then facts about the artifact:

```
seam-not-enforceable → disabled → declaration-load-failed → workspace-disabled
                     → not-article-text → not-allowlisted → scan
```

`declaration-load-failed` sits **above** `workspace-disabled` because that check reads the very
declaration that failed to load — a workspace that *may* have opted out must not be recorded as
having done so. It also sits above `not-allowlisted`, but for a weaker reason worth stating
honestly: `not-allowlisted` reads only environment variables and could be answered first. It is
ranked lower because "we could not read this client's declaration" is the more actionable fact.

`not-article-text` sits above `not-allowlisted` on the same principle, and this one was got wrong
first time: **when two reasons both hold, record the one that would still hold after the other was
fixed.** A thread on a personal run has no workspace id, so the allowlist always refuses it — and
the record said `not-allowlisted`, pointing an operator at an enrolment change that could never
have mattered. And `workspace-disabled` stays above `not-allowlisted` for the reason already
written into the code: an opt-out must be recorded as an opt-out regardless of enrolment, or the
records consulted before a widening understate how many clients asked to be left alone.

## The test that proves it is not vacuous

Asserting the loop honours an `articleText: false` input proves the loop, not the wiring. The
mutation that matters is on the predicate itself — make `isArticleTextRequest` always return true —
so at least one test must run the **real** predicate over a real `format_intent.description`, the
same expression the pipeline passes.

## Related

- [A verdict column can store the decision without the evidence behind it](a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md) — the mirror
  obligation, on a *positive* decision. This doc governs a decision made outside the routine that
  writes the record; that one governs an *input* consumed outside it. Both end in the same rule:
  whatever the decision reads, the record must carry.
