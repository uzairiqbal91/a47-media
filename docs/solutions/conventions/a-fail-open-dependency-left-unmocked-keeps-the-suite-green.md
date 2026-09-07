---
title: "A fail-open dependency left unmocked keeps the suite green — the safer the failure mode, the quieter the omission"
date: 2026-08-19
category: conventions
module: "src/lib/ai/source-quality.ts, src/lib/ai/research-topic.ts, __tests__/lib/ai/research-topic.test.ts"
problem_type: convention
component: "testing_framework"
severity: high
applies_when:
  - "adding a module to a code path an existing suite already exercises end-to-end"
  - "the new module calls an LLM, an HTTP client, or any dependency the suite does not already mock"
  - "the new module fails open, so a dead dependency and a clean verdict produce the same observable outcome"
  - "a suite stays green after a change that introduced a real network call, and nothing timed out"
  - "auditing which vi.mock declarations a suite carries against which modules the path under test imports"
root_cause: missing_workflow_step
resolution_type: test_fix
tags:
  - fail-open
  - vi-mock
  - unmocked-dependency
  - llm-judge
  - silently-does-nothing
  - testing-discipline
  - eng-276
related_components:
  - src/lib/ai/grounded-judge.ts
  - src/lib/ai/verify-sources.ts
  - src/lib/ai/research-ranking.ts
  - "PR #607 (ENG-276 source quality gate)"
---

# A fail-open dependency left unmocked keeps the suite green — the safer the failure mode, the quieter the omission

## Context

ENG-276 (PR #607) added a source-quality gate: `src/lib/ai/source-quality.ts`. Its LLM half,
`judgeSourceRelevance`, asks a second judge whether a page that already passed verification is
actually *about* the requested topic. It reaches the network through an injected default:

```ts
const { excerpt, topic, deadlineAt, judge = judgeGrounded, now = Date.now } = args
```

`src/lib/ai/source-quality.ts:262` — and `judgeGrounded` (`src/lib/ai/grounded-judge.ts:294`) calls
`callOpenRouterWithFinishReason`, which reaches a real `fetch`.

The gate is wired into `findVerifiedResearchSources` the same way — a dependency whose **production
default is the real function** (`src/lib/ai/research-topic.ts:795`), called per searched source at
`:911`. `researchTopicToArticle` invokes that helper at `:2046` **without** a `deps` argument, so
every article-level test takes the default, and every default leads to OpenRouter.

The pipeline's pre-existing suite, `__tests__/lib/ai/research-topic.test.ts` (139 `it()` blocks, 152
cases after `it.each` expansion), already mocked three modules for exactly this reason —
`@/lib/ai`, `@/lib/ai/read-operator-url`, `@/lib/ai/verify-sources`. It did not mock
`@/lib/ai/source-quality`, because that module did not exist when those mocks were written.

**The suite stayed green.** Not by luck — by two fail-safe translations in series:

1. `judgeGrounded` fails **closed**, returning a sentinel (`src/lib/ai/grounded-judge.ts:232`):
   ```ts
   function closedVerdict(schema: VerdictSchema): GroundedVerdict {
     return { verdict: schema.closedVerdict, score: schema.closedScore, failed: true }
   }
   ```
2. `judgeSourceRelevance` translates that sentinel into **keep-and-mark**
   (`src/lib/ai/source-quality.ts:289`):
   ```ts
   if (verdict.failed) return { verdict: RELEVANCE_JUDGE_FAILED, score: null }
   ```
   Deliberately, per the plan's KTD5: this gate's adverse action is *deleting* evidence that already
   cleared the fail-closed substantiation gate, so an outage must never be allowed to delete anything.

Compose the two and "OpenRouter is unreachable" and "every source is on topic" become identical at the
assertion layer. The gate was effectively **off** inside the only suite that covers the pipeline end to
end — nothing red, nothing slow, and any test not stubbing `fetch` dialling OpenRouter from a unit test.

## Guidance

**When you add a component to a code path an existing suite already covers, mock its outbound dependency
explicitly — and if the component fails open, treat the suite's continued green as zero evidence.**

### 1. Trace the new component to its *default-dep* call sites, not just to its own unit test

A dependency-injected component has two populations of callers: tests that pass a fake, and production
paths that take the default. ENG-276's own unit suite and the provider-fallback suite both inject — they
were never at risk. The risk lives wherever an *older* test calls a public entry point that fans out to
the default. **Grep for the entry points, not for the new symbol:** the new symbol does not appear in the
file that was reaching it.

### 2. Ask what a dead dependency does to the assertions

| New component's failure posture | Dependency unreachable under test | Signal you get |
|---|---|---|
| Throws | Test errors out | **Red** — you find out immediately |
| Fails **closed** (blocks/drops) | Happy-path fixtures lose their subject | **Red** — you find out immediately |
| Fails **open** (keeps, marks, degrades) | Indistinguishable from a clean verdict | **Green** — nothing tells you |
| Fails open *and* is best-effort/async | Same, plus no latency tell | **Green** — nothing tells you |
| **Mocked** (double present) | N/A — the double answers | **Green** — and the *request* it received is now unchecked |

Write the mock for the bottom two rows *before* running the suite, because running it proves nothing.

And once the mock is in place, note what it costs. A double restores the suite's error channel for the *outcome* and removes it for the *input*: the only reader of the arguments you hand a `vi.fn()` is the assertion you write against them, so a payload assertion there is a claim about your own memory rather than about the dependency. That is the inverse failure, and it has its own writeup — [a sibling actor's input field is accepted, billed, and returns nothing](../integration-issues/a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md), where a mocked Apify runner let a wrong-but-plausible field ship, be billed, and return nothing. The two rules compose: mock the boundary you must not cross, then pair every input assertion with a negative on the sibling field the mock cannot refuse.

### 3. Mock at the narrowest depth that still exercises the deterministic halves

```ts
vi.mock('@/lib/ai/source-quality', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/source-quality')>()
  return { ...actual, judgeSourceRelevance: vi.fn() }
})
```

`__tests__/lib/ai/research-topic.test.ts:42-45`. `scanPaidPlacement` and `deriveSourceClass` stay live,
so the module's deterministic halves are still genuinely exercised. A bare factory mock
(`vi.mock(path, () => ({ … }))`) would have blanked them too — green a second way.

Then give it a default from the shared `beforeEach`, so the ~130 tests that are not *about* the gate keep
their old subject:

```ts
/** ENG-276 — the gate's default: everything is on topic. Overridden per-test where it matters. */
function gatePassesAll(): void {
  vi.mocked(judgeSourceRelevance).mockResolvedValue({ verdict: 'on_topic', score: 9 })
}
```

Three suites in this feature mock at three different depths, each chosen by what the suite is *about*:
the unit suite mocks the **transport** (`@/lib/ai/openrouter`) so the real prompt wrapper and strip list
run; the provider-fallback suite **injects** `judgeRelevance` because its subject is provider
transitions; the pipeline suite mocks the **judge function** because its subject is wiring. Depth is a
decision, not a default.

### 4. Assert on the degradation record the component already writes

This is the check that would have caught it without anyone remembering rule 1 — and it is the repo's
existing law applied one layer out: *make the failure mode an explicit recorded flag, never an inferred
absence* (session history; the same rule as `declarationLoadFailed`).

The gate already records its own blindness. A `judge_failed` verdict scores `relevance: null`
(`src/lib/ai/research-ranking.ts:151`), and that null is persisted per source
(`researchRecencySourceRecords`, `src/lib/ai/research-ranking.ts`). So **pre-fix, every persisted audit
record carried `relevance: null` on every source** — a flat, unmistakable tell. Nothing asserted on it.

When a component degrades visibly, assert that it did *not* degrade on the happy path. One assertion —
"the component reached a real verdict" — converts a silent absence into a red test.

## Why This Matters

**The usual alarm for a forgotten mock is a red test or a hanging one. A fail-open component removes that
alarm by construction.** The safer the failure mode, the quieter the omission — the components most
carefully designed to degrade gracefully are exactly the ones whose absence a suite cannot report.

Three costs, all of which landed here before the fix:

1. **A silently disabled gate in the file that covers the pipeline end to end.** Every assertion about
   sourcing behaviour in those tests was made against a run where the relevance gate never rendered a
   verdict. Nothing about that is visible in a diff, a test name, or a pass count.
2. **Live network calls out of unit tests** — nondeterminism, cost, and a suite whose result depends on
   an outside service.
3. **The assertions you cannot write until the dependency is controllable.** Mocking the judge made two
   guards possible that were unwriteable before, because both need a *deliberate* adverse verdict: a gate
   removal must land in `news.research_recency.dropped` beside the surviving source
   (`__tests__/lib/ai/research-topic.test.ts:2811`), and page text must never enter that record (`:2844`).
   With a live judge, `off_topic` is not something the test can cause.

**Mutation testing is not the backstop here** (session history). This repo treats the mutation probe as
the ritual that separates "I wrote a test" from "a guard exists", but reverting the gate leaves the suite
green either way — the gate was never acting in it, so there is nothing for the mutation to break. That
ceiling is already documented in
[a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md](a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md);
this is a concrete instance of it.

The fail-open posture itself is **correct** and must not be changed to buy a test signal. `judgeGrounded`
fails closed because its verdict gates publication; `judgeSourceRelevance` inverts that because its
adverse action deletes evidence that has already cleared a fail-closed gate. Both are right. The lesson is
that a correct fail-open translation *consumes the suite's error channel*, and that channel is restored at
the seam — with an explicit double — never by making the component louder in production.

## When to Apply

- **You added a component to a code path an older suite already exercises.** That suite's authors could
  not have mocked what did not exist; its green is about the code they wrote, not yours.
- **The new component degrades instead of throwing** — keep-and-mark, best-effort, advisory flag,
  score-with-a-null-fallback, "log and continue", a `catch {}` returning a neutral value.
- **Its dependency is non-deterministic or networked** — an LLM judge, a search provider, a webhook, an
  external classifier. Under test it will be unreachable, and unreachable must not read as approving.
- **It is wired by dependency injection with a real production default.** Injection protects the tests
  that inject. It does nothing for the ones calling the entry point above it.
- **You are reviewing a PR whose new module has a fail-open path.** Ask: which existing suites reach this
  by default, and what would they assert if the dependency were dead? "Suite still passes" is not an
  answer to that question.

Not needed when the component throws on failure, or when its dependency is pure and local — there the
existing red-test signal is intact.

## Examples

**Before — the pipeline suite, post-ENG-276, pre-fix.** Three mocks, none of them the new gate:

```ts
vi.mock('@/lib/ai', …)                      // callOpenRouter
vi.mock('@/lib/ai/read-operator-url', …)    // readOperatorUrls
vi.mock('@/lib/ai/verify-sources', …)       // verifySources
// (nothing for @/lib/ai/source-quality)
```

Runtime path of one test: `researchTopicToArticle` → `findVerifiedResearchSources`
(`src/lib/ai/research-topic.ts:2046`, no `deps`) → `deps.judgeRelevance` = real `judgeSourceRelevance`
→ real `judgeGrounded` → real `fetch`. Outcome: transport fails, or an unrelated Tavily `fetch` stub
feeds it an unparseable body → `failed: true` → `judge_failed` → source kept, unmarked in every
assertion. **Green.**

**After — the mock, with its reasoning kept at the point of use**
(`__tests__/lib/ai/research-topic.test.ts:32-45`):

```
ENG-276 — mock ONLY the relevance judge, keeping the real paid scan and the real class derivation.

Without this the gate reaches a live judgeGrounded from every article-level test here. It would not
go red — the judge fails closed, and this gate translates a failed judgement into keep-and-mark — so
the whole suite would go on passing while the gate was effectively OFF in it, and any test without a
stubbed fetch would reach the network.
```

**What the mock bought** — an adverse verdict the suite can now *cause*, addressed per source:

```ts
vi.mocked(judgeSourceRelevance).mockImplementation(async ({ excerpt }) => (
  excerpt.includes('Morning Coffee')
    ? { verdict: 'off_topic', score: 0 }
    : { verdict: 'on_topic', score: 9 }
))
```

leading to the two assertions that were impossible before:

```ts
expect(persisted.map((source) => source.url)).toEqual(['https://thestar.com.my/dap'])
expect(record.dropped).toEqual([
  { url: 'https://roundup.example/morning-coffee', provider: 'tavily', reason: 'off_topic' },
])
expect(JSON.stringify(record)).not.toContain('the convention opened')
```

**The generalised check, as a review question:** for each new fail-open component, name the existing
suites that reach it through a default dependency, then state what those suites would assert if the
dependency were removed entirely. If the answer is "the same thing", the suite needs the double before it
needs another test.

## Related

- [a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md](a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md)
  — the closest neighbour, and a **different** mechanism. There a double *existed* but could not express
  failure. Here no double existed at all, and its absence was invisible because the production
  component's own fail-open posture absorbed the error the suite would otherwise have reported.
- [a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md](a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md)
  — why the repo's usual mutation-probe backstop does not find this one.
- [a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md](a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md)
  — the production-side twin: there a caller's never-throwing catch swallowed a fail-loud guard's signal;
  here a fail-open translation swallows the *suite's* signal. Same shape, different consumer.
- [a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md](../integration-issues/a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md)
  — the **inverse** of this doc, and the reason the two belong read together. Here a dependency was
  left *unmocked* and its fail-open posture ate the suite's signal. There a dependency *was* mocked,
  correctly, and the request it received became whatever the author believed — a green test proving
  self-consistency while the vendor accepted the payload, billed the run, and returned nothing.
- [a-read-site-is-not-a-live-caller.md](a-read-site-is-not-a-live-caller.md)
  — the inverse wiring error. Both are answered the same way: trace to an actual caller, and check which
  arguments it passes.
- [an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md](an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md)
  — the pre-existing posture rule ENG-276 *reuses* rather than originates: it was written for ENG-326,
  and `src/lib/ai/research-topic.ts` cites it by path in the comment above the `dropped` write to justify
  writing to an advisory column.
- [gate-evidence-must-be-about-the-exact-thing-being-gated.md](gate-evidence-must-be-about-the-exact-thing-being-gated.md)
  — why the judge reads `sv.excerpt`, the same string the writer reads.
- [../best-practices/structural-test-guards-that-match-the-import-not-the-call.md](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md)
  — the repo's standing census of test-vacuity mechanisms, where this learning is **mechanism 12** and
  the **posture-first** check. It stays inside that census because the gap is an ordinary missing
  double; what sets it apart is that reading the suite cannot reveal it, since a suite that
  legitimately does not mock a module looks identical. It is also the mechanism the census's
  *diff-first* sweep answers "yes" to while the blindness remains — the component's own unit suite
  covers it, and a different suite runs it inert.
- PR #607 — "ENG-276 source quality gate", merged 2026-08-18 (UTC). The mock, the `gatePassesAll`
  default and both new audit-record guards landed in its test-hardening commit.
